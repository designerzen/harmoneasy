// @vitest-environment happy-dom
// The circuit model's own tests live in packages/audiobus-output-tb303; these cover how it plays and
// looks in Audiobus.
import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import register303 from "../../../packages/audiobus/instruments/303/processor.js"
import { SYNTH_303_PARAMETERS } from "../../../packages/audiobus/instruments/303/parameters"
import registerTB303Processor from "../../../packages/audiobus/wam/tb303/processor.js"
import {
	TB303_CONTROL_GROUPS,
	TB303_ID,
	TB303_PARAMETERS
} from "../../../packages/audiobus/wam/tb303/parameters"
import { createTB303Gui, destroyTB303Gui } from "../../../packages/audiobus/wam/tb303/gui"
import { formatValue } from "../../../packages/audiobus-output-tb303/src/panel/controls"
import { WAM_AUTOMATION_EVENT, WAM_MIDI_EVENT } from "../../../packages/audiobus/wam/host"
import OutputTB303 from "../../../packages/audiobus/io/outputs/output-tb303"
import { restoreDevice } from "../../../packages/audiobus/io/workspace-devices"
import { createContextSetup, START_CONTEXTS } from "../source/services/start-contexts"
import { defineGadgetStubs } from "./gadget-stubs"

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

function processor(rate = 48000, parameters: Record<string, number> = {}) {
	let Processor: any
	vi.stubGlobal("sampleRate", rate)
	vi.stubGlobal("webAudioModules", {
		getModuleScope: () => ({
			WamProcessor: class {},
			WamParameterInfo: class {
				constructor(id: string, config: object) {
					Object.assign(this, { id }, config)
				}
			}
		})
	})
	vi.stubGlobal("registerProcessor", (id: string, ctor: any) => {
		expect(id).toBe(TB303_ID)
		Processor = ctor
	})
	new Function(`return (${registerTB303Processor.toString()})`)()(TB303_ID, TB303_PARAMETERS)
	const node = new Processor({})
	node._parameterInterpolators = Object.fromEntries(
		Object.entries(TB303_PARAMETERS).map(([id, config]) => [
			id,
			{ values: new Float32Array(128).fill(parameters[id] ?? config.defaultValue) }
		])
	)
	Object.assign(node.controls, parameters)
	return node
}
function render(node: any, frames = 128) {
	const result = new Float32Array(frames)
	for (let offset = 0; offset < frames; offset += 128) {
		const size = Math.min(128, frames - offset)
		const channels = [new Float32Array(size), new Float32Array(size)]
		node._process(0, size, [], [channels])
		expect(channels[0]).toEqual(channels[1])
		result.set(channels[0], offset)
	}
	return result
}
const rms = (audio: Float32Array) =>
	Math.sqrt(audio.reduce((sum, s) => sum + s * s, 0) / audio.length)
const midi = (node: any, ...bytes: number[]) => node._onMidi({ bytes })

describe("TB-303 phrasing", () => {
	it("slides between overlapping notes without retriggering or resetting phase", () => {
		const node = processor()
		midi(node, 0x90, 48, 80)
		render(node, 2400)
		const envelope = node.mainEnvelope,
			phase = node.phase
		midi(node, 0x90, 72, 80)
		expect(node.mainEnvelope).toBe(envelope)
		expect(node.phase).toBe(phase)
		expect(node.pitch).toBeCloseTo(48, 1)
		render(node, 1056) // 22 ms
		expect(node.pitch).toBeGreaterThan(54)
		expect(node.pitch).toBeLessThan(70)
		expect(node.mainEnvelope).toBeLessThan(envelope)
		midi(node, 0x80, 48, 0)
		expect(node.active.note).toBe(72)
		expect(node.gate).toBe(true)
		render(node, 14400)
		expect(node.pitch).toBeCloseTo(72, 1)
		midi(node, 0x80, 72, 0)
		expect(node.gate).toBe(false)
	})
	it("uses one voice across channels and returns to the last held note", () => {
		const node = processor()
		midi(node, 0x90, 36, 80)
		midi(node, 0x91, 43, 80)
		midi(node, 0x92, 48, 80)
		expect(node.active.note).toBe(48)
		midi(node, 0x82, 48, 0)
		expect(node.active.note).toBe(43)
		midi(node, 0xb1, 120, 0)
		expect(node.active.note).toBe(36)
		midi(node, 0xb0, 120, 0)
		expect(node.active).toBeNull()
		expect(rms(render(node))).toBe(0)
	})
	it("implements binary accent rather than velocity-dependent volume", () => {
		const a = processor(),
			b = processor()
		midi(a, 0x90, 45, 30)
		midi(b, 0x90, 45, 99)
		expect(render(a, 4096)).toEqual(render(b, 4096))
		const accented = processor()
		midi(accented, 0x90, 45, 100)
		render(accented, 4096)
		expect(accented.accented).toBe(true)
		expect(accented.accentCapacitor).toBeGreaterThan(0)
		expect(accented.mainEnvelope).toBeLessThan(a.mainEnvelope)
	})
	it("handles sustain, bend, controller reset and panic after releasing an accented note", () => {
		const node = processor()
		midi(node, 0x91, 45, 120)
		render(node, 1024)
		midi(node, 0xb1, 64, 127)
		midi(node, 0x81, 45, 0)
		expect(node.gate).toBe(true)
		midi(node, 0xe1, 127, 127)
		expect(node.targetPitch).toBeGreaterThan(46.99)
		midi(node, 0xb1, 121, 0)
		expect(node.gate).toBe(false)
		expect(node.held).toHaveLength(0)
		midi(node, 0xb1, 120, 0)
		expect(rms(render(node, 512))).toBe(0)
	})
})

describe("TB-303 circuit and rendering", () => {
	// Offline rendering at 96 kHz is slow when the whole suite runs in parallel.
	it.each([44100, 48000, 96000])(
		"renders audible short Acid House gates at %i Hz",
		(rate) => {
			// The preset lowers A3 an octave and emits 1/32 gates at 120 BPM.
			// Include the application's 50% master volume and 85% dry mix.
			for (const note of [45, 48, 52, 57, 60, 64]) {
				const node = processor(rate)
				midi(node, 0x90, note, 80)
				const audio = render(node, Math.round(rate / 16)).map((value) => value * 0.5 * 0.85)
				expect(rms(audio)).toBeGreaterThan(0.025)
				expect(Math.max(...audio.map(Math.abs))).toBeLessThan(0.5)
				midi(node, 0x80, note, 0)
				render(node, Math.round(rate * 0.3))
				expect(rms(render(node))).toBeLessThan(1e-5)
			}
		},
		20_000
	)
	it("preserves oscillator pitch across sample rates and varies pulse width with pitch", () => {
		for (const rate of [44100, 48000, 96000]) {
			const node = processor(rate)
			let crossings = 0,
				previous = 0
			const length = (rate * 4) / 10
			for (let i = 0; i < length; i++) {
				const sample = node._oscillatorSample(440, 1)
				if (previous < 0 && sample >= 0) {
					crossings++
				}
				previous = sample
			}
			expect(Math.abs(crossings - 44)).toBeLessThanOrEqual(1) // 44 cycles
		}
		const duty = (hz: number) => {
			const node = processor(),
				length = Math.round((192000 / hz) * 20)
			let high = 0
			for (let i = 0; i < length; i++) {
				if (node._oscillatorSample(hz, 1) > 0) {
					high++
				}
			}
			return high / length
		}
		expect(duty(32.7032)).toBeGreaterThan(0.6)
		expect(duty(1046.5)).toBeLessThan(0.5)
	})
	it.each([22050, 44100, 48000, 96000])(
		"stays finite, bounded and releases to silence at %i Hz",
		(rate) => {
			const node = processor(rate, {
				cutoff: 5000,
				resonance: 1,
				envMod: 1,
				accent: 1,
				volume: 1,
				waveform: 1
			})
			expect(rms(render(node))).toBe(0)
			midi(node, 0x90, 36, 127)
			const audio = render(node, Math.round(rate / 10))
			expect(audio.every(Number.isFinite)).toBe(true)
			expect(Math.max(...audio.map(Math.abs))).toBeLessThan(1.01)
			expect(rms(audio)).toBeGreaterThan(0.0001)
			midi(node, 0x90, 127, 127)
			render(node, 1024)
			midi(node, 0x80, 36, 0)
			midi(node, 0x80, 127, 0)
			render(node, Math.round(rate * 0.8))
			expect(rms(render(node))).toBeLessThan(1e-6)
		}
	)
	it("keeps event boundaries intact and smoothly applies automation", () => {
		const node = processor()
		const channel = new Float32Array(128).fill(0.5)
		node._process(16, 32, [], [[channel]])
		expect(channel[15]).toBe(0.5)
		expect(channel[16]).toBe(0)
		expect(channel[32]).toBe(0.5)
		midi(node, 0x90, 48, 100)
		node._parameterInterpolators.cutoff.values.fill(5000)
		render(node, 1)
		expect(node.controls.cutoff).toBeGreaterThan(450)
		expect(node.controls.cutoff).toBeLessThan(5000)
	})
	it("actually rejects frequencies above the output Nyquist during decimation", () => {
		const node = processor()
		const magnitude = (frequency: number) => {
			let re = 0,
				im = 0
			for (let i = 0; i < node.fir.length; i++) {
				re += node.fir[i] * Math.cos(2 * Math.PI * frequency * i)
				im -= node.fir[i] * Math.sin(2 * Math.PI * frequency * i)
			}
			return Math.hypot(re, im)
		}
		expect(magnitude(0.05)).toBeGreaterThan(0.999)
		expect(magnitude(0.15)).toBeLessThan(0.0002)
		expect(magnitude(0.25)).toBeLessThan(0.00001)
	})
})

describe("303-inspired improvements without replacing the TB-303 voice", () => {
	function original303(rate: number, patch: Record<string, number> = {}) {
		const bytes = readFileSync("../../packages/audiobus/instruments/303/wavetable.bin")
		const wavetable = new Float32Array(
			bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
		)
		let Processor: any
		vi.stubGlobal("sampleRate", rate)
		vi.stubGlobal(
			"AudioWorkletProcessor",
			class {
				port = {}
			}
		)
		vi.stubGlobal("registerProcessor", (_id: string, ctor: any) => {
			Processor = ctor
		})
		new Function(`return (${register303.toString()})`)()(SYNTH_303_PARAMETERS)
		const node = new Processor({ processorOptions: { wavetable } })
		const parameters = Object.fromEntries(
			Object.entries(SYNTH_303_PARAMETERS).map(([id, config]) => [
				id,
				new Float32Array([patch[id] ?? config.defaultValue])
			])
		)
		const channels = [new Float32Array(4096)]
		node.process([], [channels], parameters)
		return { node, parameters, channels }
	}
	it.each([44100, 48000, 96000])(
		"retains a different rendered timbre from 303 at %i Hz",
		(rate) => {
			for (const waveform of [0, 1]) {
				const patch = {
					cutoff: 1000,
					resonance: 0.65,
					envMod: 0.55,
					accent: 0.65,
					waveform,
					threshold: 0,
					volume: 0.65
				}
				const tb = processor(rate, patch)
				const legacy = original303(rate, { ...patch, decay: 500 })
				midi(tb, 0x90, 48, 80)
				legacy.node.midi([0x90, 48, 80])
				const audio = render(tb, 4096)
				legacy.node.process([], [legacy.channels], legacy.parameters)
				const difference = audio.map((sample, i) => sample - legacy.channels[0][i])
				expect(rms(audio)).toBeGreaterThan(0.01)
				expect(rms(legacy.channels[0])).toBeGreaterThan(0.01)
				expect(rms(difference)).toBeGreaterThan(0.02)
			}
		}
	)
	it("has a progressive resonance taper while leaving the circuit response independent", () => {
		const node = processor()
		expect(node._resonance(0)).toBe(0)
		expect(node._resonance(1)).toBe(1)
		expect(node._resonance(0.5)).toBeGreaterThan(0.8)
		expect(node._resonance(0.5)).toBeLessThan(node._resonance(0.75))
	})
	it("bypasses distortion by default and changes timbre with foldback shape", () => {
		const clean = processor(),
			a = processor(48000, { threshold: 1, shape: 0 }),
			b = processor(48000, { threshold: 1, shape: 1 })
		for (const sample of [-0.9, -0.3, 0, 0.3, 0.9]) {
			expect(clean._distortSample(sample, 0, 0.5)).toBe(sample)
		}
		for (const node of [clean, a, b]) {
			midi(node, 0x90, 45, 127)
		}
		const dry = render(clean, 4096),
			clipped = render(a, 4096),
			folded = render(b, 4096)
		expect(rms(dry.map((sample, i) => sample - clipped[i]))).toBeGreaterThan(0.01)
		expect(rms(folded.map((sample, i) => sample - clipped[i]))).toBeGreaterThan(0.01)
	})
	it("times delay repeats correctly and clears released tails on panic", () => {
		const node = processor(48000, { delayTime: 0.01, delaySend: 0.5, delayFeedback: 0.5 })
		const impulse = Array.from({ length: 961 }, (_, i) =>
			node._delaySample(i === 0 ? 1 : 0, node.controls)
		)
		expect(impulse[0]).toBe(1)
		expect(impulse[480]).toBe(0.5)
		expect(impulse[960]).toBe(0.25)
		midi(node, 0x91, 48, 127)
		render(node, 4096)
		midi(node, 0x81, 48, 0)
		expect(rms(render(node, 1024))).toBeGreaterThan(0.001)
		midi(node, 0xb1, 120, 0)
		expect(rms(render(node, 1024))).toBe(0)
	})
})

describe("TB-303 output and panel", () => {
	it("restores the acid house preset output, routes to the mixer, forwards MIDI, resumes audio and cleans up", async () => {
		vi.stubGlobal("AudioWorkletNode", class {})
		const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() },
			mixer = {} as AudioNode
		const context = {
			state: "suspended",
			resume: vi.fn(async () => {
				context.state = "running"
			}),
			currentTime: 4,
			createGain: () => gain,
			destination: {}
		}
		const setup = createContextSetup(
			START_CONTEXTS.find((context) => context.id === "acid-house")!
		)
		const saved = setup.devices.find((device) => device.id === "synth")!
		const audioNode = {
			connect: vi.fn(),
			disconnect: vi.fn(),
			destroy: vi.fn(),
			scheduleEvents: vi.fn()
		}
		// The engine starts loading as soon as the Output is created.
		vi.spyOn(OutputTB303.prototype as any, "createPlugin").mockResolvedValue({
			audioNode,
			descriptor: { name: "TB-303" },
			createGui: async () => document.createElement("section")
		})
		const output = await restoreDevice(
			saved,
			{
				audioContext: context as unknown as AudioContext,
				outputMixer: mixer as GainNode,
				now: () => context.currentTime
			},
			new Map()
		)
		await vi.waitFor(() => expect(output.isConnected).toBe(true))
		const gui = await output.createGui!()
		expect(output.name).toBe("TB-303")
		expect(output.configurationAffectsNoteRouting).toBe(false)
		expect(gain.connect).toHaveBeenCalledWith(mixer)
		expect(context.resume).toHaveBeenCalledOnce()
		expect(gui.querySelector("section")).not.toBeNull()
		expect(gui.querySelector('input[type="url"], input[type="search"]')).toBeNull()
		output.noteOn(48, 120)
		expect(audioNode.scheduleEvents).toHaveBeenCalledWith({
			type: WAM_MIDI_EVENT,
			time: 4,
			data: { bytes: [0x90, 48, 120] }
		})
		await output.disconnect!()
		expect(audioNode.destroy).toHaveBeenCalledOnce()
		await output.destroyGui!()
	})
	it("exposes only sound controls, schedules changes, reflects automation and removes listeners", async () => {
		const node = Object.assign(new EventTarget(), {
			context: { currentTime: 3 },
			getParameterValues: async () => ({}),
			scheduleEvents: vi.fn()
		})
		const remove = vi.spyOn(node, "removeEventListener")
		defineGadgetStubs()
		const gui = await createTB303Gui(node)
		const root = gui.shadowRoot!
		type Dial = HTMLElement & { value: number }
		expect(root.querySelectorAll("ag-dial")).toHaveLength(16)
		expect(root.querySelectorAll("ui-segmented-control")).toHaveLength(4)
		expect(root.querySelectorAll("input, select, button")).toHaveLength(0)
		expect(Object.values(TB303_CONTROL_GROUPS).flat().sort()).toEqual(
			Object.keys(TB303_PARAMETERS).sort()
		)
		const cutoff = root.querySelector<Dial>('ag-dial[label="Cutoff"]')!
		const readout = cutoff.parentElement!.querySelector(".value")!
		expect(readout.textContent).toBe("550 Hz")
		cutoff.value = 100
		cutoff.dispatchEvent(new Event("input"))
		expect(readout.textContent).toBe("3.20 kHz")
		expect(node.scheduleEvents).toHaveBeenCalledWith({
			type: WAM_AUTOMATION_EVENT,
			time: 3,
			data: { id: "cutoff", value: 3200, normalized: false }
		})
		node.dispatchEvent(
			new CustomEvent(WAM_AUTOMATION_EVENT, {
				detail: { data: { id: "cutoff", value: 180 } }
			})
		)
		expect(cutoff.value).toBe(0)
		node.dispatchEvent(
			new CustomEvent(WAM_AUTOMATION_EVENT, {
				detail: { data: { id: "cutoff", value: 1, normalized: true } }
			})
		)
		expect(cutoff.value).toBe(100)
		expect(node.scheduleEvents).toHaveBeenCalledTimes(1)
		const glide = root.querySelector('[aria-label="Glide"]')!
		glide.dispatchEvent(new CustomEvent("valuechange", { detail: { value: "1" } }))
		expect(node.scheduleEvents).toHaveBeenLastCalledWith({
			type: WAM_AUTOMATION_EVENT,
			time: 3,
			data: { id: "slideMode", value: 1, normalized: false }
		})
		const waveform = root.querySelector('[aria-label="Waveform"]')!
		waveform.dispatchEvent(new CustomEvent("valuechange", { detail: { value: "1" } }))
		expect(node.scheduleEvents).toHaveBeenLastCalledWith({
			type: WAM_AUTOMATION_EVENT,
			time: 3,
			data: { id: "waveform", value: 1, normalized: false }
		})
		destroyTB303Gui(gui)
		expect(remove).toHaveBeenCalledWith(WAM_AUTOMATION_EVENT, expect.any(Function))
	})
	it("draws finite scopes across every control's range", async () => {
		defineGadgetStubs()
		const node = Object.assign(new EventTarget(), {
			context: { currentTime: 0 },
			getParameterValues: async () => ({}),
			scheduleEvents: vi.fn()
		})
		const gui = await createTB303Gui(node)
		const paths = () =>
			[...gui.shadowRoot!.querySelectorAll(".trace, .ghost")]
				.map((path) => path.getAttribute("d"))
				.join(" ")
		for (const [id, { minValue, maxValue, defaultValue }] of Object.entries(TB303_PARAMETERS)) {
			for (const value of [minValue, maxValue, defaultValue]) {
				node.dispatchEvent(
					new CustomEvent(WAM_AUTOMATION_EVENT, { detail: { data: { id, value } } })
				)
				expect(paths()).not.toMatch(/NaN|Infinity|undefined/)
			}
		}
		destroyTB303Gui(gui)
	})
	it("reads delay feedback as its true amount", () => {
		expect(formatValue(TB303_PARAMETERS.delayFeedback, 0.85)).toBe("85%")
	})
})