// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getInstrumentFactories } from "audiobus/instruments/instrument-factory-ui"
import { appendDevicePreview } from "../source/components/graph/device-preview"

const { createEngine } = vi.hoisted(() => ({ createEngine: vi.fn() }))
vi.mock("audiobus-output-opendaw-vaporisateur/engine", () => ({
	createVaporisateurEngine: createEngine
}))
import Vaporisateur, { VAPORISATEUR_TRIM } from "audiobus-output-opendaw-vaporisateur/instrument"
import { InstrumentFactory } from "../../../packages/audiobus/instruments/instrument-factory"

function setup() {
	const output = {
		connect: vi.fn(),
		disconnect: vi.fn(),
		gain: { value: 1, cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() }
	}
	const context = { currentTime: 2, createGain: () => output } as unknown as AudioContext
	const engine = {
		output: { connect: vi.fn() },
		noteOn: vi.fn(),
		noteOff: vi.fn(),
		panic: vi.fn(),
		dispose: vi.fn()
	}
	createEngine.mockResolvedValue(engine)
	return { synth: new Vaporisateur(context), engine, output, context }
}

afterEach(() => {
	vi.clearAllMocks()
	vi.useRealTimers()
})

describe("Vaporisateur", () => {
	it("shows a distinct local preview for each openDAW instrument in both pickers", () => {
		const factories = getInstrumentFactories().filter(({ id }) => id.startsWith("opendaw-"))
		const images = new Set<string>()
		for (const { id, preview } of factories) {
			expect(preview, id).toBeTruthy()
			const bytes = readFileSync(new URL("../public" + preview, import.meta.url))
			expect(bytes.toString("ascii", 8, 12), id).toBe("WEBP")
			images.add(preview!)
			for (const kind of ["output", "instrument"] as const) {
				const card = document.createElement("div")
				const icon = document.createElement("span")
				card.append(icon)
				appendDevicePreview(kind, id, icon)
				expect(card.querySelector("img")?.src, id).toContain(preview)
				expect(icon.hidden).toBe(true)
			}
		}
		expect(images.size).toBe(factories.length)
	})

	it("initializes the entire openDAW catalogue through the factory before returning", async () => {
		const { context, engine } = setup()
		const catalogue = InstrumentFactory.getAvailableInstruments().filter((item) =>
			item.id.startsWith("opendaw-")
		)
		expect(catalogue.map((item) => item.id)).toEqual(
			[
				"vaporisateur",
				"neon",
				"tubular",
				"cubed",
				"surgeon",
				"korpus",
				"guitar",
				"apparat",
				"nano",
				"sampler",
				"soundfont",
				"composite",
				"playfield",
				...[
					"kick",
					"snare",
					"clap",
					"rim",
					"tom",
					"hat",
					"cymbal",
					"bell",
					"shaker",
					"perc"
				].map((voice) => "opendrum-" + voice)
			].map((name) => "opendaw-" + name)
		)
		const keys = new Set<string>()
		for (const { id, name } of catalogue) {
			const synth = await InstrumentFactory.createInstrument(id, context)
			keys.add(createEngine.mock.lastCall![2])
			expect(synth.name.toLowerCase()).toBe(name.toLowerCase())
			expect(synth.isConnected).toBe(true)
			expect(engine.output.connect).toHaveBeenCalledWith(synth.output)
			await synth.disconnect!()
		}
		expect(keys.size).toBe(catalogue.length)
		expect(engine.dispose).toHaveBeenCalledTimes(catalogue.length)
	})

	it("loads a session sample through the registered sampler panel", async () => {
		const { context } = setup()
		const sample = { length: 42 }
		context.decodeAudioData = vi.fn().mockResolvedValue(sample)
		const device = await InstrumentFactory.createInstrument("opendaw-sampler", context)
		const panel = await device.createGui!()
		const picker = panel.querySelector('ag-file ui-file-input[accept="audio/*"]')!
		const file = { name: "bell.wav", arrayBuffer: async () => new ArrayBuffer(8) }
		picker.dispatchEvent(new CustomEvent("valuechange", { detail: { value: [file] } }))
		await vi.waitFor(() => expect(panel.textContent).toContain("bell.wav (this session only)"))
		expect(createEngine.mock.lastCall![1].sample).toBe(sample)
		await device.disconnect!()
	})

	it("keeps the previous sample on error and discards a replacement after disconnect", async () => {
		const { context, engine } = setup()
		const sampler = new Vaporisateur(context, {}, "Nano")
		await sampler.connect()
		const file = { name: "sample.wav", arrayBuffer: async () => new ArrayBuffer(8) } as File
		context.decodeAudioData = vi
			.fn()
			.mockRejectedValueOnce(new Error("Invalid sample"))
			.mockResolvedValue({})
		await expect(sampler.loadFile(file)).rejects.toThrow("Invalid sample")
		sampler.noteOn(60)
		expect(engine.noteOn).toHaveBeenCalledWith(60, 1)
		expect(engine.dispose).not.toHaveBeenCalled()
		const replacement = { ...engine, output: { connect: vi.fn() }, dispose: vi.fn() }
		createEngine.mockImplementationOnce(async () => {
			await sampler.disconnect()
			return replacement
		})
		await sampler.loadFile(file)
		expect(replacement.dispose).toHaveBeenCalledOnce()
		expect(replacement.output.connect).not.toHaveBeenCalled()
		expect(sampler.isConnected).toBe(false)
	})

	it("shares concurrent initialization and preserves held notes when another note is released", async () => {
		const { synth, engine } = setup()
		await Promise.all([synth.connect(), synth.connect()])
		expect(createEngine).toHaveBeenCalledTimes(1)
		synth.noteOn(60, 100)
		synth.noteOn(64, 64)
		synth.noteOff(60)
		expect([...synth.activeNotes]).toEqual([64])
		expect(engine.noteOn.mock.calls).toEqual([
			[60, 100 / 127],
			[64, 64 / 127]
		])
		expect(engine.noteOff).toHaveBeenCalledWith(60)
		synth.allNotesOff()
		expect(engine.noteOff).toHaveBeenCalledWith(64)
		expect(engine.panic).toHaveBeenCalledOnce()
		expect(synth.isNoteDown).toBe(false)
	})

	it("treats zero velocity as note-off and ignores invalid pitches", async () => {
		const { synth, engine } = setup()
		await synth.connect()
		synth.noteOn(60, 0.5)
		synth.noteOn(60, 0)
		synth.noteOn(-1)
		synth.noteOn(128)
		synth.noteOn(60.5)
		expect(engine.noteOn).toHaveBeenCalledTimes(1)
		expect(engine.noteOff).toHaveBeenCalledWith(60)
		expect(synth.isNoteDown).toBe(false)
	})

	it("cancels delayed notes on note-off and disconnect", async () => {
		vi.useFakeTimers()
		const { synth, engine } = setup()
		await synth.connect()
		synth.noteOn(60, 1, null, 1)
		synth.noteOff(60)
		synth.noteOn(64, 1, null, 1)
		await synth.disconnect()
		vi.advanceTimersByTime(2000)
		expect(engine.noteOn).not.toHaveBeenCalled()
		expect(engine.dispose).toHaveBeenCalledOnce()
		expect(synth.isConnected).toBe(false)
	})

	it("disposes an initialization cancelled before completion", async () => {
		const { synth, engine } = setup()
		let resolve!: (engine: unknown) => void
		createEngine.mockReturnValueOnce(
			new Promise((done) => {
				resolve = done
			})
		)
		const loading = synth.connect()
		const closing = synth.disconnect()
		resolve(engine)
		await Promise.all([loading, closing])
		expect(engine.dispose).toHaveBeenCalledOnce()
		expect(engine.output.connect).not.toHaveBeenCalled()
		expect(synth.isConnected).toBe(false)
		await synth.connect()
		expect(synth.isConnected).toBe(true)
	})

	it("allows retry after an engine failure and applies volume to the real output", async () => {
		const { synth, output } = setup()
		createEngine.mockRejectedValueOnce(new Error("worklet unavailable"))
		await expect(synth.connect()).rejects.toThrow("worklet unavailable")
		await synth.connect()
		synth.volume = 0.4
		expect(output.gain.setTargetAtTime).toHaveBeenCalledWith(0.4 * VAPORISATEUR_TRIM, 2, 0.02)
		await synth.dispose()
		expect(output.disconnect).toHaveBeenCalledOnce()
	})
})