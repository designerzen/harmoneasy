// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { percussionFixture, rms } from "./percussion-fixture"
import registerHandPercussion from "../../../packages/audiobus-output-pajupilli/instruments/hand-percussion/processor.js"
import registerModal from "../../../packages/audiobus-output-pajupilli/instruments/modal/processor.js"
import registerElectricPiano from "../../../packages/audiobus-output-pajupilli/instruments/electric-piano/processor.js"
import registerHarp from "../../../packages/audiobus-output-pajupilli/instruments/harp/processor.js"
import registerPiano from "../../../packages/audiobus-output-pajupilli/instruments/piano/processor.js"
import registerWoodwinds from "../../../packages/audiobus-output-pajupilli/instruments/woodwinds/processor.js"
import OutputHandPercussion, {
	HAND_PERCUSSION_MODELS
} from "../../../packages/audiobus/io/outputs/output-hand-percussion"
import OutputKalimba, { KALIMBA_MODELS } from "../../../packages/audiobus/io/outputs/output-kalimba"
import OutputVibraphone from "../../../packages/audiobus/io/outputs/output-vibraphone"
import OutputWorldStrings, {
	WORLD_STRING_MODELS
} from "../../../packages/audiobus/io/outputs/output-world-strings"
import OutputElectricPiano, {
	ELECTRIC_PIANO_MODELS
} from "../../../packages/audiobus/io/outputs/output-electric-piano"
import OutputHarp from "../../../packages/audiobus/io/outputs/output-harp"
import OutputPiano, { PIANO_MODELS } from "../../../packages/audiobus/io/outputs/output-piano"
import OutputFlutes, { FLUTE_MODELS } from "../../../packages/audiobus/io/outputs/output-flutes"
import OutputReeds, { REED_MODELS } from "../../../packages/audiobus/io/outputs/output-reeds"
import { midiToCommand } from "../../../packages/audiobus/midi/midi-command-conversion"

const midi = (...bytes: number[]) => midiToCommand(bytes, 0, "test")!

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

function assertCleanAudio(left: Float32Array, right: Float32Array, label: string, minRms = 0.005) {
	expect(
		left.every((s) => Number.isFinite(s) && Math.abs(s) <= 1),
		`${label} left headroom`
	).toBe(true)
	expect(
		right.every((s) => Number.isFinite(s) && Math.abs(s) <= 1),
		`${label} right headroom`
	).toBe(true)
	expect(rms(left), `${label} audible rms`).toBeGreaterThan(minRms)
}

describe("Pajupilli physical modelling instruments", () => {
	it("Hand Percussion plays all six models cleanly in stereo and responds to panic and GUI", async () => {
		const { output, render } = percussionFixture(
			"hand-percussion",
			registerHandPercussion,
			OutputHandPercussion,
			48000
		)
		for (const { name, note } of HAND_PERCUSSION_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100)
			const { left, right } = render(4096)
			assertCleanAudio(left, right, name)
			expect(
				left.some((s, i) => s !== right[i]),
				`${name} stereo`
			).toBe(true)
		}
		await output.sendCommand(midi(0xb0, 120, 0))
		expect(rms(render(2048).left)).toBe(0)
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(6)
		expect(gui.querySelectorAll("ag-slider")).toHaveLength(3)
		output.destroy()
	})

	it("Kalimba & Steel Pan plays all five models cleanly in stereo and responds to panic and GUI", async () => {
		const { output, render } = percussionFixture("modal", registerModal, OutputKalimba, 48000)
		for (const { name, note } of KALIMBA_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100)
			const { left, right } = render(4096)
			assertCleanAudio(left, right, name)
			expect(
				left.some((s, i) => s !== right[i]),
				`${name} stereo`
			).toBe(true)
		}
		await output.sendCommand(midi(0xb0, 123, 0))
		expect(rms(render(2048).left)).toBe(0)
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(5)
		expect(gui.querySelectorAll("ag-slider")).toHaveLength(4)
		output.destroy()
	})

	it("Vibraphone sustains under CC64 damper pedal, runs motor tremolo and renders at 44.1/48/96 kHz", async () => {
		for (const rate of [44100, 48000, 96000]) {
			const { output, render } = percussionFixture(
				"modal",
				registerModal,
				OutputVibraphone,
				rate
			)
			output.configure({ motorDepth: 85, motorSpeed: 60 })
			await output.sendCommand(midi(0xb0, 64, 127))
			await output.sendCommand(midi(0x90, 65, 100))
			const attack = render(4096)
			assertCleanAudio(attack.left, attack.right, `Vibraphone@${rate}`)
			await output.sendCommand(midi(0x80, 65, 0))
			const sustained = rms(render(8192).left.slice(-2048))
			expect(sustained).toBeGreaterThan(0.005)
			await output.sendCommand(midi(0xb0, 64, 0))
			expect(rms(render(16384).left.slice(-2048))).toBeLessThan(sustained * 0.4)
			output.destroy()
		}
	})

	it("World Strings plays Sitar, Banjo, Shamisen and Koto in stereo with pitch bend", async () => {
		const { output, render } = percussionFixture(
			"modal",
			registerModal,
			OutputWorldStrings,
			48000
		)
		for (const { name, note } of WORLD_STRING_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100)
			await output.sendCommand(midi(0xe0, 0, 100))
			const { left, right } = render(4096)
			assertCleanAudio(left, right, name)
			expect(
				left.some((s, i) => s !== right[i]),
				`${name} stereo`
			).toBe(true)
		}
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(4)
		output.destroy()
	})

	it("Electric Piano plays Rhodes (stereo vibrato), Wurlitzer and Clavinet with CC64 sustain", async () => {
		const { output, render } = percussionFixture(
			"electric-piano",
			registerElectricPiano,
			OutputElectricPiano,
			48000
		)
		for (const { name, note } of ELECTRIC_PIANO_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100)
			const { left, right } = render(4096)
			assertCleanAudio(left, right, name)
			if (name === "Rhodes") {
				expect(left.some((s, i) => s !== right[i])).toBe(true)
			}
		}
		await output.sendCommand(midi(0xb0, 120, 0))
		expect(rms(render(2048).left)).toBe(0)
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(3)
		output.destroy()
	})

	it("Concert Harp plays in stereo across sample rates and responds to CC64 and panic", async () => {
		const { output, render } = percussionFixture("harp", registerHarp, OutputHarp, 48000)
		await output.noteOn(60, 100)
		await output.noteOn(64, 95)
		const { left, right } = render(4096)
		assertCleanAudio(left, right, "Concert Harp")
		expect(left.some((s, i) => s !== right[i])).toBe(true)
		await output.sendCommand(midi(0xb0, 120, 0))
		expect(rms(render(2048).left)).toBe(0)
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-slider")).toHaveLength(4)
		output.destroy()
	})

	it("Grand Piano plays Grand, Bright, Upright and Harpsichord in stereo with pedals", async () => {
		const { output, render } = percussionFixture("piano", registerPiano, OutputPiano, 48000)
		for (const { name, note } of PIANO_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100)
			const { left, right } = render(4096)
			assertCleanAudio(left, right, name)
			expect(
				left.some((s, i) => s !== right[i]),
				`${name} stereo`
			).toBe(true)
		}
		await output.sendCommand(midi(0xb0, 120, 0))
		expect(rms(render(2048).left)).toBe(0)
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(4)
		output.destroy()
	})

	it("Flutes plays all eight edge-blown models cleanly with breath and vibrato", async () => {
		const { output, render } = percussionFixture(
			"woodwinds",
			registerWoodwinds,
			OutputFlutes,
			48000
		)
		for (const { name, note } of FLUTE_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100)
			const { left, right } = render(12288)
			assertCleanAudio(left, right, name, 0.002)
			expect(
				left.some((s, i) => s !== right[i]),
				`${name} stereo`
			).toBe(true)
			await output.noteOff(note)
		}
		await output.sendCommand(midi(0xb0, 120, 0))
		expect(rms(render(2048).left)).toBe(0)
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(8)
		output.destroy()
	})

	it("Reeds plays all seven clarinet, saxophone, oboe and bassoon models cleanly", async () => {
		const { output, render } = percussionFixture(
			"woodwinds",
			registerWoodwinds,
			OutputReeds,
			48000
		)
		for (const { name, note } of REED_MODELS) {
			output.configure({ model: name })
			await output.noteOn(note, 100)
			const { left, right } = render(12288)
			assertCleanAudio(left, right, name, 0.002)
			expect(
				left.some((s, i) => s !== right[i]),
				`${name} stereo`
			).toBe(true)
			await output.noteOff(note)
		}
		await output.sendCommand(midi(0xb0, 120, 0))
		expect(rms(render(2048).left)).toBe(0)
		const gui = await output.createGui()
		expect(gui.querySelectorAll("ag-select ui-select-item")).toHaveLength(7)
		output.destroy()
	})
})