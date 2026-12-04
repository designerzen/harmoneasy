// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import {
	createDeviceDetector,
	describeGamepadAction,
	describeMidiMessage,
	describeMidiPort,
	type DetectedDevice
} from "../source/services/device-detector"
import {
	MIDI_DEVICE_PROFILES,
	setMidiDeviceProfileSource,
	type MidiDeviceProfile
} from "audiobus/hardware/midi-devices/device-profiles"
import { createSetupWizard } from "../source/services/setup-wizard"

class FakeMidiInput extends EventTarget {
	state = "connected"
	constructor(
		public id: string,
		public name: string,
		public manufacturer = ""
	) {
		super()
	}
	send(...bytes: number[]) {
		const event = new Event("midimessage")
		Object.defineProperty(event, "data", { value: new Uint8Array(bytes) })
		this.dispatchEvent(event)
	}
}

function stubMidi(...inputs: FakeMidiInput[]) {
	const access = Object.assign(new EventTarget(), {
		inputs: new Map(inputs.map((input) => [input.id, input]))
	})
	Object.defineProperty(navigator, "requestMIDIAccess", {
		configurable: true,
		value: vi.fn(async () => access)
	})
	return access
}

function stubGamepads() {
	const pads: (Gamepad | null)[] = []
	Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => pads })
	const frames: (() => void)[] = []
	const pump = () => frames.splice(0).forEach((callback) => callback())
	const pad = (buttons: boolean[], axes: number[] = [0, 0]) =>
		({
			index: 0,
			id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
			buttons: buttons.map((pressed) => ({ pressed, touched: pressed, value: +pressed })),
			axes
		}) as unknown as Gamepad
	return {
		set: (buttons: boolean[], axes?: number[]) => {
			pads[0] = pad(buttons, axes)
			pump()
		},
		requestFrame: (callback: () => void) => frames.push(callback),
		cancelFrame: () => frames.splice(0)
	}
}

function stubMedia(devices: Partial<MediaDeviceInfo>[]) {
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: Object.assign(new EventTarget(), { enumerateDevices: async () => devices })
	})
}

setMidiDeviceProfileSource("http://profiles.test/", async () => new Response(null, { status: 404 }))
const apcMini = {
	id: "akai-apc-mini-mk2",
	name: "APC mini MK2",
	manufacturer: "Akai",
	description: "Clip launcher",
	ids: [],
	portNames: ["APC mini mk2"],
	icon: "http://profiles.test/akai/apc-mini-mk2/icon.svg",
	abilities: ["64 RGB clip buttons", "Nine faders"],
	hardwareControls: ["CLIP BUTTONS: Row 1 clip 1", "FADERS: Track 1", "FADERS: Master"],
	controls: [
		{ id: "fader-1", label: "Track 1 fader", cc: 48 },
		{ id: "clip-1", label: "Clip 1", message: { type: "note", number: 0 } }
	],
	gui: { type: "column", children: [] }
} as unknown as MidiDeviceProfile

const flush = () => new Promise((resolve) => setTimeout(resolve))
let stop: (() => void) | undefined
afterEach(() => {
	stop?.()
	stop = undefined
	Reflect.deleteProperty(MIDI_DEVICE_PROFILES, apcMini.id)
	for (const key of ["requestMIDIAccess", "getGamepads", "mediaDevices"]) {
		Reflect.deleteProperty(navigator, key)
	}
	document.body.replaceChildren()
})

it("lists connected devices and chooses a MIDI input after three played messages", async () => {
	const keys = new FakeMidiInput("a", "Launchkey 49")
	stubMidi(keys, new FakeMidiInput("b", "Loopback"))
	stubMedia([
		{ kind: "videoinput", deviceId: "cam", label: "" },
		{ kind: "audioinput", deviceId: "default", label: "Default" },
		{ kind: "audioinput", deviceId: "mic", label: "USB Mic" }
	])
	let devices: readonly DetectedDevice[] = []
	const active = vi.fn()
	const detector = createDeviceDetector({
		onChange: (list) => (devices = list),
		onActive: active
	})
	stop = detector.stop
	await flush()
	expect(devices.map((device) => device.name).sort()).toEqual(
		["Camera", "Launchkey 49", "Loopback", "USB Mic"].sort()
	)
	keys.send(0xf8) // clock
	keys.send(0xfe) // active sensing
	keys.send(0x90, 60, 100)
	keys.send(0x90, 60, 0) // note-off as zero velocity
	keys.send(0x80, 60, 0)
	keys.send(0x90, 62, 100)
	expect(active).not.toHaveBeenCalled()
	keys.send(0xb0, 1, 64)
	expect(active).toHaveBeenCalledOnce()
	expect(active.mock.calls[0][0]).toMatchObject({ id: "midi:a", input: "midi", activity: 3 })
	keys.send(0x90, 64, 100)
	expect(active).toHaveBeenCalledOnce()
})

it("chooses a gamepad from button presses and stick moves but not from resting axes", () => {
	const pad = stubGamepads()
	const active = vi.fn()
	let devices: readonly DetectedDevice[] = []
	const detector = createDeviceDetector({
		onChange: (list) => (devices = list),
		onActive: active,
		requestFrame: pad.requestFrame,
		cancelFrame: pad.cancelFrame
	})
	stop = detector.stop
	// A trigger resting at -1 must not count as a move.
	pad.set([false, false], [0, -1])
	pad.set([false, false], [0.1, -1])
	expect(devices[0]).toMatchObject({ name: "Xbox Wireless Controller", activity: 0 })
	pad.set([true, false], [0, -1])
	pad.set([false, false], [0, -1])
	pad.set([false, false], [0.9, -1])
	expect(active).not.toHaveBeenCalled()
	pad.set([false, false], [0, -1])
	pad.set([false, true], [0, -1])
	expect(active).toHaveBeenCalledWith(expect.objectContaining({ input: "gamepad" }))
})

it("stops listening once stopped", async () => {
	const keys = new FakeMidiInput("a", "Keys")
	stubMidi(keys)
	const active = vi.fn()
	const detector = createDeviceDetector({ onChange: () => {}, onActive: active, threshold: 1 })
	await flush()
	detector.stop()
	keys.send(0x90, 60, 100)
	expect(active).not.toHaveBeenCalled()
})

it("ticks the inputs of instruments found on the Connect step before inputs are chosen", async () => {
	const keys = new FakeMidiInput("a", "Launchkey 49")
	stubMidi(keys)
	const trigger = document.createElement("button")
	document.body.append(trigger)
	const wizard = createSetupWizard(trigger, vi.fn())
	stop = wizard.destroy
	const dialog = wizard.element
	dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""))
	const next = () => dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	const back = () => dialog.querySelector<HTMLButtonElement>("[data-back]")!.click()
	trigger.click()
	dialog.querySelector<HTMLInputElement>('input[value="play"]')!.click()
	next()
	next()
	await flush()
	expect(dialog.querySelector("h3")!.textContent).toBe("Get your instruments ready")
	expect(dialog.querySelector(".wizard-devices")!.textContent).toContain("Launchkey 49")
	keys.send(0x90, 60, 100)
	keys.send(0x90, 62, 100)
	keys.send(0x90, 64, 100)
	expect(dialog.querySelector(".wizard-status")!.textContent).toContain("Launchkey 49 chosen")
	expect(dialog.querySelector('[data-device="midi:a"]')!.getAttribute("data-state")).toBe(
		"chosen"
	)
	next()
	const midi = () => dialog.querySelector<HTMLInputElement>('input[value="midi"]')!
	expect(dialog.querySelector("h3")!.textContent).toBe("What will you play with?")
	expect(midi().checked).toBe(true)
	expect(dialog.querySelector(".wizard-question")!.textContent).toContain(
		"Ticked for the instruments you connected: Launchkey 49."
	)
	// Unticking is respected: returning to Connect does not tick the same device again.
	midi().click()
	back()
	await flush()
	for (let note = 0; note < 4; note++) {
		keys.send(0x90, 60 + note, 100)
	}
	next()
	expect(midi().checked).toBe(false)
})

it("ticks a connected instrument without waiting for it to be played", async () => {
	stubMidi(new FakeMidiInput("a", "Launchkey 49"))
	const trigger = document.createElement("button")
	document.body.append(trigger)
	const wizard = createSetupWizard(trigger, vi.fn())
	stop = wizard.destroy
	const dialog = wizard.element
	dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""))
	const next = () => dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	trigger.click()
	dialog.querySelector<HTMLInputElement>('input[value="play"]')!.click()
	next()
	next()
	await flush()
	next()
	expect(dialog.querySelector<HTMLInputElement>('input[value="midi"]')!.checked).toBe(true)
})
it("says in words which key, knob or button was used, using profile control names", () => {
	expect(describeMidiMessage([0x90, 60, 100])).toBe("Note C4, velocity 100 · channel 1")
	expect(describeMidiMessage([0x90, 60, 0])).toBeUndefined()
	expect(describeMidiMessage([0xf8])).toBeUndefined()
	expect(describeMidiMessage([0xb1, 74, 64])).toBe("Control 74 → 64 · channel 2")
	expect(describeMidiMessage([0xb0, 48, 90], apcMini)).toBe(
		"Track 1 fader → 90 (CC 48) · channel 1"
	)
	expect(describeMidiMessage([0x90, 0, 127], apcMini)).toBe(
		"Clip 1 · Note C-1, velocity 127 · channel 1"
	)
	expect(describeMidiMessage([0xe0, 0, 64])).toBe("Pitch bend → 0 · channel 1")
	expect(describeMidiMessage([0xc0, 4])).toBe("Program 5 · channel 1")
	expect(describeGamepadAction([0], [1, 2])).toBe("Button 1 + Left stick + Right stick")
})

it("shows each device's match, the input it ticks and what was just played", async () => {
	MIDI_DEVICE_PROFILES[apcMini.id] = apcMini
	const keys = new FakeMidiInput("a", "APC mini mk2", "AKAI")
	stubMidi(keys, new FakeMidiInput("b", "Loopback"))
	const trigger = document.createElement("button")
	document.body.append(trigger)
	const wizard = createSetupWizard(trigger, vi.fn())
	stop = wizard.destroy
	const dialog = wizard.element
	dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""))
	trigger.click()
	dialog.querySelector<HTMLInputElement>('input[value="play"]')!.click()
	dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	await flush()
	const row = (id: string) => dialog.querySelector<HTMLElement>(`[data-device="midi:${id}"]`)!
	expect(row("a").querySelector(".wizard-device-match")!.textContent).toBe(
		'Recognised in the device library: Akai APC mini MK2 (port "APC mini mk2")'
	)
	expect(row("a").querySelector<HTMLImageElement>("img.wizard-device-icon")!.src).toBe(
		apcMini.icon
	)
	expect(row("b").querySelector(".wizard-device-match")!.textContent).toContain(
		"Not in the device library"
	)
	expect(row("b").querySelector("img")).toBeNull()
	expect(row("a").textContent).toContain('Ticks "')
	const before = row("a")
	keys.send(0xb0, 48, 90)
	expect(row("a")).toBe(before)
	expect(row("a").querySelector(".wizard-device-action")!.textContent).toBe(
		"You just used: Track 1 fader → 90 (CC 48) · channel 1"
	)
	expect(row("a").dataset.pulse).toBe("1")
	keys.send(0x90, 0, 127)
	expect(row("a").dataset.pulse).toBe("0")
	expect(row("a").querySelector(".wizard-device-action")!.textContent).toContain("Clip 1")
	expect(row("b").querySelector(".wizard-device-action")).toBeNull()
	// Playing on after the device is chosen still reports what was used.
	keys.send(0x90, 0, 127)
	keys.send(0xb0, 48, 10)
	expect(row("a").querySelector(".wizard-device-action")!.textContent).toContain("→ 10")
	dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	const found = dialog.querySelector(".wizard-found")!
	expect(found.textContent).toContain("Akai APC mini MK2")
	expect(found.querySelector<HTMLImageElement>("img")!.src).toBe(apcMini.icon)
})

it("names MIDI ports from their midi-devices profile and lists what they can do", () => {
	MIDI_DEVICE_PROFILES[apcMini.id] = apcMini
	expect(describeMidiPort({ id: "x", name: "APC mini mk2", manufacturer: "AKAI" })).toEqual({
		name: "Akai APC mini MK2",
		port: "APC mini mk2",
		profile: {
			id: "akai-apc-mini-mk2",
			name: "APC mini MK2",
			manufacturer: "Akai",
			description: "Clip launcher",
			icon: apcMini.icon,
			abilities: ["64 RGB clip buttons", "Nine faders"],
			controls: ["Clip buttons", "Faders"]
		}
	})
	expect(describeMidiPort({ name: "Keystation 49", manufacturer: "M-Audio" })).toEqual({
		name: "M-Audio Keystation 49"
	})
	expect(describeMidiPort({ name: "Roland A-49", manufacturer: "Roland" })).toEqual({
		name: "Roland A-49"
	})
	expect(describeMidiPort({ name: "" })).toEqual({ name: "MIDI device" })
})

it("shows profile names and abilities in the wizard, updating when a profile loads", async () => {
	stubMidi(new FakeMidiInput("a", "APC mini mk2", "AKAI"))
	const trigger = document.createElement("button")
	document.body.append(trigger)
	const wizard = createSetupWizard(trigger, vi.fn())
	stop = wizard.destroy
	const dialog = wizard.element
	dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""))
	trigger.click()
	dialog.querySelector<HTMLInputElement>('input[value="play"]')!.click()
	dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	await flush()
	const row = () => dialog.querySelector('[data-device="midi:a"]')!
	expect(row().textContent).toContain("AKAI APC mini mk2")
	// The profile arrives after the port was listed, as when fetched from the registry.
	MIDI_DEVICE_PROFILES[apcMini.id] = apcMini
	const access = await (
		navigator as unknown as { requestMIDIAccess: () => Promise<EventTarget> }
	).requestMIDIAccess()
	access.dispatchEvent(new Event("statechange"))
	expect(row().textContent).toContain("Akai APC mini MK2")
	expect(row().textContent).toContain("APC mini mk2")
	expect(row().querySelector(".wizard-device-abilities")!.textContent).toBe(
		"64 RGB clip buttons · Nine faders"
	)
	expect(row().querySelector<HTMLImageElement>("img")!.src).toBe(apcMini.icon)
})