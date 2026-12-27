// @vitest-environment happy-dom
import { readFile } from "node:fs/promises"
import { afterEach, expect, it, vi } from "vitest"
import register from "../../../packages/audiobus/instruments/fm/processor.js"
import { FM_GENERAL_MIDI_PRESETS } from "../../../packages/audiobus/instruments/fm/presets"
import { decodeDX7Voice, parseDX7Presets } from "../../../packages/audiobus/instruments/fm/dx7"
import { FM_BANKS, loadFMBank } from "../../../packages/audiobus/instruments/fm/banks"
import OutputFM from "../../../packages/audiobus/io/outputs/output-fm"
import { musicalCommand } from "../../../packages/audiobus/io/event-clip"
import { EVENT_CONFIGURATION_CHANGED } from "../../../packages/audiobus/events/event-constants"
import {
	NOTE_ON,
	NOTE_OFF,
	PROGRAM_CHANGE,
	PITCH_BEND,
	CONTROL_CHANGE,
	MIDI_STOP
} from "../../../packages/audiobus/commands/commands"
import {
	CHANNEL_PRESSURE,
	POLYPHONIC_PRESSURE
} from "../../../packages/audiobus/midi/midi-command-conversion"

const RATE = 48000
const outputs: OutputFM[] = []
afterEach(() => {
	outputs.splice(0).forEach((output) => output.destroy())
	vi.unstubAllGlobals()
})

function processor(options: Record<string, unknown> = {}) {
	let Processor: any
	let name = ""
	vi.stubGlobal("sampleRate", RATE)
	vi.stubGlobal("currentTime", 0)
	vi.stubGlobal(
		"AudioWorkletProcessor",
		class {
			port: any = {}
		}
	)
	vi.stubGlobal("registerProcessor", (id: string, ctor: any) => {
		name = id
		Processor = ctor
	})
	new Function(`return (${register.toString()})`)()({ name: "harmoneasy-fm" })
	expect(name).toBe("harmoneasy-fm")
	const node = new Processor({ processorOptions: options })
	const send = (data: Record<string, unknown>) => node.port.onmessage({ data })
	let frame = 0
	const render = (frames: number) => {
		const out = new Float32Array(frames)
		for (let offset = 0; offset < frames; offset += 128) {
			const count = Math.min(128, frames - offset)
			const channels = [new Float32Array(count), new Float32Array(count)]
			vi.stubGlobal("currentTime", frame / RATE)
			node.process([], [channels], {})
			expect(channels[0]).toEqual(channels[1])
			out.set(channels[0], offset)
			frame += count
		}
		return out
	}
	const play = (program: number, note = 57, velocity = 80) => {
		send({ type: "patch", part: 0, patch: FM_GENERAL_MIDI_PRESETS[program] })
		send({ type: "on", part: 0, note, velocity: velocity / 127, time: frame / RATE })
	}
	return { node, send, render, play }
}
const peak = (samples: Float32Array) => samples.reduce((a, s) => Math.max(a, Math.abs(s)), 0)
const rms = (samples: Float32Array) =>
	Math.sqrt(samples.reduce((a, s) => a + s * s, 0) / samples.length)

it("ships a full General MIDI bank with the original names and level trims", () => {
	expect(FM_GENERAL_MIDI_PRESETS).toHaveLength(128)
	FM_GENERAL_MIDI_PRESETS.forEach((patch, program) => {
		expect(patch.program).toBe(program)
		expect(patch.name).toBeTruthy()
		expect(patch.operators).toHaveLength(6)
		expect(patch.levelTrim).toBeGreaterThan(0)
	})
	expect(FM_GENERAL_MIDI_PRESETS[0].name).toBe("Acoustic Grand Piano")
	expect(FM_GENERAL_MIDI_PRESETS[0].levelTrim).toBeCloseTo(10 ** (1.45 / 20), 10)
	expect(FM_GENERAL_MIDI_PRESETS[127].levelTrim).toBeCloseTo(10 ** (4.9 / 20), 10)
	expect(FM_GENERAL_MIDI_PRESETS[28].levelTrim).toBeCloseTo(10 ** (10 / 20), 10)
})

it("renders a finite, bounded, audible note that decays to silence after note off", () => {
	const { node, send, render, play } = processor()
	render(128)
	play(0)
	const sound = render(RATE)
	expect(sound.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1.5)).toBe(true)
	expect(peak(sound)).toBeGreaterThan(0.01)
	send({ type: "off", part: 0, note: 57 })
	render(RATE)
	expect(render(RATE * 3).every((sample) => Math.abs(sample) < 1e-6)).toBe(true)
	expect(node.activeParts.size).toBe(0)
})

it("measures the level of a velocity 80 A3 on program 0", () => {
	const { play, render } = processor()
	render(128)
	play(0, 57, 80)
	const sound = render(RATE)
	console.log(`fm program 0 A3 velocity 80: peak ${peak(sound)} rms ${rms(sound)}`)
	expect(peak(sound)).toBeLessThan(1)
})

it("sounds different for different programs and stays finite and bounded across the bank", () => {
	const renders = [0, 40, 80, 110].map((program) => {
		const { play, render } = processor()
		render(128)
		play(program)
		const sound = render(8192)
		expect(peak(sound)).toBeGreaterThan(0.001)
		return sound
	})
	for (let a = 0; a < renders.length; a++) {
		for (let b = a + 1; b < renders.length; b++) {
			expect(renders[a]).not.toEqual(renders[b])
		}
	}
	for (const patch of FM_GENERAL_MIDI_PRESETS) {
		const { play, render } = processor()
		render(128)
		play(patch.program, 60, 127)
		const sound = render(6000)
		expect(sound.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1.5)).toBe(
			true
		)
	}
	// Rendering all 128 programs is slow when the whole suite runs in parallel.
}, 60000)

it("keeps voices per note, caps polyphony, bends pitch, and honours panic and destroy", () => {
	const { node, send, render, play } = processor({ polyphony: 4 })
	render(128)
	for (const note of [48, 52, 55, 59, 62, 65]) {
		play(0, note)
	}
	render(256)
	expect(node.parts.get(0).voices.size).toBe(4)
	const flat = render(2048)
	send({ type: "bend", part: 0, value: 2, time: 0 })
	render(128)
	expect(render(2048)).not.toEqual(flat)
	send({ type: "gain", part: 0, value: 0 })
	// Gain glides over about 5 ms
	render(256)
	expect(render(256).every((sample) => sample === 0)).toBe(true)
	send({ type: "gain", part: 0, value: 1 })
	send({ type: "panic" })
	expect(node.parts.get(0).voices.size).toBe(0)
	expect(render(256).every((sample) => sample === 0)).toBe(true)
	send({ type: "destroy" })
	expect(node.process([], [[new Float32Array(128)]], {})).toBe(false)
})

function fixture(options: Record<string, unknown> = {}) {
	const nodes: any[] = []
	const blobs: Blob[] = []
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port = { postMessage: vi.fn(), close: vi.fn() }
			connect = vi.fn()
			disconnect = vi.fn()
			args: unknown[]
			constructor(...args: unknown[]) {
				this.args = args
				nodes.push(this)
			}
		}
	)
	vi.stubGlobal("URL", {
		createObjectURL: (blob: Blob) => (blobs.push(blob), "blob:fm"),
		revokeObjectURL: vi.fn()
	})
	const gain = { value: 1 }
	const disconnect = vi.fn()
	const addModule = vi.fn(async () => {})
	const context = {
		currentTime: 1.5,
		state: "running",
		resume: vi.fn(async () => {}),
		createGain: () => ({ gain, connect: vi.fn(), disconnect }),
		audioWorklet: { addModule }
	} as unknown as AudioContext
	const mixer = { connect: vi.fn() } as unknown as AudioNode
	const output = new OutputFM({ audioContext: context, mixer, ...options })
	outputs.push(output)
	const messages = () => nodes[0].port.postMessage.mock.calls.map(([message]: any[]) => message)
	return { output, nodes, blobs, gain, disconnect, addModule, context, mixer, messages }
}
const cmd = (fields: Record<string, unknown>) => musicalCommand({ channel: 1, ...fields } as any)

it("requires an audio context and connects its output to the mixer", () => {
	expect(() => new OutputFM({} as any)).toThrow(/audio context/)
	const { output, mixer, gain } = fixture({ volume: 0.5 })
	expect(output.output.connect).toHaveBeenCalledWith(mixer)
	expect(gain.value).toBe(0.5)
	expect(output.hasAudioOutput()).toBe(true)
	expect(output.hasMidiOutput()).toBe(false)
	expect(output.presets).toHaveLength(128)
	expect(output.presets[0]).toEqual({ program: 0, name: "Acoustic Grand Piano" })
})

it("loads the worklet lazily from self-contained source and posts notes with the selected patch", async () => {
	const { output, nodes, blobs, addModule, messages } = fixture({ preset: 3 })
	expect(addModule).not.toHaveBeenCalled()
	expect(nodes).toHaveLength(0)
	await output.noteOn(60, 127)
	expect(addModule).toHaveBeenCalledTimes(1)
	expect(nodes).toHaveLength(1)
	expect(nodes[0].args[1]).toBe("harmoneasy-fm")
	expect(nodes[0].args[2]).toMatchObject({ numberOfInputs: 0, outputChannelCount: [2] })
	const source = await blobs[0].text()
	const registered = vi.fn()
	vi.stubGlobal("registerProcessor", registered)
	vi.stubGlobal("AudioWorkletProcessor", class {})
	new Function(source)()
	expect(registered).toHaveBeenCalledWith("harmoneasy-fm", expect.any(Function))
	const [patch, on] = messages()
	expect(patch).toMatchObject({ type: "patch", part: 0 })
	expect(patch.patch.program).toBe(3)
	expect(on).toMatchObject({ type: "on", part: 0, note: 60, velocity: 1, time: 1.5 })
	output.noteOff(60)
	await Promise.resolve()
	expect(messages().at(-1)).toMatchObject({ type: "off", part: 0, note: 60 })
	await output.noteOn(61, 0)
	expect(messages().at(-1)).toMatchObject({ type: "off", note: 61 })
	// Same patch is not resent for every note
	await output.noteOn(62, 64)
	await output.noteOn(63, 64)
	expect(messages().filter((m: any) => m.type === "patch")).toHaveLength(1)
})

it("switches patch on program change and per-channel state on control changes", async () => {
	const { output, messages } = fixture()
	output.loadPreset(40)
	expect(output.options.preset).toBe(40)
	await output.sendCommand(cmd({ type: NOTE_ON, number: 64, velocity: 100, channel: 2 }))
	const patch = messages().find((m: any) => m.type === "patch")
	expect(patch).toMatchObject({ part: 1 })
	expect(patch.patch.program).toBe(40)
	expect(patch.patch.name).toBe(FM_GENERAL_MIDI_PRESETS[40].name)
	// A MIDI program change belongs to its own channel
	await output.sendCommand(cmd({ type: PROGRAM_CHANGE, value: 41, number: 0, channel: 2 }))
	expect(output.options.preset).toBe(40)
	await output.sendCommand(cmd({ type: NOTE_ON, number: 65, velocity: 100, channel: 2 }))
	await output.sendCommand(cmd({ type: NOTE_ON, number: 66, velocity: 100 }))
	const patches = messages().filter((m: any) => m.type === "patch")
	expect(patches.at(-2)).toMatchObject({ part: 1, patch: { program: 41 } })
	expect(patches.at(-1)).toMatchObject({ part: 0, patch: { program: 40 } })

	await output.sendCommand(cmd({ type: PITCH_BEND, value: 16383 }))
	expect(messages().at(-1).value).toBeCloseTo(2 * (8191 / 8192))
	output.configure({ pitchBendRange: 12 })
	await output.sendCommand(cmd({ type: PITCH_BEND, value: 0 }))
	expect(messages().at(-1)).toMatchObject({ type: "bend", part: 0, value: -12 })

	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 7, value: 127 / 2 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 11, value: 127 / 2 }))
	expect(messages().at(-1).value).toBeCloseTo((63.5 / 127) ** 2)

	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 64, value: 127 }))
	await output.sendCommand(cmd({ type: NOTE_ON, number: 70, velocity: 100 }))
	const before = messages().length
	await output.sendCommand(cmd({ type: NOTE_OFF, number: 70 }))
	expect(messages()).toHaveLength(before)
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 64, value: 0 }))
	expect(messages().at(-1)).toMatchObject({ type: "off", part: 0, note: 70 })

	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 123, value: 0 }))
	expect(messages().at(-1)).toMatchObject({ type: "panic", part: 0 })
})

it("keeps a release behind its note while the worklet loads, and drops notes stopped before it is ready", async () => {
	const first = fixture()
	const started = first.output.noteOn(60, 100)
	first.output.noteOff(60)
	await started
	expect(first.messages().map((m: any) => m.type)).toEqual(["patch", "on", "off"])

	const second = fixture()
	const pending = second.output.noteOn(60, 100)
	second.output.allNotesOff()
	await pending
	expect(second.messages().some((m: any) => m.type === "on")).toBe(false)
})

/** Six parallel sines: full output, instant attack, slow release. */
function dx7Voice(change: (voice: Uint8Array) => void = () => {}) {
	const voice = new Uint8Array(155)
	for (let op = 0; op < 6; op++) {
		voice.set([99, 60, 60, 50, 99, 90, 80, 0], op * 21)
		voice[op * 21 + 16] = 99
		voice[op * 21 + 18] = 1
		voice[op * 21 + 20] = 7
	}
	voice.set([99, 99, 99, 99, 50, 50, 50, 50], 126)
	voice[134] = 31
	voice[144] = 24
	voice.set(
		Array.from("E.PIANO 1 ", (letter) => letter.charCodeAt(0)),
		145
	)
	change(voice)
	return voice
}

it("loads a DX7 voice file as the patch bank and renders it", async () => {
	const { output, messages } = fixture()
	expect(await output.loadDX7File(dx7Voice())).toEqual(["E.PIANO 1"])
	expect(output.presets).toEqual([{ program: 0, name: "E.PIANO 1" }])
	await output.noteOn(60, 100)
	const { patch } = messages().find((m: any) => m.type === "patch")
	expect(patch.name).toBe("E.PIANO 1")
	await expect(output.loadDX7File(new Uint8Array(10))).rejects.toThrow(/Unsupported/)
	output.setPresets([])
	expect(output.presets).toHaveLength(128)

	const { send, render } = processor()
	render(128)
	send({ type: "patch", part: 0, patch })
	send({ type: "on", part: 0, note: 60, velocity: 0.8, time: 128 / RATE })
	const sound = render(8192)
	expect(peak(sound)).toBeGreaterThan(0.001)
	expect(sound.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1.5)).toBe(true)
})

it("panics on stop, ignores commands while disconnected, and closes the port on destroy", async () => {
	const { output, nodes, disconnect, messages } = fixture()
	await output.connect()
	expect(nodes).toHaveLength(1)
	await output.sendCommand(cmd({ type: MIDI_STOP }))
	expect(messages().at(-1)).toEqual({ type: "panic" })
	await output.disconnect()
	const count = messages().length
	await output.noteOn(60, 100)
	expect(
		messages()
			.slice(count)
			.filter((m: any) => m.type === "on")
	).toHaveLength(0)
	output.destroy()
	expect(messages().at(-1)).toEqual({ type: "destroy" })
	expect(nodes[0].port.close).toHaveBeenCalled()
	expect(nodes[0].disconnect).toHaveBeenCalled()
	expect(disconnect).toHaveBeenCalled()
	expect(output.isConnected).toBe(false)
})

it("serialises options, dispatches configuration changes and builds a gui", async () => {
	const { output, gain } = fixture()
	const changed = vi.fn()
	output.addEventListener(EVENT_CONFIGURATION_CHANGED, changed)
	output.configure({ volume: 9, preset: 200, pitchBendRange: 5 })
	expect(output.options).toEqual({
		preset: 127,
		volume: 2,
		pitchBendRange: 5,
		polyphony: 16,
		brightness: 1,
		width: 0.5,
		chorus: 0.2,
		glide: 0,
		attack: 1,
		release: 1,
		bank: ""
	})
	expect(JSON.parse(JSON.stringify(output.options))).toEqual(output.options)
	expect(gain.value).toBe(2)
	output.loadPreset(10)
	expect(changed).toHaveBeenCalledTimes(2)
	const gui = await output.createGui()
	expect(await output.createGui()).toBe(gui)
	expect(gui.querySelector("select")).toBeNull()
	const picker = (index: number) => gui.querySelectorAll("ui-select")[index]
	const choose = (index: number, value: string) =>
		picker(index).dispatchEvent(new CustomEvent("valuechange", { detail: { value } }))
	const names = (index: number) =>
		[...picker(index).querySelectorAll("ui-select-item-text")].map((item) => item.textContent)
	expect(names(0)).toHaveLength(FM_BANKS.length + 1)
	expect(names(1)).toHaveLength(128)
	expect(picker(1).getAttribute("default-value")).toBe("10")
	choose(1, "20")
	expect(output.options.preset).toBe(20)
	const numberInputs = [...gui.querySelectorAll("input[type=number]")] as HTMLInputElement[]
	expect(numberInputs).toHaveLength(9)
	expect(numberInputs.every((input) => Boolean(input.dataset.midiControl))).toBe(true)
	expect(gui.querySelector("svg.fm-algo-svg")).not.toBeNull()
	expect(gui.querySelector("svg.fm-algo-svg")!.getAttribute("aria-label")).toContain(
		"Algorithm 5"
	)
	const buttons = [...gui.querySelectorAll(".fm-patch-actions button")] as HTMLButtonElement[]
	expect(buttons).toHaveLength(3)
	buttons[1].click()
	expect(output.options.preset).toBe(21)
	buttons[0].click()
	expect(output.options.preset).toBe(20)
	expect(gui.querySelector("ui-file-input")!.getAttribute("accept")).toBe(".syx")
	await output.loadDX7File(dx7Voice())
	expect(names(1)).toEqual(["1. E.PIANO 1"])
	expect(names(0)).toContain("Loaded DX7 file")
	serveBanks()
	choose(0, "basses")
	await output.ready()
	expect(output.options.bank).toBe("basses")
	expect(names(0)).not.toContain("Loaded DX7 file")
	expect(names(1)).toContain("37. SLAPKLAV")
	choose(0, "general-midi")
	expect(output.options.bank).toBe("")
	expect(names(1)).toHaveLength(128)
	await output.destroyGui()
	expect(gui.isConnected).toBe(false)
})
it("plays commands at their audio time, never earlier than now", async () => {
	const { output, messages } = fixture()
	await output.sendCommand(cmd({ type: NOTE_ON, number: 60, velocity: 100, audioTime: 2 }))
	await output.sendCommand(cmd({ type: NOTE_OFF, number: 60, audioTime: 2.5 }))
	await output.sendCommand(cmd({ type: NOTE_ON, number: 62, velocity: 100, audioTime: 0.5 }))
	expect(messages().filter((m: any) => m.type !== "patch")).toEqual([
		expect.objectContaining({ type: "on", note: 60, time: 2 }),
		expect.objectContaining({ type: "off", note: 60, time: 2.5 }),
		expect.objectContaining({ type: "on", note: 62, time: 1.5 })
	])
})

it("saves a loaded DX7 bank with its options and restores it", async () => {
	const { output } = fixture()
	await output.loadDX7File(dx7Voice())
	const saved = JSON.parse(JSON.stringify(output.options))
	expect(saved.bank).not.toBe("")
	expect(fixture(saved).output.presets).toEqual([{ program: 0, name: "E.PIANO 1" }])
	const other = fixture().output
	other.configure(saved)
	expect(other.presets).toHaveLength(1)
	other.configure({ bank: "" })
	expect(other.presets).toHaveLength(128)
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
	expect(fixture({ bank: "broken" }).output.options.bank).toBe("")
	expect(warn).toHaveBeenCalled()
	warn.mockRestore()
})

it("posts tone changes, the modulation wheel and brightness to the worklet", async () => {
	const { output, nodes, messages } = fixture({ brightness: 1.5 })
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 1, value: 127 }))
	await output.connect()
	expect(nodes[0].args[2].processorOptions.tone).toMatchObject({ brightness: 1.5, width: 0.5 })
	expect(messages()).toContainEqual({ type: "mod", part: 0, value: 1 })
	output.configure({ release: 2 })
	expect(messages().at(-1)).toMatchObject({ type: "tone", value: { release: 2 } })
	const count = messages().length
	output.configure({ volume: 1 })
	expect(messages()).toHaveLength(count)
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 74, value: 64 }))
	expect(messages().at(-1)).toMatchObject({ type: "brightness", part: 0, value: 1 })
})

/** Serves the shipped .syx files from disk to `fetch`. */
function serveBanks() {
	vi.stubGlobal("fetch", async (url: URL) => {
		const name = String(url).split("/").at(-1)
		const file = await readFile(`../../packages/audiobus/instruments/fm/banks/${name}`)
		return new Response(new Uint8Array(file))
	})
}

// Runs before anything caches the effects bank
it("plays General MIDI when a shipped bank cannot be downloaded", async () => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }))
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
	const { output } = fixture({ bank: "effects" })
	await output.ready()
	expect(output.presets).toHaveLength(128)
	expect(output.options.bank).toBe("effects")
	expect(warn).toHaveBeenCalled()
	warn.mockRestore()
})

it("ships DX7 banks whose voices all sound and stay bounded", async () => {
	serveBanks()
	let count = 0
	for (const bank of FM_BANKS) {
		const voices = await loadFMBank(bank)
		expect(voices.length).toBeGreaterThan(0)
		expect(voices.length).toBeLessThanOrEqual(128)
		count += voices.length
		for (const patch of voices) {
			expect(patch.name).not.toMatch(/INIT/)
			const { send, render } = processor()
			send({ type: "patch", part: 0, patch })
			send({ type: "on", part: 0, note: 48, velocity: 0.8, time: 0 })
			const sound = render(24000)
			expect(peak(sound), `${bank.id}: ${patch.name}`).toBeGreaterThan(0.001)
			expect(sound.every((sample) => Math.abs(sample) <= 1.5)).toBe(true)
		}
	}
	expect(count).toBeGreaterThan(400)
}, 120000)

it("restores a shipped bank and holds notes until it has loaded", async () => {
	serveBanks()
	const { output, messages } = fixture({ bank: "synths", preset: 5 })
	expect(output.options).toMatchObject({ bank: "synths", preset: 5 })
	const started = output.noteOn(60, 100)
	output.noteOff(60)
	await started
	const [patch, on, off] = messages()
	expect(patch.patch.name).toBe(output.presets[5].name)
	expect([on.type, off.type]).toEqual(["on", "off"])

	// A later choice wins over one still loading, and a stop drops waiting notes
	output.configure({ bank: "drums" })
	const dropped = output.noteOn(61, 100)
	output.configure({ bank: "basses", preset: 3 })
	await dropped
	await output.ready()
	expect(output.presets[36].name).toBe("SLAPKLAV")
	expect(output.options).toMatchObject({ bank: "basses", preset: 3 })
	expect(messages().some((m: any) => m.type === "on" && m.note === 61)).toBe(false)
})

/** Amplitude of one frequency, measured over a Hann window. */
const partial = (samples: Float32Array, hertz: number) => {
	let real = 0
	let imaginary = 0
	samples.forEach((sample, i) => {
		const windowed = sample * (1 - Math.cos((2 * Math.PI * i) / samples.length))
		real += windowed * Math.cos((2 * Math.PI * hertz * i) / RATE)
		imaginary += windowed * Math.sin((2 * Math.PI * hertz * i) / RATE)
	})
	return (2 * Math.hypot(real, imaginary)) / samples.length
}

it("darkens high notes instead of folding their sidebands back as aliases", () => {
	const patch = decodeDX7Voice(
		dx7Voice((voice) => {
			voice[134] = 4 // Algorithm 5: three modulator and carrier pairs
			for (const op of [0, 2, 4]) {
				voice[op * 21 + 18] = 5
			}
		})
	)
	const { send, render } = processor()
	send({ type: "patch", part: 0, patch })
	// C7 is 2093 Hz, so its third upper sideband at 33.5 kHz folds to 14.5 kHz
	send({ type: "on", part: 0, note: 96, velocity: 1, time: 0 })
	render(256)
	const sound = render(4096)
	const base = 2093.0045
	expect(partial(sound, base)).toBeGreaterThan(0.01)
	expect(partial(sound, RATE - base * 16)).toBeLessThan(partial(sound, base) * 0.03)
})

it("decays DX7 envelopes at a constant rate in decibels", () => {
	const patch = decodeDX7Voice(
		dx7Voice((voice) => {
			for (let op = 0; op < 6; op++) {
				voice.set([99, 40, 40, 50, 99, 0, 0, 0], op * 21)
			}
		})
	)
	const { send, render } = processor()
	send({ type: "patch", part: 0, patch })
	send({ type: "on", part: 0, note: 60, velocity: 0.8, time: 0 })
	render(9600)
	const levels = [0, 1, 2].map(() => rms(render(9600)))
	expect(levels[0]).toBeGreaterThan(levels[1])
	expect(levels[1] / levels[2]).toBeCloseTo(levels[0] / levels[1], 1)
})

it("spreads carriers in stereo while keeping the mono sum", () => {
	const stereo = (width: number) => {
		const { node, send } = processor({ tone: { width } })
		send({ type: "patch", part: 0, patch: FM_GENERAL_MIDI_PRESETS[4] })
		send({ type: "on", part: 0, note: 60, velocity: 0.3, time: 0 })
		const channels = [new Float32Array(4096), new Float32Array(4096)]
		node.process([], [channels], {})
		return channels
	}
	const [left, right] = stereo(1)
	const [mono] = stereo(0)
	expect(left).not.toEqual(right)
	expect(peak(left.map((sample, i) => (sample + right[i]) / 2 - mono[i]))).toBeLessThan(0.002)
})

it("fades stolen and retriggered voices instead of cutting them", () => {
	const { node, render, play } = processor({ polyphony: 1 })
	play(19, 40, 127)
	render(4800)
	play(19, 52, 127)
	render(1)
	const part = node.parts.get(0)
	expect(part.voices.size).toBe(1)
	expect(part.tails).toHaveLength(1)
	render(256)
	expect(part.tails).toHaveLength(0)
})

it("lets brightness, the modulation wheel and release time shape a held note", () => {
	const sound = (messages: Record<string, unknown>[], tone = {}) => {
		const { send, render, play } = processor({ tone })
		messages.forEach((message) => send({ part: 0, time: 0, ...message }))
		play(80, 60)
		return render(24000)
	}
	const plain = sound([])
	const treble = (samples: Float32Array) =>
		rms(samples.map((sample, i) => sample - (samples[i - 1] ?? 0))) / rms(samples)
	expect(treble(sound([], { brightness: 0.2 }))).toBeLessThan(treble(plain))
	expect(treble(sound([{ type: "brightness", value: 0.4 }]))).toBeLessThan(treble(plain))
	expect(sound([{ type: "mod", value: 1 }])).not.toEqual(plain)
	const tail = (release: number) => {
		const { send, render, play } = processor({ tone: { release } })
		play(89, 60)
		render(48000)
		send({ type: "off", part: 0, note: 60 })
		render(9600)
		return rms(render(4800))
	}
	expect(tail(4)).toBeGreaterThan(tail(1) * 1.2)
})

it("holds DX7 envelope stages when adjacent levels are equal instead of skipping them", () => {
	const makePatch = (rate2: number) =>
		decodeDX7Voice(
			dx7Voice((voice) => {
				for (let op = 0; op < 6; op++) {
					// L1 = L2 = 99 holds at peak at rate R2 before decaying to L3 = 0.
					voice.set([99, rate2, 70, 50, 99, 99, 0, 0], op * 21)
				}
			})
		)
	const measureLater = (rate2: number) => {
		const { send, render } = processor()
		send({ type: "patch", part: 0, patch: makePatch(rate2) })
		send({ type: "on", part: 0, note: 60, velocity: 0.8, time: 0 })
		render(12000)
		return rms(render(4096))
	}
	expect(measureLater(25)).toBeGreaterThan(measureLater(99) * 2)
})

it("removes DC offset and keeps DX7 feedback 6 harmonic rather than chaotic", () => {
	const patch = decodeDX7Voice(
		dx7Voice((voice) => {
			voice[134] = 31 // Algorithm 32: OP6 self-feedback
			voice[135] = 6 // Feedback 6 -> pi/2 radians, bright sawtooth
			for (let op = 0; op < 5; op++) {
				voice[op * 21 + 16] = 0
			}
			voice[5 * 21 + 16] = 99
		})
	)
	const { send, render } = processor()
	send({ type: "patch", part: 0, patch })
	send({ type: "on", part: 0, note: 60, velocity: 1, time: 0 })
	render(4096)
	const sound = render(8192)
	const dc = Math.abs(sound.reduce((sum, s) => sum + s, 0) / sound.length)
	expect(dc).toBeLessThan(0.01)
	// Second-difference ratio stays low for a clean sawtooth (chaos is > 1.5)
	let hf = 0
	for (let i = 1; i < sound.length - 1; i++) {
		const d2 = sound[i + 1] - 2 * sound[i] + sound[i - 1]
		hf += d2 * d2
	}
	expect(Math.sqrt(hf / sound.length) / rms(sound)).toBeLessThan(0.6)
})

it("widens single-carrier patches with chorus and glides pitch between consecutive notes", () => {
	const singleCarrier = decodeDX7Voice(
		dx7Voice((voice) => {
			voice[134] = 15 // Algorithm 16: single carrier (OP1)
		})
	)
	const { node, send } = processor({ tone: { chorus: 0.8, width: 0 } })
	send({ type: "patch", part: 0, patch: singleCarrier })
	send({ type: "on", part: 0, note: 60, velocity: 0.8, time: 0 })
	const channels = [new Float32Array(4096), new Float32Array(4096)]
	node.process([], [channels], {})
	expect(channels[0]).not.toEqual(channels[1])

	// Glide shifts the start of a new note toward the previous note's pitch
	const renderGlide = (glide: number) => {
		const p = processor({ tone: { glide } })
		p.play(80, 48, 100)
		p.render(4800)
		p.play(80, 60, 100)
		return p.render(4800)
	}
	expect(renderGlide(0.4)).not.toEqual(renderGlide(0))
})

it("routes aftertouch, pan, chorus, glide, attack, release and controller reset over MIDI", async () => {
	const { output, messages } = fixture()
	await output.connect()
	await output.sendCommand(cmd({ type: CHANNEL_PRESSURE, value: 127 }))
	await output.sendCommand(cmd({ type: POLYPHONIC_PRESSURE, number: 60, value: 64 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 10, value: 127 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 93, value: 127 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 5, value: 64 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 65, value: 127 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 72, value: 96 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 73, value: 32 }))
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 121, value: 0 }))
	const types = messages().map((m: any) => m.type)
	expect(types).toEqual([
		"pressure",
		"polyPressure",
		"pan",
		"chorus",
		"glideTime",
		"glideOn",
		"release",
		"attack",
		"resetControllers"
	])
})

it("parses DX7 .syx files with trailing padding, zeroed checksums and companion ACED frames", () => {
	const voice = dx7Voice()
	// Companion DX7II ACED SysEx frame (format 0x05) + single voice with zeroed checksum + trailing zeros
	const aced = [0xf0, 0x43, 0x00, 0x05, 0x00, 0x04, 0x01, 0x02, 0x03, 0x04, 0x00, 0xf7]
	const vced = [0xf0, 0x43, 0x00, 0x00, 0x01, 0x1b, ...voice, 0x00, 0xf7, 0x00, 0x00]
	const parsed = parseDX7Presets(new Uint8Array([...aced, ...vced]))
	expect(parsed).toHaveLength(1)
	expect(parsed[0].name).toBe("E.PIANO 1")
})