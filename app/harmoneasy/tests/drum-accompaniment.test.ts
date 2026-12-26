// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import OutputDrumAccompaniment from "../../../packages/audiobus/io/outputs/output-drum-accompaniment.ts"
import { DRUM_GENRES } from "../../../packages/audiobus/io/outputs/drum-accompaniment-settings.ts"
import { DRUM_GROOVES } from "../../../packages/audiobus/timing/drum-patterns.ts"
import { createOutputById } from "../../../packages/audiobus/io/output-factory.ts"
import { DRUM_ACCOMPANIMENT } from "../../../packages/audiobus/io/outputs/output-types.ts"
import { deviceDefinition } from "../../../packages/audiobus/io/device-definition.ts"
import type { PercussionHit } from "../../../packages/audiobus/timing/percussion-types.ts"
import { createMockContext } from "../../../packages/audiobus-output-percussion/tests/mock-context.ts"

const choose = (element: Element, value: string) =>
	element.dispatchEvent(new CustomEvent("valuechange", { detail: { value } }))

const devices: OutputDrumAccompaniment[] = []
function setup() {
	vi.useFakeTimers()
	const clock = { currentTime: 10, state: "running" }
	const percussion = {
		trigger: vi.fn<(hit: Readonly<PercussionHit>) => void>(),
		allNotesOff: vi.fn()
	}
	const device = new OutputDrumAccompaniment({
		audioContext: clock as unknown as AudioContext,
		percussionOutput: percussion
	})
	devices.push(device)
	const tick = (step: number, bpm = 120) => {
		const stepDuration = 60 / bpm / 4
		const triggerAt = 10 + step * stepDuration
		clock.currentTime = triggerAt
		device.onClockTick({ step, bpm, triggerAt, stepDuration })
	}
	return { device, clock, percussion, tick }
}
afterEach(() => {
	for (const device of devices.splice(0)) {
		device.destroy()
	}
	vi.useRealTimers()
	vi.unstubAllGlobals()
	document.body.replaceChildren()
})

describe("Global-clock drum accompaniment", () => {
	it("plays a constant break without held notes, timers, or note-triggered restarts", () => {
		const { device, percussion, tick } = setup()
		device.noteOn(60, 100)
		device.noteOff(60)
		expect(percussion.trigger).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		tick(0)
		expect(percussion.trigger.mock.calls.some(([hit]) => hit.part === "kick")).toBe(true)
		const first = percussion.trigger.mock.calls.length
		device.noteOn(64, 120)
		device.noteOff(64)
		expect(percussion.trigger).toHaveBeenCalledTimes(first)
		for (let step = 1; step < 16; step++) {
			tick(step)
		}
		const original = percussion.trigger.mock.calls.map(([hit]) => ({
			...hit,
			triggerAt: hit.triggerAt - 10
		}))
		percussion.trigger.mockClear()
		for (let step = 16; step < 32; step++) {
			tick(step)
		}
		const repeated = percussion.trigger.mock.calls.map(([hit]) => ({
			...hit,
			triggerAt: hit.triggerAt - 12
		}))
		expect(repeated).toEqual(original)
		expect(device.isPlaying).toBe(true)
	})
	it("uses absolute transport positions and tempo changes without duplicate or catch-up hits", () => {
		const { device, percussion, tick } = setup()
		tick(8)
		const expected = DRUM_GROOVES["funky-drummer"]
		const hits = percussion.trigger.mock.calls.map(([hit]) => hit)
		expect(hits.find((hit) => hit.part === "hat")?.velocity).toBeCloseTo(
			(expected.hat[8] / 255) * 0.8 * 0.55
		)
		const count = hits.length
		tick(8)
		expect(percussion.trigger).toHaveBeenCalledTimes(count)
		percussion.trigger.mockClear()
		tick(32, 90)
		expect(
			percussion.trigger.mock.calls.every(
				([hit]) => hit.triggerAt === 10 + 32 * (60 / 90 / 4)
			)
		).toBe(true)
		device.stopClock()
		expect(device.isPlaying).toBe(false)
		tick(0)
		expect(device.isPlaying).toBe(true)
	})
	it("only adds bounded phrase-ending ghost notes after sustained activity", () => {
		const quiet = setup(),
			busy = setup()
		quiet.device.configure({ activityResponse: 1, fillChance: 1, rapidPercussion: true })
		busy.device.configure({ activityResponse: 1, fillChance: 1, rapidPercussion: true })
		for (let step = 0; step < 16; step++) {
			for (let note = 0; note < 4; note++) {
				busy.device.noteOn(60 + note)
				busy.device.noteOff(60 + note)
			}
			quiet.tick(step)
			busy.tick(step)
		}
		const base = quiet.percussion.trigger.mock.calls.map(([hit]) => hit)
		const expressive = busy.percussion.trigger.mock.calls.map(([hit]) => hit)
		for (const hit of base) {
			expect(expressive).toContainEqual(hit)
		}
		const additions = expressive.filter(
			(hit) => !base.some((original) => JSON.stringify(original) === JSON.stringify(hit))
		)
		expect(additions.length).toBeGreaterThan(0)
		expect(additions.length).toBeLessThanOrEqual(8)
		expect(additions.every((hit) => hit.triggerAt >= 11.5 && hit.velocity <= 0.2)).toBe(true)
	})
	it("keeps configured tuning independent of the keys being played", () => {
		const { device, percussion, tick } = setup()
		device.configure({ tuningNote: 57 })
		device.noteOn(24)
		tick(0)
		device.noteOn(104)
		tick(1)
		expect(percussion.trigger.mock.calls.every(([hit]) => hit.tuningNote === 57)).toBe(true)
		device.configure({ tuningNote: 200 })
		expect(device.options.tuningNote).toBe(127)
		device.configure({ tuningNote: Number.NaN })
		expect(device.options.tuningNote).toBe(127)
	})
	it("stops on disconnect, prevents duplicate clocks, and destroys cleanly", async () => {
		const { device, percussion, tick } = setup()
		tick(0)
		await device.disconnect()
		const count = percussion.trigger.mock.calls.length
		tick(1)
		expect(percussion.trigger).toHaveBeenCalledTimes(count)
		expect(percussion.allNotesOff).toHaveBeenCalled()
		await device.connect()
		tick(2)
		expect(percussion.trigger.mock.calls.length).toBeGreaterThan(count)
		device.destroy()
		tick(3)
		expect(device.isPlaying).toBe(false)
		expect(vi.getTimerCount()).toBe(0)
	})
	it("exposes genre and tuning controls without a private tempo or preview", async () => {
		const { device } = setup()
		const gui = await device.createGui()
		document.body.append(gui)
		expect(gui.querySelector('[name="bpm"]')).toBeNull()
		expect(gui.textContent).not.toContain("Preview")
		expect(gui.textContent).toContain("global transport")
		choose(gui.querySelector('ag-select ui-select[name="genre"]')!, "latin")
		const groove = gui.querySelector('ui-select[name="groove"]')!
		expect(groove.querySelector('[value="samba"]')).toBeTruthy()
		choose(groove, "samba")
		const tuning = gui.querySelector('ui-select[name="tuningNote"]')!
		expect(tuning.querySelectorAll("ui-select-item")).toHaveLength(128)
		choose(tuning, "69")
		expect(device.options).toMatchObject({ genre: "latin", groove: "samba", tuningNote: 69 })
		const request = vi.spyOn(device, "requestFill")
		const fillButton = Array.from(gui.querySelectorAll("button")).find(
			(button) => button.textContent === "Request fill"
		)!
		fillButton.click()
		expect(request).toHaveBeenCalledOnce()
		await device.destroyGui()
		expect(document.body.contains(gui)).toBe(false)
	})
	it("preserves compressor controls and saved genre, tuning, and activity response", async () => {
		const { device, clock, percussion } = setup()
		const gui = await device.createGui()
		const threshold = gui.querySelector<HTMLElement & { value: number }>(
			'ag-slider[name="compressorThreshold"]'
		)!
		threshold.value = -27
		threshold.dispatchEvent(new Event("input"))
		expect(threshold.getAttribute("units")).toBe("dB")
		const enabled = gui.querySelector('ag-switch ui-switch[name="compressorEnabled"]')!
		enabled.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: false } }))
		expect(threshold.hasAttribute("disabled")).toBe(true)
		vi.stubGlobal("AudioContext", class {})
		const restored = (await createOutputById(DRUM_ACCOMPANIMENT, {
			audioContext: clock,
			percussionOutput: percussion,
			...device.options,
			tuningNote: 48,
			activityResponse: 0.4
		})) as OutputDrumAccompaniment
		devices.push(restored)
		expect(deviceDefinition(restored)).toMatchObject({
			factory: "output",
			options: {
				tuningNote: 48,
				activityResponse: 0.4,
				compressorThreshold: -27,
				compressorEnabled: false
			}
		})
		expect(restored.options).not.toHaveProperty("bpm")
		expect(new Set(Object.values(DRUM_GENRES).flatMap((genre) => [...genre.grooves]))).toEqual(
			new Set(Object.keys(DRUM_GROOVES))
		)
	})
	it("applies PhotoSYNTH groove feel, pocket delays, swing, and world grooves", () => {
		const { device, percussion, tick } = setup()
		device.configure({ genre: "breaks", groove: "hip-hop", feel: 1, swing: 0.2 })
		tick(4, 120)
		const snareHit = percussion.trigger.mock.calls
			.map(([hit]) => hit)
			.find((hit) => hit.part === "snare")!
		expect(snareHit).toBeDefined()
		// Hip-hop snare sits 9 ms behind the beat.
		expect(snareHit.triggerAt).toBeCloseTo(10 + 4 * 0.125 + 0.009, 5)
		percussion.trigger.mockClear()
		device.configure({ genre: "percussion", groove: "rachenitsa-7-8" })
		tick(0, 120)
		expect(percussion.trigger.mock.calls.some(([hit]) => hit.part === "kick")).toBe(true)
	})
	it("tracks the pattern on the transport and cancels scheduled indicators on stop", async () => {
		const { device, tick } = setup()
		const gui = await device.createGui()
		tick(3)
		expect(gui.querySelector(".ds-steps [data-current]")).toBe(
			gui.querySelectorAll(".ds-step")[3]
		)
		device.onClockTick({ step: 4, triggerAt: 11, bpm: 120, stepDuration: 0.125 })
		device.stopClock()
		vi.advanceTimersByTime(2000)
		expect(gui.querySelector(".ds-step[data-current]")).toBeNull()
		device.configure({ genre: "percussion", groove: "rachenitsa-7-8" })
		expect(gui.querySelectorAll(".ds-step")).toHaveLength(
			DRUM_GROOVES["rachenitsa-7-8"].stepsPerBar!
		)
	})

	it("keeps snare voicings, bus settings and tuning across pattern edits, undo and restore", async () => {
		const { context } = createMockContext()
		const device = new OutputDrumAccompaniment({ audioContext: context })
		devices.push(device)
		const gui = await device.createGui()
		gui.querySelector<HTMLButtonElement>('.ds-pad[data-part="snare"]')!.click()
		choose(gui.querySelector(".ds-sound ui-select")!, "crunchy-cut")
		choose(gui.querySelector('ui-select[name="tuningNote"]')!, "47")
		choose(
			gui
				.querySelector('.ds-master ui-select-item[value="warm-tape"]')!
				.closest("ui-select")!,
			"warm-tape"
		)
		choose(
			gui
				.querySelector('.ds-master ui-select-item[value="ssl-punch"]')!
				.closest("ui-select")!,
			"ssl-punch"
		)
		choose(gui.querySelector('ui-select[name="genre"]')!, "latin")
		expect(device.options.genre).toBe("latin")
		Array.from(gui.querySelectorAll("button"))
			.find((button) => button.textContent === "Undo")!
			.click()
		expect(device.options).toMatchObject({
			genre: "funk",
			tuningNote: 47,
			voices: { snare: { bite: 0.78 } },
			masterTone: { busDrive: 0.45 },
			compressorThreshold: -16
		})
		const restored = new OutputDrumAccompaniment({ audioContext: context, ...device.options })
		devices.push(restored)
		expect(restored.options).toEqual(device.options)
	})
	it("applies bar-4 phrase colour substitution on breaks and configures kit character presets", () => {
		const { device, percussion, tick } = setup()
		device.configure({ genre: "funk", groove: "funky-drummer", kitPreset: "909", feel: 1 })
		expect(device.options.kitPreset).toBe("909")
		// Bar 3 (4th bar, steps 48..63) replaces weak snare strokes with breaks' rimshot colour.
		for (let step = 48; step < 64; step++) {
			tick(step, 120)
		}
		expect(percussion.trigger.mock.calls.some(([hit]) => hit.part === "rimshot")).toBe(true)
	})
})