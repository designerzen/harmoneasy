// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { loadDialogGadget } from "control-surface/dialog"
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
	// Cameras and microphones can be told apart and named like any other device.
	expect(devices.find((device) => device.kind === "camera")?.input).toBe("camera-gestures")
	expect(devices.find((device) => device.kind === "microphone")?.input).toBe("microphone-pitch")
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

// --- Picking what is plugged in for the setup wizard -----------------------------------------

Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [] })
beforeAll(loadDialogGadget)

function openDevices() {
	const trigger = document.createElement("button")
	document.body.append(trigger)
	const wizard = createSetupWizard(trigger, vi.fn())
	stop = wizard.destroy
	// The open panel can leave its host, so look in the whole document.
	const dialog = document
	trigger.click()
	const next = () => dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	const back = () => dialog.querySelector<HTMLButtonElement>("[data-back]")!.click()
	next()
	next()
	const card = (id: string) => dialog.querySelector<HTMLElement>(`[data-choice="${id}"]`)!
	const box = (id: string) => card(id).parentElement!.querySelector("ui-checkbox")!
	return {
		dialog,
		next,
		back,
		card,
		ticked: (id: string) => box(id).hasAttribute("default-checked"),
		untick: (id: string) =>
			box(id).dispatchEvent(
				new CustomEvent("checkedchange", { detail: { value: false }, bubbles: true })
			)
	}
}

it("ticks what is plugged in and names it without port jargon, updating as devices change", async () => {
	MIDI_DEVICE_PROFILES[apcMini.id] = apcMini
	const keys = new FakeMidiInput("a", "APC mini mk2", "AKAI")
	const access = stubMidi(keys)
	stubMedia([
		{ kind: "videoinput", deviceId: "cam", label: "" },
		{ kind: "audioinput", deviceId: "mic", label: "USB Mic" }
	])
	const ui = openDevices()
	await flush()
	expect(ui.ticked("midi")).toBe(true)
	expect(ui.ticked("microphone")).toBe(true)
	expect(ui.ticked("camera")).toBe(true)
	expect(ui.ticked("gamepad")).toBe(false)
	expect(ui.ticked("switch")).toBe(false)
	expect(ui.card("midi").textContent).toContain("Found: Akai APC mini MK2")
	expect(ui.card("microphone").textContent).toContain("Found: USB Mic")
	expect(ui.card("camera").textContent).toContain("Found: Camera")
	expect(ui.dialog.querySelector(".wizard-found")!.textContent).toContain(
		"Found: Akai APC mini MK2, Camera, USB Mic"
	)
	expect(ui.dialog.textContent).not.toMatch(/port|device library|Recognised/i)
	// Plugging a controller in later ticks the controller card too.
	const pad = {
		index: 0,
		id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
		buttons: [{ pressed: false, touched: false, value: 0 }],
		axes: [0, 0]
	} as unknown as Gamepad
	Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [pad] })
	window.dispatchEvent(new Event("gamepadconnected"))
	await vi.waitFor(() => expect(ui.ticked("gamepad")).toBe(true))
	expect(ui.card("gamepad").textContent).toContain("Found: Xbox Wireless Controller")
	// Unplugging an instrument the player never touched unticks it.
	access.inputs.delete("a")
	access.dispatchEvent(new Event("statechange"))
	expect(ui.ticked("midi")).toBe(false)
	expect(ui.card("midi").textContent).not.toContain("Found")
})

it("keeps a card the player unticked, even when the device appears again", async () => {
	const keys = new FakeMidiInput("a", "Launchkey 49")
	const access = stubMidi(keys)
	const ui = openDevices()
	await flush()
	expect(ui.ticked("midi")).toBe(true)
	ui.untick("midi")
	access.inputs.set("b", new FakeMidiInput("b", "Second Keys"))
	access.dispatchEvent(new Event("statechange"))
	expect(ui.dialog.querySelector(".wizard-found")!.textContent).toContain("Second Keys")
	expect(ui.ticked("midi")).toBe(false)
	// Going back and forward again starts a new look, but the choice stands.
	ui.back()
	ui.next()
	await flush()
	expect(ui.ticked("midi")).toBe(false)
})

it("says the screen is enough when nothing is plugged in", async () => {
	stubMidi()
	stubMedia([])
	const ui = openDevices()
	await flush()
	expect(ui.dialog.querySelector(".wizard-found")!.textContent).toBe(
		"You can play on the screen."
	)
	for (const id of ["midi", "gamepad", "microphone", "camera", "switch", "bluetooth"]) {
		expect(ui.ticked(id)).toBe(false)
	}
	expect(ui.dialog.querySelector(".wizard-card-static")!.textContent).toContain("The screen")
	ui.next()
	expect(ui.dialog.querySelectorAll(".wizard-result")).toHaveLength(3)
})