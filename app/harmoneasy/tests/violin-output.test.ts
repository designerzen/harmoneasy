// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { basename, resolve } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import register from "../../../packages/audiobus/instruments/violin/processor.js"
import { VIOLIN_MODELS } from "../../../packages/audiobus/instruments/violin/models"
import OutputViolin, {
	VIOLIN_STYLES,
	VIOLIN_TONES
} from "../../../packages/audiobus/io/outputs/output-violin"
import { midiToCommand } from "../../../packages/audiobus/midi/midi-command-conversion"

const folder = resolve(import.meta.dirname, "../../../packages/audiobus/instruments/violin")
const rate = 48000

beforeEach(() => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: URL) => {
			const bytes = readFileSync(resolve(folder, basename(new URL(url).pathname)))
			return {
				ok: true,
				arrayBuffer: async () => new Uint8Array(bytes).buffer,
				json: async () => JSON.parse(bytes.toString("utf8"))
			}
		})
	)
})
afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

const midi = (bytes: number[]) => midiToCommand(bytes, 0, "test")!

function fixture(options = {}) {
	let Processor: any
	const processors: any[] = []
	vi.stubGlobal("sampleRate", rate)
	vi.stubGlobal("currentTime", 0)
	vi.stubGlobal(
		"AudioWorkletProcessor",
		class {
			port = {}
		}
	)
	vi.stubGlobal("registerProcessor", (_: string, ctor: any) => {
		Processor = ctor
	})
	new Function(`return (${register.toString()})`)()({ name: "test" })
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port: any
			constructor(_context: unknown, _name: string, init: any) {
				const processor = new Processor(init)
				processors.push(processor)
				this.port = {
					postMessage: (data: unknown) => processor.port.onmessage({ data }),
					close: vi.fn()
				}
			}
			connect() {}
			disconnect() {}
		}
	)
	vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test")
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
	const audioContext = {
		currentTime: 0,
		createGain: () => ({ gain: {}, connect: vi.fn(), disconnect: vi.fn() }),
		audioWorklet: { addModule: vi.fn(async () => {}) }
	} as unknown as AudioContext
	const output = new OutputViolin({
		audioContext,
		mixer: {} as AudioNode,
		vibratoDepth: 0,
		...options
	})
	function render(seconds: number, processor = processors.at(-1)) {
		const samples = new Float32Array(Math.round((seconds * rate) / 128) * 128)
		for (let i = 0; i < samples.length; i += 128) {
			vi.stubGlobal("currentTime", audioContext.currentTime + i / rate)
			processor.process([], [[samples.subarray(i, i + 128), new Float32Array(128)]])
		}
		Object.assign(audioContext, {
			currentTime: audioContext.currentTime + samples.length / rate
		})
		return samples
	}
	return { output, render, processors }
}

function rms(samples: Float32Array) {
	return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)
}

// Distance in cents from the expected note, by the autocorrelation peak within a semitone of it.
function detune(samples: Float32Array, note: number) {
	const period = rate / (440 * 2 ** ((note - 69) / 12))
	let best = -Infinity
	let found = 0
	for (let lag = Math.floor(period * 0.94); lag <= Math.ceil(period * 1.06); lag++) {
		let sum = 0
		for (let i = 0; i < samples.length / 2; i++) {
			sum += samples[i] * samples[i + lag]
		}
		if (sum > best) {
			best = sum
			found = lag
		}
	}
	return 1200 * Math.log2(period / found)
}

it.each(VIOLIN_MODELS)("plays the $name in tune, then falls silent", async ({ name, low }) => {
	const { output, render } = fixture({ model: name })
	expect(output.options.model).toBe(name)
	const note = low + 14
	await output.noteOn(note)
	const samples = render(0.8)
	expect(samples.every((x) => Number.isFinite(x) && Math.abs(x) < 1)).toBe(true)
	expect(rms(samples.slice(-9600))).toBeGreaterThan(0.03)
	expect(Math.abs(detune(samples.slice(-9600), note))).toBeLessThan(25)
	output.noteOff(note)
	expect(rms(render(5).slice(-512))).toBe(0)
	output.configure({ model: "unknown" })
	expect(output.options.model).toBe(name)
	output.destroy()
})

it("sounds in every articulation and wakes from silence", async () => {
	const { output, render } = fixture()
	for (const style of VIOLIN_STYLES) {
		output.configure({ style })
		await output.noteOn(69)
		expect(rms(render(0.4))).toBeGreaterThan(0.01)
		output.allNotesOff()
		expect(rms(render(5).slice(-512))).toBe(0)
	}
	output.destroy()
})

it("slurs overlapping notes, returns to held ones and follows the pitch wheel", async () => {
	const { output, render, processors } = fixture()
	await output.noteOn(69)
	render(0.5)
	await output.noteOn(72)
	expect(Math.abs(detune(render(0.6).slice(-9600), 72))).toBeLessThan(25)
	output.noteOff(72)
	expect(Math.abs(detune(render(0.6).slice(-9600), 69))).toBeLessThan(25)
	expect(processors[0].bowing).toBe(true)
	await output.sendCommand(midi([224, 127, 127]))
	expect(Math.abs(detune(render(0.6).slice(-9600), 71))).toBeLessThan(25)
	// Below the open A the bow has to cross to the string underneath.
	await output.sendCommand(midi([224, 0, 0]))
	const low = render(0.8).slice(-9600)
	expect(rms(low)).toBeGreaterThan(0.03)
	expect(Math.abs(detune(low, 67))).toBeLessThan(25)
	output.destroy()
})

it("moves notes outside the compass by octaves", async () => {
	const { output, render } = fixture()
	await output.noteOn(45)
	expect(Math.abs(detune(render(0.8).slice(-9600), 57))).toBeLessThan(25)
	output.destroy()
})

it("shapes the bow with velocity, pressure, expression and volume", async () => {
	const { output, render } = fixture()
	const level = () => rms(render(0.6).slice(-9600))
	await output.noteOn(69, 20)
	const soft = level()
	await output.sendCommand(midi([208, 127]))
	const pressed = level()
	expect(pressed).toBeGreaterThan(soft * 1.1)
	await output.sendCommand(midi([176, 7, 32]))
	expect(level()).toBeLessThan(pressed * 0.5)
	await output.sendCommand(midi([176, 7, 127]))
	await output.sendCommand(midi([176, 11, 0]))
	expect(level()).toBeLessThan(soft * 0.1)
	output.destroy()
})

it("schedules notes on time and cancels queued playback", async () => {
	const { output, render, processors } = fixture()
	await output.connect()
	await output.sendCommand({ ...midi([144, 69, 110]), audioTime: 0.2 })
	expect(rms(render(0.19))).toBe(0)
	expect(rms(render(0.4))).toBeGreaterThan(0.01)
	await output.sendCommand({ ...midi([144, 74, 110]), audioTime: 5 })
	output.allNotesOff()
	expect(processors[0].queue).toHaveLength(0)
	expect(rms(render(5).slice(-512))).toBe(0)
	output.destroy()
})

it("plays more events at once than one sample can carry", async () => {
	const { output, render, processors } = fixture()
	await output.connect()
	for (const note of [55, 62, 69, 76, 79]) {
		await output.noteOn(note)
	}
	expect(Math.abs(detune(render(0.8).slice(-9600), 79))).toBeLessThan(25)
	expect(processors[0].events).toHaveLength(0)
	output.destroy()
})

it("lets the replaced instrument ring out and then ends its processor", async () => {
	const { output, render, processors } = fixture()
	await output.noteOn(69)
	render(0.4)
	output.configure({ model: "Cello" })
	await vi.waitFor(() => expect(processors).toHaveLength(2))
	expect(rms(render(0.05, processors[0]))).toBeGreaterThan(0.001)
	render(5, processors[0])
	expect(processors[0].process([], [[new Float32Array(128)]])).toBe(false)
	expect(processors[1].process([], [[new Float32Array(128)]])).toBe(true)
	output.destroy()
})

it("names the tone that matches the knobs and restores its options", async () => {
	const { output } = fixture({ vibratoDepth: 20 })
	const tone = async () =>
		(await output.createGui()).querySelectorAll("ui-select")[2].getAttribute("default-value")
	expect(await tone()).toBe("Natural")
	output.configure(VIOLIN_TONES.Warm)
	const saved = output.options
	expect(saved).toMatchObject({ pressure: 45, damping: 42, volume: 75 })
	expect(new OutputViolin({ ...saved, audioContext: output["context"] }).options).toEqual(saved)
	output.configure({ pressure: 999 })
	expect(output.options.pressure).toBe(100)
	output.destroy()
})