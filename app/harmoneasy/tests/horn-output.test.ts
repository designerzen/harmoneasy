// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import register from "../../../packages/audiobus/instruments/horn/processor.js"
import OutputHorn, {
	HORN_MODELS,
	HORN_STYLES
} from "../../../packages/audiobus/io/outputs/output-horn"
import { midiToCommand } from "../../../packages/audiobus/midi/midi-command-conversion"

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

const midi = (bytes: number[]) => midiToCommand(bytes, 0, "test")!

function fixture(rate = 48000) {
	let Processor: any
	vi.stubGlobal("sampleRate", rate)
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
	const processor = new Processor()
	const send = (data: Record<string, unknown>) => processor.port.onmessage({ data })
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port = { postMessage: send, close: vi.fn() }
			connect() {}
			disconnect() {}
		}
	)
	vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test")
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
	const audioContext = {
		currentTime: 0,
		createGain: () => ({
			gain: { setTargetAtTime: vi.fn() },
			connect: vi.fn(),
			disconnect: vi.fn()
		}),
		audioWorklet: { addModule: vi.fn(async () => {}) }
	} as unknown as AudioContext
	const output = new OutputHorn({ audioContext, mixer: {} as AudioNode, vibrato: 0 })
	function render(seconds: number) {
		const samples = new Float32Array(Math.round(seconds * rate))
		for (let i = 0; i < samples.length; i += 128) {
			vi.stubGlobal("currentTime", audioContext.currentTime + i / rate)
			processor.process([], [[samples.subarray(i, i + 128)]])
		}
		Object.assign(audioContext, {
			currentTime: audioContext.currentTime + samples.length / rate
		})
		return samples
	}
	return { output, render, processor }
}

function rms(samples: Float32Array) {
	return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)
}

it("keeps playing style independent of the instrument and bell", async () => {
	const { output, render } = fixture()
	expect(output.options.style).toBe("Natural")
	output.configure({ model: "Cornet", mute: "Cup" })
	for (const style of HORN_STYLES) {
		output.configure({ style })
		output.configure({ style: "unknown" })
		expect(output.options).toMatchObject({ style, model: "Cornet", mute: "Cup" })
		await output.noteOn(65)
		const audio = render(0.35)
		expect(rms(audio)).toBeGreaterThan(0.005)
		expect(audio.every(Number.isFinite)).toBe(true)
		output.allNotesOff()
	}
	output.destroy()
})

it("cuts staccato notes short and tongues a new overlapping note", async () => {
	const { output, render } = fixture()
	output.configure({ style: "Staccato" })
	await output.noteOn(60)
	expect(rms(render(0.1))).toBeGreaterThan(0.05)
	expect(rms(render(0.4).slice(-2400))).toBeLessThan(0.001)
	await output.noteOn(64)
	expect(rms(render(0.1))).toBeGreaterThan(0.05)
	output.destroy()
})

it("scoops into pitch and falls only after release", async () => {
	const { output, render, processor } = fixture()
	output.configure({ style: "Jazz scoop" })
	await output.noteOn(65)
	render(0.025)
	expect(processor.pitch).toBeLessThan(64.5)
	render(0.4)
	expect(processor.pitch).toBeCloseTo(65, 2)
	output.configure({ style: "Fall-off" })
	render(0.1)
	expect(processor.pitch).toBeCloseTo(65, 2)
	output.noteOff(65)
	render(0.1)
	expect(processor.pitch).toBeLessThan(61)
	expect(rms(render(1).slice(-512))).toBe(0)
	output.destroy()
})

it.each([44100, 48000, 96000])("locks onto concert pitch and releases at %i Hz", async (rate) => {
	const { output, render } = fixture(rate)
	for (const note of [52, 58, 65, 69, 76, 82]) {
		await output.noteOn(note, 100)
		const samples = render(0.4).slice(rate * 0.2)
		expect(rms(samples)).toBeGreaterThan(0.05)
		const hz = 440 * 2 ** ((note - 69) / 12)
		// Locate the correlation peak within a semitone of the intended period.
		let best = Infinity,
			period = 0
		for (
			let lag = Math.floor((rate / hz) * 0.94);
			lag <= Math.ceil((rate / hz) * 1.06);
			lag++
		) {
			let error = 0
			for (let i = 0; i < samples.length / 2; i++) {
				error += (samples[i] - samples[i + lag]) ** 2
			}
			if (error < best) {
				best = error
				period = lag
			}
		}
		expect(Math.abs(1200 * Math.log2(rate / period / hz))).toBeLessThan(20)
		output.noteOff(note)
		expect(rms(render(0.4).slice(-512))).toBe(0)
	}
	output.destroy()
})

it("schedules notes while loading, returns to held notes and cancels queued playback", async () => {
	const { output, render, processor } = fixture()
	const on = output.noteOn(60)
	await output.sendCommand({ ...midi([144, 67, 110]), audioTime: 0.2 })
	await on
	render(0.15)
	expect(processor.voice.number).toBe(60)
	render(0.1)
	expect(processor.voice.number).toBe(67)
	output.noteOff(67)
	render(0.05)
	expect(processor.voice.number).toBe(60)
	await output.sendCommand({ ...midi([144, 69, 110]), audioTime: 0.5 })
	output.allNotesOff()
	expect(rms(render(0.6))).toBe(0)
	output.destroy()
})

it("changes dynamics with breath and pressure, supports mutes and bends", async () => {
	const { output, render, processor } = fixture()
	await output.noteOn(62, 60)
	const soft = rms(render(0.35).slice(-4800))
	await output.sendCommand(midi([208, 127]))
	expect(rms(render(0.25).slice(-4800))).toBeGreaterThan(soft)
	await output.sendCommand(midi([224, 127, 127]))
	output.configure({ mute: "Straight" })
	expect(rms(render(0.2).slice(-4800))).toBeGreaterThan(0.01)
	expect(processor.pitch).toBeCloseTo(64, 2)
	await output.sendCommand(midi([176, 2, 0]))
	expect(rms(render(0.5).slice(-4800))).toBeLessThan(0.0001)
	await output.sendCommand(midi([176, 2, 127]))
	expect(rms(render(0.5).slice(-4800))).toBeGreaterThan(0.05)
	output.destroy()
})
it("plays all nine brass profiles and keeps the last valid selection", async () => {
	const { output, render } = fixture()
	expect(output.name).toBe("Horn")
	expect(output.options.model).toBe("Trumpet")
	const levels = new Set<number>()
	for (const model of HORN_MODELS) {
		output.configure({ model: model.name })
		expect(output.options.model).toBe(model.name)
		await output.noteOn(58, 95)
		const signal = render(0.35)
		expect(signal.every((x) => Number.isFinite(x) && Math.abs(x) < 1)).toBe(true)
		const level = rms(signal.slice(-4800))
		expect(level).toBeGreaterThan(0.03)
		levels.add(Math.round(level * 1000))
		output.allNotesOff()
	}
	expect(HORN_MODELS).toHaveLength(9)
	expect(levels.size).toBeGreaterThan(5)
	output.configure({ model: "unknown" })
	expect(output.options.model).toBe("Tuba")
	output.destroy()
})

it("uses a longer slide on the trombone without transposing concert MIDI", async () => {
	const { output, render, processor } = fixture()
	output.configure({ model: "Trombone" })
	await output.noteOn(46)
	render(0.2)
	await output.noteOn(53)
	render(0.025)
	expect(processor.pitch).toBeGreaterThan(46)
	expect(processor.pitch).toBeLessThan(51)
	render(0.3)
	expect(processor.pitch).toBeCloseTo(53, 1)
	output.destroy()
})

// Level of one partial, from a Hann-windowed correlation.
function partial(samples: Float32Array, hz: number, rate = 48000) {
	let re = 0
	let im = 0
	samples.forEach((x, i) => {
		const windowed = x * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / samples.length))
		re += windowed * Math.cos((2 * Math.PI * hz * i) / rate)
		im += windowed * Math.sin((2 * Math.PI * hz * i) / rate)
	})
	return Math.hypot(re, im)
}

it("radiates a bell formant that brightens with breath and brilliance", async () => {
	const { output, render } = fixture()
	output.configure({ model: "Trombone" })
	const hz = 440 * 2 ** ((46 - 69) / 12)
	const spectrum = async (velocity: number, brilliance = 0.55) => {
		output.configure({ brilliance })
		await output.noteOn(46, velocity)
		const samples = render(0.6).slice(-14400)
		output.allNotesOff()
		return Array.from({ length: 30 }, (_, i) => partial(samples, hz * (i + 1)))
	}
	const share = (levels: number[]) =>
		rms(new Float32Array(levels.slice(14))) / rms(new Float32Array(levels))
	const soft = await spectrum(32)
	const loud = await spectrum(118)
	// Low brass radiates its fundamental far more weakly than the partials near the bell cutoff.
	expect(Math.max(...loud) / loud[0]).toBeGreaterThan(2)
	expect(share(loud)).toBeGreaterThan(3 * share(soft))
	expect(share(await spectrum(90, 0))).toBeLessThan(share(await spectrum(90, 0.55)))
	expect(share(await spectrum(90, 0.55))).toBeLessThan(share(await spectrum(90, 1)))
	output.destroy()
})

it("keeps low tuba notes in tune", async () => {
	vi.spyOn(Math, "random").mockReturnValue(0.5)
	const { output, render } = fixture()
	output.configure({ model: "Tuba" })
	await output.noteOn(29, 80)
	const samples = render(1.5).slice(-48000)
	const hz = 440 * 2 ** ((29 - 69) / 12)
	// The tenth partial magnifies any pitch error tenfold.
	let best = 0
	let found = 0
	for (let cents = -40; cents <= 40; cents++) {
		const level = partial(samples, 10 * hz * 2 ** (cents / 1200))
		if (level > best) {
			best = level
			found = cents
		}
	}
	expect(Math.abs(found)).toBeLessThan(12)
	output.destroy()
})

it("keeps worst-case muted output below clipping across all models", async () => {
	const { output, render } = fixture()
	for (const model of HORN_MODELS) {
		for (const mute of ["Open", "Harmon"] as const) {
			output.configure({ model: model.name, mute, breath: 1, brilliance: 1 })
			await output.sendCommand(midi([208, 127]))
			await output.noteOn(model.root + 24, 127)
			const samples = render(0.35)
			const peak = samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0)
			expect(peak).toBeLessThan(0.95)
			expect(samples.every(Number.isFinite)).toBe(true)
			output.allNotesOff()
		}
	}
	output.destroy()
})