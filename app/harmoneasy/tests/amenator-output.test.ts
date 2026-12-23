// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { PulseGrid } from "../../../packages/netronome/src/pulse-grid.js"
import { runInNewContext } from "node:vm"
import { afterEach, describe, expect, it, vi } from "vitest"
import OutputAmenator from "../../../packages/audiobus/io/outputs/output-amenator"
import {
	AMEN_SOURCE_BPM,
	AMEN_STABS,
	renderAmenBreak,
	renderStab,
	type AmenStab
} from "../../../packages/audiobus/io/outputs/amenator/amen-synth"
import {
	AMEN_PATTERNS,
	audibleRegion,
	chopPoints,
	guessBars,
	parsePattern,
	patternSteps,
	planStep,
	originalSteps,
	randomisePattern,
	rotatePattern,
	type AmenPattern
} from "../../../packages/audiobus/io/outputs/amenator/amen-pattern"
import { defineDevice, deviceDefinition } from "../../../packages/audiobus/io/device-definition"
import { musicalCommand } from "../../../packages/audiobus/io/event-clip"
import { NOTE_ON, PLAYBACK_STOP } from "../../../packages/audiobus/commands/commands"
import { OUTPUT_FACTORIES } from "../../../packages/audiobus/io/output-factory"

const outputs: OutputAmenator[] = []
afterEach(() => {
	outputs.splice(0).forEach((output) => output.destroy())
	vi.unstubAllGlobals()
	document.body.replaceChildren()
})

async function fixture(options: Record<string, any> = {}) {
	const messages: any[] = []
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port = {
				onmessage: undefined,
				postMessage: (message: any) => messages.push(message),
				close: vi.fn()
			}
			connect = vi.fn()
			disconnect = vi.fn()
		}
	)
	const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
	const audioContext = {
		currentTime: 0,
		state: "running",
		destination: {},
		createGain: () => gain,
		resume: vi.fn(),
		audioWorklet: { addModule: vi.fn(async () => {}) }
	}
	const output = new OutputAmenator({ audioContext, ...options })
	outputs.push(output)
	await output.ready
	const plays = () => messages.filter((message) => message.type === "play")
	const tick = (step: number, bpm = 170) =>
		output.onClockTick({ step, bpm, triggerAt: step, stepDuration: 15 / bpm })
	return { output, messages, plays, tick, audioContext }
}

describe("Amen patterns", () => {
	it("writes 32 steps that stay inside the break", () => {
		for (const pattern of Object.keys(AMEN_PATTERNS) as AmenPattern[]) {
			const steps = patternSteps(pattern, originalSteps())
			expect(steps, pattern).toHaveLength(32)
			expect(steps.every((step) => step.slice >= -1 && step.slice < 32)).toBe(true)
		}
		expect(parsePattern("3r*4 -")).toEqual([
			{ slice: 3, reverse: true, roll: 4 },
			{ slice: -1 }
		])
	})
	it("plays the original straight without chaos and repeats random choices", () => {
		const request = {
			pattern: "original" as const,
			custom: originalSteps(),
			position: 37,
			sliceCount: 32,
			chaos: 0,
			fill: false,
			seed: 1
		}
		expect(planStep(request)?.slice).toBe(5)
		expect(planStep({ ...request, chaos: 1 })).toEqual(planStep({ ...request, chaos: 1 }))
		expect(planStep({ ...request, position: 7, fill: true })?.roll).toBe(4)
	})
	it("renders an audible break whose chops snap near the eighth note grid", () => {
		const data = renderAmenBreak(8000)
		const seconds = data.length / 8000
		expect(seconds).toBeCloseTo(960 / AMEN_SOURCE_BPM, 2)
		expect(guessBars(seconds)).toBe(4)
		expect(Math.max(...data.subarray(0, 800))).toBeGreaterThan(0.3)
		const points = chopPoints(data, 8000, { start: 0, end: seconds }, 4, true)
		expect(points).toHaveLength(33)
		points.forEach((point, index) => {
			expect(Math.abs(point - (index * seconds) / 32)).toBeLessThanOrEqual(0.036)
		})
	})
	it("renders all stab types cleanly without NaN or silence", () => {
		for (const stab of Object.keys(AMEN_STABS) as AmenStab[]) {
			const data = renderStab(stab, 8000)
			expect(data.length, stab).toBeGreaterThan(4000)
			let peak = 0
			for (const sample of data) {
				expect(Number.isFinite(sample), stab).toBe(true)
				peak = Math.max(peak, Math.abs(sample))
			}
			expect(peak, stab).toBeGreaterThan(0.2)
		}
	})
	it("randomises and rotates custom patterns deterministically", () => {
		const a = randomisePattern(32, 42)
		const b = randomisePattern(32, 42)
		expect(a).toHaveLength(32)
		expect(a).toEqual(b)
		expect(a.every((step) => step.slice >= -1 && step.slice < 32)).toBe(true)
		const rotated = rotatePattern(originalSteps(), 1)
		expect(rotated[0].slice).toBe(31)
		expect(rotated[1].slice).toBe(0)
	})
})

describe("loop trimming", () => {
	it("keeps a cleanly cut loop whole and trims dead air", () => {
		const data = new Float32Array(2000)
		data.fill(0.5, 0, 1850)
		expect(audibleRegion(data, 1000)).toEqual({ start: 0, end: 2 })
		data.fill(0)
		data.fill(0.5, 200, 1200)
		const region = audibleRegion(data, 1000)
		expect(region.start).toBeCloseTo(0.2)
		expect(region.end).toBeCloseTo(1.21, 2)
	})
})

describe("Amenator output", () => {
	it("is selectable", () => {
		expect(OUTPUT_FACTORIES.some((factory) => factory.id === "amenator")).toBe(true)
	})
	it("fits a chop into each eighth note at the transport tempo", async () => {
		const { output, plays, tick } = await fixture({ chaos: 0, snap: false })
		tick(0)
		tick(1)
		tick(2)
		expect(plays()).toHaveLength(2)
		const [first, second] = plays()
		expect(first.duration).toBeCloseTo(30 / 170)
		expect(first.speed).toBeCloseTo(170 / output.sourceBpm, 3)
		expect(first.rate).toBe(1)
		expect(first.grain).toBeGreaterThan(0)
		expect(second.start).toBeCloseTo(output.slicePoints[1])
	})
	it("quantises live chops to the transport and plays immediately when stopped", async () => {
		const { output, plays, audioContext } = await fixture({ quantise: "8", playBreak: false })
		output.onClockTick({ step: 4, bpm: 120, triggerAt: 1, stepDuration: 0.125 })
		audioContext.currentTime = 1.07
		await output.auditionChop(3)
		expect(plays().at(-1)).toMatchObject({ manual: true, at: 1.25 })
		output.stopClock()
		await output.auditionChop(3)
		expect(plays().at(-1).at).toBe(1.07)
		expect(output.options.quantise).toBe("8")
	})
	it("repitches like an Amiga, and slices without stretching", async () => {
		const { output, plays, tick } = await fixture({ chaos: 0, stretch: "repitch" })
		tick(0)
		expect(plays()[0].rate).toBeCloseTo(170 / output.sourceBpm, 2)
		expect(plays()[0].grain).toBe(0)
		output.configure({ stretch: "slice" })
		tick(2)
		expect(plays()[1].rate).toBe(1)
	})
	it("stops with the transport and saves edited patterns", async () => {
		const { output, messages } = await fixture()
		output.sendCommand(musicalCommand({ type: PLAYBACK_STOP }))
		expect(messages.at(-1)).toEqual({ type: "stop" })
		output.setStep(3, { slice: 9, reverse: true })
		defineDevice(output, { factory: "output", type: "amenator" })
		const saved = deviceDefinition(output).options!
		expect(saved.pattern).toBe("custom")
		const restored = await fixture(JSON.parse(JSON.stringify(saved)))
		expect(restored.output.steps[3]).toEqual({ slice: 9, reverse: true, roll: 1 })
	})
	it("plays chops and stabs from notes in keyboard mode only", async () => {
		const { output, plays } = await fixture()
		const note = (number: number) =>
			output.sendCommand(musicalCommand({ type: NOTE_ON, number, velocity: 100, channel: 1 }))
		note(40)
		await Promise.resolve()
		expect(plays()).toHaveLength(0)
		output.configure({ noteMode: "keys" })
		note(40)
		note(84)
		await vi.waitFor(() => expect(plays()).toHaveLength(2))
		expect(plays()[0].start).toBeCloseTo(output.slicePoints[4])
		expect(plays()[1]).toMatchObject({ slot: "stab", rate: 1 })
	})
	it("drops presses that are still pending when playback stops", async () => {
		const { output, plays } = await fixture({ noteMode: "keys" })
		output.noteOn(36)
		output.stopClock()
		await new Promise((resolve) => setTimeout(resolve))
		expect(plays()).toHaveLength(0)
	})
	it("reaches every chop of an eight bar loop from the pattern and the keys", async () => {
		const request = { pattern: "original" as const, custom: originalSteps(), chaos: 0 }
		expect(
			planStep({ ...request, position: 50, sliceCount: 64, fill: false, seed: 1 })
		).toEqual({ slice: 50 })
		const { output, plays } = await fixture({ noteMode: "keys" })
		vi.spyOn(output, "sliceCount", "get").mockReturnValue(64)
		const audition = vi.spyOn(output, "auditionChop")
		output.noteOn(71)
		output.noteOn(97)
		output.noteOn(124)
		expect(audition.mock.calls.map(([slice]) => slice)).toEqual([35, 36, 63])
		await vi.waitFor(() => expect(plays().length).toBeGreaterThan(0))
	})
	it("builds an editor with pads and an editable step grid", async () => {
		const { output } = await fixture()
		const gui = await output.createGui()
		document.body.append(gui)
		const labelled = (prefix: string) =>
			[...gui.querySelectorAll("button")].filter((button) =>
				button.getAttribute("aria-label")?.startsWith(prefix)
			)
		expect(labelled("Chop ")).toHaveLength(16)
		expect(labelled("Step ")).toHaveLength(32)
		labelled("Step ")[5].click()
		expect(output.options.pattern).toBe("custom")
		expect(output.steps[5].slice).toBe(0)
		const led = gui.querySelector<HTMLButtonElement>(".amenator-led-btn")!
		expect(output.options.ledFilter).toBe(false)
		led.click()
		expect(output.options.ledFilter).toBe(true)
	})
	it("supports pattern randomisation, rotation, reset, and tone settings", async () => {
		const { output, plays, tick } = await fixture({
			chaos: 0,
			decay: 0.4,
			drive: 0.5,
			filter: -0.4
		})
		expect(output.options.decay).toBe(0.4)
		expect(output.options.drive).toBe(0.5)
		expect(output.options.filter).toBe(-0.4)
		tick(0)
		expect(plays()[0].decay).toBe(0.4)
		output.randomisePattern()
		expect(output.options.pattern).toBe("custom")
		const before = output.steps[0].slice
		output.rotatePattern(1)
		expect(output.steps[1].slice).toBe(before)
		output.resetPattern()
		expect(output.steps[5].slice).toBe(5)
	})
})

describe("Amenator worklet", () => {
	function worklet(rate = 8000) {
		let Processor: any
		const globals = {
			sampleRate: rate,
			currentTime: 0,
			AudioWorkletProcessor: class {
				port = { onmessage: (_event: any) => {}, postMessage: () => {} }
			},
			registerProcessor: (_name: string, value: any) => {
				Processor = value
			}
		}
		runInNewContext(
			readFileSync("../../packages/audiobus/io/outputs/amenator/amenator.worklet.js", "utf8"),
			globals
		)
		const processor = new Processor()
		const send = (data: any) => processor.port.onmessage({ data })
		const channel = Float32Array.from({ length: rate }, (_, i) =>
			Math.sin((2 * Math.PI * 200 * i) / rate)
		)
		send({ type: "sample", slot: "break", channels: [channel], sampleRate: rate })
		let frames = 0
		const render = (count: number) => {
			const result = [new Float32Array(count), new Float32Array(count)]
			for (let offset = 0; offset < count; offset += 128) {
				const block = result.map((data) => data.subarray(offset, offset + 128))
				globals.currentTime = frames / rate
				processor.process([], [block])
				frames += block[0].length
			}
			return result
		}
		return { send, render, processor }
	}
	const crossings = (data: Float32Array) =>
		data.reduce((count, value, i) => count + (i && data[i - 1] < 0 && value >= 0 ? 1 : 0), 0)
	const play = {
		type: "play",
		group: "break",
		slot: "break",
		at: 0,
		start: 0,
		length: 1,
		duration: 0.5,
		rate: 1,
		speed: 2,
		grain: 0.05,
		pan: 0
	}

	it("prefers the live chop over a sequenced chop at the same boundary", () => {
		const { send, processor } = worklet()
		send({ ...play, at: 1 })
		send({ ...play, at: 1, manual: true, start: 0.25 })
		send({ ...play, at: 1 })
		expect(processor.events).toHaveLength(1)
		expect(processor.events[0]).toMatchObject({ manual: true, start: 0.25 })
	})
	it("keeps pitch when stretching and raises it when repitching", () => {
		const stretched = worklet()
		stretched.send({ type: "sound", sound: { machine: "clean" } })
		stretched.send(play)
		expect(crossings(stretched.render(4000)[0])).toBeGreaterThan(90)
		expect(crossings(stretched.render(4000)[0])).toBe(0)
		const repitched = worklet()
		repitched.send({ type: "sound", sound: { machine: "clean" } })
		repitched.send({ ...play, grain: 0, rate: 2 })
		expect(crossings(repitched.render(4000)[0])).toBeGreaterThan(180)
	})
	it("fades a stopped scratch from where it is, without jumping", () => {
		const { send, render } = worklet()
		send({ type: "sound", sound: { machine: "clean" } })
		send({ ...play, type: "scratch", shape: "baby" })
		const before = render(1024)[0].at(-1)!
		send({ type: "stop" })
		expect(Math.abs(render(128)[0][0] - before)).toBeLessThan(0.2)
	})
	it("quantises to the Paula, scratches, and falls silent on stop", () => {
		const { send, render } = worklet()
		send({ type: "sound", sound: { machine: "a1200", bits: 8, rate: 2000 } })
		send({ ...play, type: "scratch", shape: "baby" })
		const output = render(2000)[0]
		expect(output.some((value) => value !== 0)).toBe(true)
		expect(
			output.every((value) => Math.abs(value * 127 - Math.round(value * 127)) < 1e-4)
		).toBe(true)
		expect(output[101]).toBe(output[102])
		send({ type: "stop" })
		expect(render(1024)[0].at(-1)).toBe(0)
	})
	it("shapes audio with the DJ filter, drive, and chop tightness", () => {
		const { send, render } = worklet()
		send({ type: "sound", sound: { machine: "clean", filter: -0.85, drive: 0.4 } })
		send({ ...play, grain: 0, rate: 1, decay: 0.3 })
		const output = render(4000)[0]
		const head = Math.max(...output.subarray(0, 800).map(Math.abs))
		const tail = Math.max(...output.subarray(3200, 3900).map(Math.abs))
		expect(head).toBeGreaterThan(0.05)
		expect(tail).toBeLessThan(head * 0.5)
	})
	it("keeps the Netronome AudioWorklet clock locked to exact BPM across 128-sample quanta", () => {
		const rate = 48000
		let Processor: any
		const ticks: number[] = []
		const globals = {
			PulseGrid,
			sampleRate: rate,
			currentTime: 0,
			currentFrame: 0,
			AudioWorkletProcessor: class {
				port = {
					onmessage: (_event: any) => {},
					postMessage: (data: any) => {
						if (data.event === "tick") {
							ticks.push(
								...data.ticks.map((tick: any) => tick.scheduledContextTimeSeconds)
							)
						}
					}
				}
			},
			registerProcessor: (_name: string, value: any) => {
				Processor = value
			}
		}
		// Netronome loads these as one module, with PulseGrid ahead of them.
		runInNewContext(
			["timing-base", "timing.audioworklet-processor"]
				.map((file) =>
					readFileSync(`../../packages/netronome/src/worklets/${file}.js`, "utf8")
				)
				.join(";"),
			globals
		)
		const processor = new Processor()
		const bpm = 128
		const intervalMs = (60 / bpm / 24) * 1000
		processor.port.onmessage({
			data: { command: "start", interval: intervalMs, accurateTiming: true }
		})
		// Run 4 seconds of 128-sample render quanta at 48 kHz
		const quanta = Math.ceil((4 * rate) / 128)
		for (let q = 1; q <= quanta; q++) {
			globals.currentFrame = q * 128
			globals.currentTime = globals.currentFrame / rate
			processor.process([], [])
		}
		// 4 seconds at 128 BPM * 24 PPQN = 204.8 ticks (+ initial tick at t=0 -> 205 ticks)
		const expectedCount = Math.floor(4 / (60 / bpm / 24)) + 1
		expect(ticks.length).toBe(expectedCount)
		const measuredBpm = ((ticks.length - 1) / 24 / (ticks.at(-1)! - ticks[0])) * 60
		expect(measuredBpm).toBeCloseTo(bpm, 3)
	})
})