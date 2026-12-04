// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { createDeviceDetector, type DetectedDevice } from "../source/services/device-detector"
import { createSetupWizard } from "../source/services/setup-wizard"

class FakeMidiInput extends EventTarget {
	state = "connected"
	constructor(
		public id: string,
		public name: string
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

const flush = () => new Promise((resolve) => setTimeout(resolve))
let stop: (() => void) | undefined
afterEach(() => {
	stop?.()
	stop = undefined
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

it("ticks the matching wizard input when the player uses a device", async () => {
	const keys = new FakeMidiInput("a", "Launchkey 49")
	stubMidi(keys)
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
	const midi = () => dialog.querySelector<HTMLInputElement>('input[value="midi"]')!
	expect(dialog.querySelector(".wizard-devices")!.textContent).toContain("Launchkey 49")
	expect(midi().checked).toBe(false)
	keys.send(0x90, 60, 100)
	keys.send(0x90, 62, 100)
	expect(midi().checked).toBe(false)
	keys.send(0x90, 64, 100)
	expect(midi().checked).toBe(true)
	expect(dialog.querySelector(".wizard-status")!.textContent).toContain("Launchkey 49 chosen")
	expect(dialog.querySelector('[data-device="midi:a"]')!.getAttribute("data-state")).toBe(
		"chosen"
	)
	expect(dialog.querySelector(".wizard-stepper")!.textContent).toContain("Connect")
	// Unticking is respected: the same device does not choose itself again.
	midi().click()
	dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	dialog.querySelector<HTMLButtonElement>("[data-back]")!.click()
	await flush()
	for (let note = 0; note < 4; note++) {
		keys.send(0x90, 60 + note, 100)
	}
	expect(midi().checked).toBe(false)
})