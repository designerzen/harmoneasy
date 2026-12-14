// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import UI from "../source/ui"
import { EVENT_INPUT } from "../../../packages/audiobus/events/event-constants"
import type { SliderGadget } from "../source/libs/gadget-controls"
import { defineGadgetStubs } from "./gadget-stubs"

// The note canvases need workers and a 2D context, which the sliders do not.
vi.mock("audiobus/ui/note-visualiser.js", () => ({ default: class {} }))
vi.mock("audiobus/ui/note-timeline-visualiser", () => ({ default: class {} }))

const slider = (id: string) => document.getElementById(id) as SliderGadget
const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve))
/** A person moves the slider: its value changes and it announces the move. */
const drag = (id: string, value: number) => {
	slider(id).setAttribute("value", String(value))
	slider(id).dispatchEvent(new Event(EVENT_INPUT, { bubbles: true }))
}

beforeEach(() => {
	defineGadgetStubs()
	document.body.innerHTML = readFileSync("index.html", "utf8").replace(
		/<script\b[^>]*>[\s\S]*?<\/script>/gi,
		""
	)
})
afterEach(() => document.body.replaceChildren())

it("shows tempo, swing and volume on the gadget sliders, swing as a percentage", () => {
	const ui = new UI([])
	ui.setTempo(133)
	ui.setSwing(0.37)
	ui.setVolume(42)
	expect(slider("tempo").value).toBe(133)
	expect(slider("swing").value).toBe(37)
	expect(slider("swing").getAttribute("units")).toBe("%")
	expect(slider("volume").value).toBe(42)
})

it("reports a person's moves, swing from 0 to 1, but not values the app writes", async () => {
	const ui = new UI([])
	const tempo = vi.fn(),
		swing = vi.fn(),
		volume = vi.fn()
	ui.whenTempoChangesRun(tempo)
	ui.whenSwingChangesRun(swing)
	ui.whenVolumeChangesRun(volume)
	ui.setTempo(133)
	ui.setSwing(0.5)
	ui.setVolume(80)
	await settle()
	expect([tempo, swing, volume].map((callback) => callback.mock.calls.length)).toEqual([0, 0, 0])
	drag("tempo", 140)
	drag("swing", 25)
	drag("volume", 10)
	expect(tempo).toHaveBeenCalledExactlyOnceWith(140)
	expect(swing).toHaveBeenCalledExactlyOnceWith(0.25)
	expect(volume).toHaveBeenCalledExactlyOnceWith(10)
	// A fractional tempo from a shared clock shows rounded and does not write the rounding back.
	ui.setTempo(120.4)
	await settle()
	expect(tempo).toHaveBeenCalledTimes(1)
	expect(slider("tempo").value).toBe(120)
})