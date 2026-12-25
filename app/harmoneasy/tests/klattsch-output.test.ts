import { afterEach, describe, expect, it, vi } from "vitest"
import { compileString, FormantSynth } from "klattsch"
import OutputKlattsch from "../source/libs/output-klattsch"
import workletSource from "../source/libs/klattsch.worklet.js?raw"
import {
	lyricUnits,
	lyricVowels,
	spell,
	syllabify,
	unitPhonemes
} from "../source/libs/klattsch-lyrics"

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

function setup() {
	const nodes: any[] = []
	const gain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })
	const context = {
		createGain: gain,
		destination: {},
		audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) }
	}
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port = { postMessage: vi.fn(), close: vi.fn(), onmessage: null }
			connect = vi.fn()
			disconnect = vi.fn()
			constructor(
				_context: unknown,
				public name: string,
				public options: any
			) {
				nodes.push(this)
			}
		}
	)
	return { context: context as unknown as AudioContext, nodes }
}

it("plays independent MIDI pitches and velocities, retriggers and releases without leaving voices running", async () => {
	const { context, nodes } = setup()
	const output = new OutputKlattsch({ audioContext: context })
	await output.connect()
	output.noteOn(69, 127)
	output.noteOn(72, 64)
	expect(nodes).toHaveLength(2)
	expect(nodes[0].options.processorOptions.voices).toEqual(
		compileString("HH AH L OW", { baseF0: 440 }).voices
	)
	expect(nodes[1].connect.mock.calls[0][0].gain.value).toBeCloseTo(64 / 127)
	output.noteOn(69, 100)
	expect(nodes[0].disconnect).toHaveBeenCalledOnce()
	expect(nodes[1].disconnect).not.toHaveBeenCalled()
	output.noteOn(72, 0)
	expect(nodes[1].port.postMessage).toHaveBeenCalledWith("stop")
	output.allNotesOff()
	expect(nodes[2].port.close).toHaveBeenCalledOnce()
	output.destroy()
})

it("uses the live GUI settings and banks for auditioning, and cleans up completed speech", async () => {
	const { context, nodes } = setup()
	const output = new OutputKlattsch({ audioContext: context, rate: 200, volume: 0.5 })
	await output.connect()
	output.setControlValue("phonemes", "AA [voice=1] IY")
	output.setControlValue("speak", 1)
	expect(nodes[0].options.numberOfOutputs).toBe(2)
	expect(output.output.gain.value).toBe(0.5)
	const onEnded = nodes[0].port.onmessage
	output.setControlValue("speak", 1)
	onEnded()
	expect(nodes[1].disconnect).not.toHaveBeenCalled()
	nodes[1].port.onmessage()
	expect(nodes[1].disconnect).toHaveBeenCalledOnce()
	output.setControlValue("bank", "ja-mokhtari-2000")
	expect(output.getUiDescriptor().controls.some((control) => control.id === "audition:A")).toBe(
		true
	)
	expect(output.options.phonemes).toBe("AA [voice=1] IY")
	output.setControlValue("rate", Number.NaN)
	expect(output.getControlValue("rate")).toBe(200)
	await output.disconnect()
	output.noteOn(60, 100)
	expect(nodes).toHaveLength(2)
	output.destroy()
})

it("shares module loading per context and permits retry after a failed load", async () => {
	const { context } = setup()
	const addModule = vi.mocked(context.audioWorklet.addModule)
	addModule.mockRejectedValueOnce(new Error("load failed"))
	const first = new OutputKlattsch({ audioContext: context })
	await expect(first.connect()).rejects.toThrow("load failed")
	await first.connect()
	const second = new OutputKlattsch({ audioContext: context })
	await second.connect()
	expect(addModule).toHaveBeenCalledTimes(2)
	first.destroy()
	second.destroy()
})

it("renders real formant audio in the worklet and terminates on completion or stop", () => {
	let Processor: any
	class BaseProcessor {
		port = { postMessage: vi.fn(), onmessage: null as unknown }
	}
	new Function(
		"FormantSynth",
		"AudioWorkletProcessor",
		"registerProcessor",
		"sampleRate",
		workletSource.replace(/^import[^\n]*\n/, "")
	)(
		FormantSynth,
		BaseProcessor,
		(_name: string, implementation: any) => {
			Processor = implementation
		},
		48000
	)
	const compiled = compileString("HH AH L OW")
	const processor = new Processor({ processorOptions: compiled })
	const samples = new Float32Array(128)
	let peak = 0
	let running = true
	for (let block = 0; running && block < 1000; block++) {
		running = processor.process([], [[samples]])
		for (const sample of samples) {
			expect(Number.isFinite(sample)).toBe(true)
			peak = Math.max(peak, Math.abs(sample))
		}
	}
	expect(peak).toBeGreaterThan(0.01)
	expect(running).toBe(false)
	expect(processor.port.postMessage).toHaveBeenCalledWith("ended")
	const stopped = new Processor({ processorOptions: compiled })
	stopped.port.onmessage()
	expect(stopped.process([], [[samples]])).toBe(false)
})
describe("singing a lyric input's words", () => {
	const pronounce = (word: string) =>
		({
			hello: [
				{ code: "HH", stressed: false },
				{ code: "AH", stressed: false },
				{ code: "L", stressed: false },
				{ code: "OW", stressed: true }
			],
			night: [
				{ code: "N", stressed: false },
				{ code: "AY", stressed: true },
				{ code: "T", stressed: false }
			]
		})[word.toLowerCase()] ?? null

	it("cuts a word's phones into syllables at the consonants", () => {
		expect(syllabify(["HH", "AH", "L", "OW"])).toEqual([
			["HH", "AH"],
			["L", "OW"]
		])
		expect(syllabify(["W", "IH", "N", "T", "ER"])).toEqual([
			["W", "IH", "N"],
			["T", "ER"]
		])
		expect(syllabify(["N", "AY", "T"])).toEqual([["N", "AY", "T"]])
		// spelled out when the dictionary does not know it, with a vowel to sing
		expect(spell("zork")).toContain("AA")
		expect(spell("rhythm")).toContain("IH")
	})

	it("gives each note a syllable, holds a melisma's vowel and times it as the line plans", () => {
		const units = lyricUnits(
			"hello - night",
			[
				{ text: "hel", wordEnd: false, notes: 1, seconds: 0.5 },
				{ text: "lo", wordEnd: true, notes: 2, seconds: 1 },
				{ text: "night", wordEnd: true, notes: 1, seconds: 2 }
			],
			pronounce
		)
		expect(units.map((unit) => unit.phones)).toEqual([
			["HH", "AH"],
			["L", "OW"],
			["OW"],
			["N", "AY", "T"]
		])
		expect(units.map((unit) => unit.seconds)).toEqual([0.5, 0.5, 0.5, 2])
		expect(unitPhonemes(units[3], 110)).toBe("r90 N r1820 AY r90 T")
		// only the words: a syllable a note, "-" holds the vowel
		expect(
			lyricUnits("hello - night", undefined, pronounce).map((unit) => unit.phones)
		).toEqual([["HH", "AH"], ["L", "OW"], ["OW"], ["N", "AY", "T"]])
	})

	it("gives voices that sing only vowels each note's vowel in IPA", () => {
		expect(lyricVowels("hello - night", undefined, pronounce)).toEqual(["ʌ", "o", "o", "a"])
	})

	it("sings the next syllable on each onset, a chord's notes the same one, then its own words again", async () => {
		const { context, nodes } = setup()
		const output = new OutputKlattsch({ audioContext: context })
		await output.connect()
		output.singLyrics("hello", {
			syllables: [
				{ text: "hel", wordEnd: false, notes: 1, seconds: 0.4 },
				{ text: "lo", wordEnd: true, notes: 1, seconds: 0.4 }
			]
		})
		await vi.dynamicImportSettled()
		// what was sung, whatever its pitch
		const unpitched = (voices: unknown) =>
			JSON.parse(JSON.stringify(voices, (key, value) => (key === "F0" ? undefined : value)))
		const sung = () => unpitched(nodes.at(-1).options.processorOptions.voices)
		const said = (phonemes: string) => unpitched(compileString(phonemes).voices)
		let now = 1000
		vi.spyOn(performance, "now").mockImplementation(() => now)
		output.noteOn(60, 100)
		// "hello" from the dictionary
		expect(sung()).toEqual(said("r90 HH r310 AH"))
		output.noteOn(64, 100)
		// a chord: the same syllable
		expect(sung()).toEqual(said("r90 HH r310 AH"))
		now += 500
		output.noteOn(62, 100)
		expect(sung()).toEqual(said("r90 L r310 OW"))
		output.singLyrics(undefined)
		now += 500
		output.noteOn(60, 100)
		expect(sung()).toEqual(said("HH AH L OW"))
		output.destroy()
	})
})