// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import {
	closeDialog,
	createDialogGadget,
	loadDialogGadget,
	openDialog
} from "control-surface/dialog"
import { createPlayerStart, screenPlayerPreset } from "../source/services/player-start"
import { EVENT_GAMEPAD_CONNECTED, EVENT_DEVICE_LIST_CHANGED } from "audiobus/events/event-constants"
import { sharedWebMidi } from "audiobus/midi/shared-webmidi"
import type { PresetPage } from "../source/services/preset-page"
import { requestAppFullscreen } from "../source/services/app-fullscreen"

vi.mock("audiobus/midi/shared-webmidi", () => ({
	sharedWebMidi: Object.assign(new EventTarget(), { inputs: [], acquire: vi.fn() })
}))
vi.mock("../source/services/app-fullscreen", () => ({ requestAppFullscreen: vi.fn() }))

beforeAll(loadDialogGadget)
afterEach(() => {
	const host = document.querySelector<HTMLElement>("ag-dialog")
	if (host) {
		closeDialog(host)
	}
	document.body.replaceChildren()
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
	delete document.documentElement.dataset.player
})
const preset = (requires?: string[]) =>
	({
		name: "My music",
		description: "Play a tune",
		catalogue: requires ? { audience: { requires, blurb: "Tap along" } } : undefined
	}) as PresetPage
function setup(reload?: () => void) {
	const { host, content: dialog } = createDialogGadget({
		title: "Harmoneasy",
		mode: "bare",
		id: "start-dialog",
		dismissible: false,
		closeOnOutsidePress: false
	})
	document.body.append(host)
	const start = vi.fn()
	const player = createPlayerStart(host, start, reload)
	openDialog(host)
	// The open panel can move out of its host, so the tests hold the panel itself.
	return {
		host,
		dialog,
		start,
		player,
		play: () => dialog.querySelector<HTMLButtonElement>(".player-play button")!
	}
}
it("does not initialize missing hardware when choosing screen play", () => {
	const source = {
		...preset(["camera"]),
		workspace: {
			devices: [
				{ id: "camera", direction: "input" },
				{ id: "synth", direction: "output" }
			],
			chains: [
				{
					inputs: ["camera"],
					outputs: ["synth"],
					options: { controlSurfaces: [{ id: "camera-controls" }] }
				}
			]
		}
	}
	const fallback = screenPlayerPreset(source)
	expect(fallback.workspace.devices.map((item: any) => item.id)).toEqual(["synth"])
	expect(fallback.workspace.chains[0]).toMatchObject({
		inputs: [],
		outputs: ["synth"],
		options: { controlSurfaces: [] }
	})
	expect(source.workspace.chains[0].inputs).toEqual(["camera"])
})
it("skips the device screen for presets without audience requirements", () => {
	const { dialog, player, play, start } = setup()
	player.setPreset(preset())
	expect(dialog.querySelector<HTMLElement>(".player-device")!.hidden).toBe(true)
	expect(play().disabled).toBe(false)
	play().click()
	expect(start).toHaveBeenCalledWith(play(), false)
})
it("offers screen play and updates when a controller arrives", () => {
	const gamepads: unknown[] = []
	vi.stubGlobal("navigator", { getGamepads: () => gamepads })
	const { dialog, player, start } = setup()
	player.setPreset(preset(["gamepad"]))
	expect(dialog.textContent).toContain("Plug in your game controller")
	expect(dialog.textContent).toContain("Tap along")
	const screen = [...dialog.querySelectorAll("button")].find(
		(button) => button.textContent === "Play on screen instead"
	)!
	expect(screen.closest<HTMLElement>("ag-button")!.hidden).toBe(false)
	screen.click()
	expect(start.mock.calls[0][1]).toBe(true)
	gamepads.push({ connected: true })
	window.dispatchEvent(new Event(EVENT_GAMEPAD_CONNECTED))
	expect(dialog.querySelector<HTMLElement>(".player-device")!.hidden).toBe(true)
	expect(screen.closest<HTMLElement>("ag-button")!.hidden).toBe(true)
})
it("updates when shared MIDI announces a device", () => {
	const { dialog, player } = setup()
	player.setPreset(preset(["midi"]))
	expect(dialog.querySelector<HTMLElement>(".player-device")!.hidden).toBe(false)
	;(sharedWebMidi.inputs as unknown[]).push({})
	sharedWebMidi.dispatchEvent(new Event(EVENT_DEVICE_LIST_CHANGED))
	expect(dialog.querySelector<HTMLElement>(".player-device")!.hidden).toBe(true)
	sharedWebMidi.inputs.length = 0
})
const button = (dialog: HTMLElement, label: string) =>
	[...dialog.querySelectorAll("button")].find((item) => item.textContent === label)!
const shown = (item: HTMLElement) => !item.closest<HTMLElement>("ag-button")!.hidden
it("creates the audio context before asking for fullscreen", () => {
	const { player, play, start } = setup()
	player.setPreset(preset())
	play().click()
	expect(start.mock.invocationCallOrder[0]).toBeLessThan(
		vi.mocked(requestAppFullscreen).mock.invocationCallOrder[0]
	)
})
it("offers a friendly retry when the preset cannot load", () => {
	const reload = vi.fn()
	const { dialog, player, play } = setup(reload)
	player.setError()
	expect(dialog.querySelector("[role=alert]")!.textContent).toContain("could not load")
	expect(shown(button(dialog, "Try again"))).toBe(true)
	expect(shown(play())).toBe(false)
	expect(document.activeElement).toBe(button(dialog, "Try again"))
	// A late or repeated preset never reopens the play button.
	player.setPreset(preset())
	expect(shown(play())).toBe(false)
	button(dialog, "Try again").click()
	expect(reload).toHaveBeenCalledOnce()
})
it("asks for a music keyboard from the tap, then re-runs the check", async () => {
	vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn() })
	const release = vi.fn()
	vi.mocked(sharedWebMidi.acquire).mockResolvedValue(release)
	const { host, dialog, player } = setup()
	player.setPreset(preset(["midi"]))
	const keyboard = button(dialog, "Use my music keyboard")
	expect(shown(keyboard)).toBe(true)
	keyboard.click()
	expect(sharedWebMidi.acquire).toHaveBeenCalledOnce()
	await vi.waitFor(() => expect(shown(keyboard)).toBe(false))
	;(sharedWebMidi.inputs as unknown[]).push({})
	sharedWebMidi.dispatchEvent(new Event(EVENT_DEVICE_LIST_CHANGED))
	expect(dialog.querySelector<HTMLElement>(".player-device")!.hidden).toBe(true)
	sharedWebMidi.inputs.length = 0
	closeDialog(host)
	expect(release).toHaveBeenCalledOnce()
})
it("explains a refused MIDI request and keeps the button, also for optional keyboards", async () => {
	vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn() })
	vi.mocked(sharedWebMidi.acquire).mockRejectedValue(new Error("denied"))
	const { dialog, player, play } = setup()
	player.setPreset({
		...preset(),
		catalogue: { audience: { worksWith: ["midi"] } }
	} as PresetPage)
	// Optional keyboards sit beside the play button, which needs no device.
	expect(shown(play())).toBe(true)
	const keyboard = button(dialog, "Use my music keyboard")
	expect(shown(keyboard)).toBe(true)
	keyboard.click()
	await vi.waitFor(() => expect(dialog.textContent).toContain("did not allow music keyboards"))
	expect(shown(keyboard)).toBe(true)
})