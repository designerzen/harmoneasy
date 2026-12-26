// @vitest-environment happy-dom
import { percussionFixture, rms } from "./percussion-fixture"
import { afterEach, expect, it, vi } from "vitest"
import register from "../../../packages/audiobus-output-pajupilli/instruments/bell-tree/processor.js"
import OutputBellTree from "../../../packages/audiobus/io/outputs/output-bell-tree"
import { midiToCommand } from "../../../packages/audiobus/midi/midi-command-conversion"

const midi = (data: number[]) => midiToCommand(data, 0, "test")!
afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

const fixture = (rate = 48000, offline = false) =>
	percussionFixture("bell-tree", register, OutputBellTree, rate, offline)
const crossings = (samples: Float32Array) =>
	samples.reduce((n, x, i) => n + Number(x > 0 && samples[i - 1] <= 0), 0)

it.each([44100, 48000, 96000])(
	"rings in stereo at %i Hz, respects sample offsets and stops immediately",
	async (rate) => {
		const { output, render } = fixture(rate)
		await output.sendCommand({ ...midi([0x90, 60, 127]), audioTime: 173 / rate })
		await output.sendCommand(midi([0x80, 60, 0]))
		const { left, right } = render(rate)
		expect(left.findIndex((x) => x !== 0)).toBe(173)
		expect(rms(left)).toBeGreaterThan(0.02)
		expect(left.some((v, i) => v !== right[i])).toBe(true)
		expect(left.every((x) => Number.isFinite(x) && Math.abs(x) < 0.8)).toBe(true)
		expect(rms(left.subarray(-1000))).toBeLessThan(rms(left.subarray(rate / 4, rate / 2)))
		await output.sendCommand(midi([0xb0, 123, 0]))
		expect(rms(render(1024).left)).toBe(0)
		output.destroy()
	}
)

it("alternates sweep direction and maps single strokes from the low cup to the high cup", async () => {
	const { output, render } = fixture()
	output.configure({ stroke: "Alternate", decay: 0.1 })
	await output.noteOn(60)
	const down = render(48000).left
	await output.noteOn(60)
	const up = render(48000).left
	expect(crossings(down.subarray(0, 700))).toBeGreaterThan(1.5 * crossings(up.subarray(0, 700)))
	output.configure({ stroke: "Single" })
	await output.noteOn(60)
	const low = render(48000).left
	await output.noteOn(75)
	const high = render(48000).left
	expect(crossings(high.subarray(0, 1000))).toBeGreaterThan(
		1.5 * crossings(low.subarray(0, 1000))
	)
	output.configure({ tuning: -12 })
	await output.noteOn(75)
	expect(crossings(render(1000).left)).toBeLessThan(crossings(high.subarray(0, 1000)))
	output.destroy()
})

it("cancels hits during loading and disconnected playback, and bounds repeated strokes", async () => {
	const { output, render } = fixture()
	const pending = output.noteOn(64)
	output.allNotesOff()
	await pending
	expect(rms(render(128).left)).toBe(0)
	await output.noteOn(61, 35)
	const quiet = rms(render(12000).left)
	output.allNotesOff()
	for (let i = 0; i < 30; i++) {
		await output.sendCommand({ ...midi([0x90, 60, 127]), audioTime: 0.26 + i * 0.025 })
	}
	const loud = render(48000).left
	expect(quiet).toBeGreaterThan(0)
	expect(rms(loud)).toBeGreaterThan(quiet * 4)
	expect(loud.every((x) => Math.abs(x) < 1)).toBe(true)
	await output.disconnect()
	await output.noteOn(60)
	expect(rms(render(512).left)).toBe(0)
	output.destroy()
})

it("waits for queued offline strikes before rendering", async () => {
	const { output, confirmations, render } = fixture(48000, true)
	await output.connect()
	const done = vi.fn()
	const playing = output.noteOn(64).then(done)
	await Promise.resolve()
	expect(done).not.toHaveBeenCalled()
	expect(confirmations).toHaveLength(1)
	confirmations[0]()
	await playing
	expect(rms(render(512).left)).toBeGreaterThan(0)
	output.destroy()
})

it("validates saved settings and uses the shared accessible instrument controls", async () => {
	const { output } = fixture()
	output.configure({ duration: 10, volume: 3, stroke: "invalid", decay: NaN })
	expect(output.options).toMatchObject({ duration: 80, volume: 1, stroke: "Down", decay: 1 })
	const gui = await output.createGui()
	expect(gui.querySelectorAll("ag-slider")).toHaveLength(4)
	expect(gui.querySelector("ag-select")).toBeTruthy()
	output.configure({ stroke: "Single" })
	expect(gui.textContent).toContain("C4")
	output.destroy()
})