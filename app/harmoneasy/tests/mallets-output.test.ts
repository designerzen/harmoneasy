// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { percussionFixture, rms } from "./percussion-fixture"
import register from "../../../packages/audiobus-output-pajupilli/instruments/mallets/processor.js"
import OutputMallets, { MALLET_MODELS } from "../../../packages/audiobus/io/outputs/output-mallets"
import { midiToCommand } from "../../../packages/audiobus/midi/midi-command-conversion"

const fixture = (rate = 48000) => percussionFixture("mallets", register, OutputMallets, rate)
const midi = (...bytes: number[]) => midiToCommand(bytes, 0, "test")!
afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

it.each([44100, 48000, 96000])(
	"plays all six instruments in stereo at %i Hz at the scheduled frame",
	async (rate) => {
		const { output, render } = fixture(rate)
		const attacks = new Set<string>()
		let frame = 0
		for (const { name, note } of MALLET_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100, (frame + 137) / rate)
			const { left, right } = render(6000)
			expect(
				left.findIndex((x) => x !== 0),
				name
			).toBe(137)
			expect(rms(left), name).toBeGreaterThan(0.009)
			expect(
				left.some((s, i) => s !== right[i]),
				name
			).toBe(true)
			expect(
				left.every((s) => Math.abs(s) < 1),
				name
			).toBe(true)
			attacks.add(left.slice(137, 165).join(","))
			frame += 6000
		}
		expect(attacks.size).toBe(6)
		output.destroy()
	}
)

it.each(["Celesta", "Tubular Bells"])(
	"keeps %s ringing under CC64 until the pedal lifts",
	async (model) => {
		const { output, render } = fixture()
		output.configure({ model })
		await output.sendCommand(midi(0xb0, 64, 127))
		await output.sendCommand(midi(0x90, 60, 95))
		render(4800)
		await output.sendCommand(midi(0x90, 60, 0))
		const sustained = rms(render(16000).left.slice(-4096))
		expect(sustained).toBeGreaterThan(0.001)
		await output.sendCommand(midi(0xb0, 64, 0))
		expect(rms(render(24000).left.slice(-4096))).toBeLessThan(sustained * 0.2)
		output.destroy()
	}
)

it("shares a physical bar between octaves and channels without damping another player", async () => {
	const { output, render } = fixture()
	output.configure({ model: "Celesta" })
	await output.sendCommand(midi(0x90, 36, 100))
	await output.sendCommand(midi(0x91, 48, 100))
	await output.sendCommand(midi(0x80, 36, 0))
	const held = rms(render(18000).left.slice(-4096))
	expect(held).toBeGreaterThan(0.005)
	await output.sendCommand(midi(0x81, 48, 0))
	expect(rms(render(18000).left.slice(-4096))).toBeLessThan(held * 0.1)
	output.destroy()
})

it("supports mono, stronger attacks and panic during overlapping and future notes", async () => {
	const { output, render } = fixture()
	output.configure({ width: 0 })
	await output.noteOn(60, 32)
	const quiet = render(4096)
	expect(quiet.left.every((x, i) => x === quiet.right[i])).toBe(true)
	output.allNotesOff()
	await output.noteOn(60, 127)
	expect(rms(render(4096).left)).toBeGreaterThan(2 * rms(quiet.left))
	for (let key = 36; key < 97; key++) {
		await output.noteOn(key, 127)
	}
	expect(render(4096).left.every((x) => Math.abs(x) <= 1)).toBe(true)
	await output.noteOn(72, 115, 0.4)
	await output.sendCommand(midi(0xb0, 120, 0))
	expect(rms(render(24000).left)).toBe(0)
	output.destroy()
})

it("updates the accessible panel and restores the selected model and settings", async () => {
	const { output } = fixture()
	const gui = await output.createGui()
	expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(6)
	expect(gui.querySelectorAll("ag-slider")).toHaveLength(3)
	output.configure({ model: "Music Box", volume: 2, width: -1, hardness: 75 })
	output.configure({ model: "unknown" })
	expect(output.options).toEqual({ model: "Music Box", volume: 1, width: 0, hardness: 75 })
	expect(gui.textContent).toContain("Play Music Box")
	expect(
		gui.querySelector<HTMLInputElement>('[data-midi-control="hardness"]')?.parentElement?.style
			.display
	).toBe("none")
	await output.destroyGui()
	expect((await output.createGui()).textContent).toContain("Play Music Box")
	output.destroy()
})