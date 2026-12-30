import {
	EVENT_CHANGE,
	EVENT_CHECKED_CHANGE,
	EVENT_CLICK,
	EVENT_PAGE_HIDE,
	EVENT_VALUE_CHANGE
} from "audiobus/events/event-constants"
import { registerShortcut } from "audiobus/hardware/keyboard/shortcut-registry"
import { CLOCK_TICK_SHORTCUT } from "./shortcuts"
import { gadgetSelectItem } from "audiobus/io/device-controls"
import type { CheckboxGadget, SelectGadget } from "../libs/gadget-controls"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import {
	ClockSourceController,
	clockDvsInputs,
	clockMidiPorts,
	type ClockPreference
} from "./clock-source"

const chosen = (event: Event) => (event as CustomEvent<{ value: string }>).detail?.value

/** Listed in the MIDI device select for following whichever device plays. */
const ANY_DEVICE = "any"

export interface ClockSettings {
	source: ClockPreference
	device: string
	deviceName: string
	followTransport: boolean
	keepPlaying: boolean
}

/** The short name the session bar's tempo button shows for what sets the tempo. */
const CLOCK_SOURCE_BADGES: Record<ClockPreference | "microphone", string> = {
	auto: "Auto",
	internal: "Internal",
	microphone: "Mic",
	shared: "Shared",
	midi: "MIDI",
	dvs: "DVS",
	manual: "Manual"
}

export function createClockSourceControls(
	timer: ConstructorParameters<typeof ClockSourceController>[0],
	manager: IOChainManager,
	link: ConstructorParameters<typeof ClockSourceController>[2],
	persist: (settings: ClockSettings) => void,
	playingChanged: () => void,
	followMicrophone: (enabled: boolean) => Promise<void> = async () => {},
	persistReferenceBPM: (bpm: number) => void = () => {},
	persistRestartOnStart: (enabled: boolean) => void = () => {}
) {
	const select = document.getElementById("clock-source") as SelectGadget
	const device = document.getElementById("clock-midi-device") as SelectGadget
	const deviceItems = device.querySelector("ui-select-content")!
	const deviceLabel = document.getElementById("clock-midi-label")!
	const follow = document.getElementById("clock-follow-transport") as CheckboxGadget
	const followLabel = document.getElementById("clock-follow-transport-label")!
	const keepPlaying = document.getElementById("clock-keep-playing") as CheckboxGadget
	const keepPlayingLabel = document.getElementById("clock-keep-playing-label")!
	const dvsLabel = document.getElementById("clock-dvs-label")!
	const dvsBpm = document.getElementById("clock-dvs-bpm") as HTMLInputElement
	const dvsRestartLabel = document.getElementById("clock-dvs-restart-label")!
	const dvsRestart = document.getElementById("clock-dvs-restart") as CheckboxGadget
	const tick = document.getElementById("btn-clock-tick") as HTMLButtonElement
	const status = document.getElementById("clock-source-status")!
	let ready = false
	let microphone = false
	const error = (value: unknown) => {
		status.textContent = value instanceof Error ? value.message : String(value)
	}
	const midiStatus = (clock: ClockSourceController, pinnedMissing: boolean): string => {
		if (clock.source === "internal") {
			return pinnedMissing
				? `Using your tempo until ${clock.pinnedDeviceName || "your MIDI device"} is connected.`
				: "Using your tempo. A connected MIDI device takes over when it plays or sends a clock."
		}
		if (!clock.midiDevice) {
			return pinnedMissing
				? `Waiting for ${clock.pinnedDeviceName || "your MIDI device"} to be connected.`
				: "Waiting for a MIDI clock. Press play on your MIDI device."
		}
		const name = clock.midiDeviceName
		return manager.transportRunning
			? `Following ${name}. Choose Internal to set your own tempo.`
			: `Following ${name}, which is stopped. Press play here or on the device.`
	}
	const render = (clock: ClockSourceController) => {
		const { source, automatic, pinnedDevice } = clock
		// A room sets the clock without changing the choice to return to
		const choice = source === "shared" ? source : clock.preference
		const ports = clockMidiPorts(manager)
		// An optional source is listed while its hardware is connected; the chosen one stays, disabled.
		const optionalSource = (value: string, name: string, connected: boolean) => {
			let item = select.querySelector<HTMLElement>(`ui-select-item[value="${value}"]`)
			if (connected && !item) {
				item = gadgetSelectItem(value, name)
				select
					.querySelector("ui-select-content")!
					.insertBefore(item, select.querySelector('ui-select-item[value="manual"]'))
			}
			if (!item) {
				return
			}
			if (!connected && choice !== value) {
				item.remove()
				return
			}
			item.toggleAttribute("disabled", !connected)
			item.querySelector("ui-select-item-text")!.textContent = connected
				? name
				: `${name} (disconnected)`
		}
		optionalSource("midi", "MIDI clock only", ports.length > 0)
		const dvsConnected = clockDvsInputs(manager).length > 0
		optionalSource("dvs", "DVS control vinyl", dvsConnected)
		if (source !== "internal" && microphone) {
			microphone = false
			void followMicrophone(false).catch(error)
		}
		select.value = microphone ? "microphone" : choice
		const readout = document.getElementById("clock-source-readout")
		if (readout) {
			readout.textContent =
				CLOCK_SOURCE_BADGES[
					microphone ? "microphone" : source === "internal" ? choice : source
				]
		}
		deviceItems.replaceChildren(
			gadgetSelectItem(ANY_DEVICE, "Any device"),
			...ports.map((port) => gadgetSelectItem(port.id, port.name))
		)
		const available = ports.some((port) => port.id === pinnedDevice)
		if (pinnedDevice && !available) {
			const unavailable = gadgetSelectItem(
				pinnedDevice,
				`${clock.pinnedDeviceName || "MIDI device"} (disconnected)`
			)
			unavailable.setAttribute("disabled", "")
			deviceItems.append(unavailable)
		}
		device.value = pinnedDevice || ANY_DEVICE
		const midi = !microphone && (source === "midi" || (automatic && source === "internal"))
		deviceLabel.hidden = !midi || (!ports.length && !pinnedDevice)
		followLabel.hidden = !midi
		keepPlayingLabel.hidden = !midi || !automatic
		follow.checked = clock.followTransport
		keepPlaying.checked = clock.keepPlaying
		dvsLabel.hidden = source !== "dvs"
		dvsRestartLabel.hidden = source !== "dvs"
		// render() first runs inside the controller constructor, before `ready`
		if (ready && document.activeElement !== dvsBpm) {
			dvsBpm.value = String(controller.dvsReferenceBPM)
		}
		if (ready) {
			dvsRestart.checked = controller.dvsRestartOnStart
		}
		tick.hidden = source !== "manual" && source !== "dvs"
		tick.textContent = source === "dvs" ? "Downbeat" : "Tick"
		tick.title =
			source === "dvs"
				? "Make the next platter tick the first beat of bar 1"
				: "Advance one clock tick (24 ticks per beat); keyboard shortcut: Space"
		for (const id of ["tempo", "swing", "timer-type-select"]) {
			document.getElementById(id)?.toggleAttribute("disabled", source !== "internal")
		}
		for (const id of ["btn-transport-start", "btn-transport-stop", "btn-transport-reset"]) {
			const control = document.getElementById(id) as HTMLButtonElement | null
			if (control) {
				control.disabled = source === "shared" || source === "dvs"
			}
		}
		const message = midi
			? midiStatus(clock, !!pinnedDevice && !available && !clock.midiDevice)
			: source === "dvs"
				? dvsConnected
					? "Waiting for the control vinyl signal; the platter starts and stops transport."
					: "DVS input disconnected; transport stopped."
				: source === "manual"
					? "One tick per press; 24 ticks per beat."
					: source === "shared"
						? "Following the host. Open Shared room to join or leave."
						: ""
		// Only a changed status is announced
		if (status.textContent !== message) {
			status.textContent = message
		}
		if (ready) {
			persist({
				source: clock.preference,
				device: pinnedDevice,
				deviceName: clock.pinnedDeviceName,
				followTransport: clock.followTransport,
				keepPlaying: clock.keepPlaying
			})
			playingChanged()
		}
	}
	const controller = new ClockSourceController(timer, manager, link, render, error)
	ready = true
	select.removeAttribute("disabled")
	select.addEventListener(EVENT_VALUE_CHANGE, async (event) => {
		const choice = chosen(event)
		const requestedMicrophone = choice === "microphone"
		const source = requestedMicrophone ? "internal" : (choice as ClockPreference)
		select.setAttribute("disabled", "")
		try {
			microphone = false
			await followMicrophone(false)
			await controller.setSource(source)
			await followMicrophone(requestedMicrophone)
			microphone = requestedMicrophone && controller.source === "internal"
			if (requestedMicrophone && !microphone) {
				await followMicrophone(false)
			}
			render(controller)
		} catch (value) {
			render(controller)
			error(value)
		} finally {
			select.removeAttribute("disabled")
		}
	})
	device.addEventListener(EVENT_VALUE_CHANGE, (event) => {
		const id = chosen(event)
		void controller.pinMidiDevice(!id || id === ANY_DEVICE ? "" : id).catch(error)
	})
	const checked = (event: Event) =>
		(event as CustomEvent<{ value: boolean | string }>).detail?.value === true
	follow.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
		controller.followTransport = checked(event)
		render(controller)
	})
	keepPlaying.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
		controller.keepPlaying = checked(event)
		render(controller)
	})
	dvsBpm.addEventListener(EVENT_CHANGE, () => {
		try {
			controller.setDvsReferenceBPM(Number(dvsBpm.value))
			persistReferenceBPM(controller.dvsReferenceBPM)
		} catch (value) {
			error(value)
		}
		dvsBpm.value = String(controller.dvsReferenceBPM)
	})
	dvsRestart.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
		const enabled = checked(event)
		controller.dvsRestartOnStart = enabled
		persistRestartOnStart(enabled)
	})
	tick.addEventListener(EVENT_CLICK, () => {
		void controller.manualTick().catch(error)
	})
	const removeShortcut = registerShortcut({
		...CLOCK_TICK_SHORTCUT,
		when: () => controller.source === "manual",
		handler: () => void controller.manualTick().catch(error)
	})
	window.addEventListener(
		EVENT_PAGE_HIDE,
		() => {
			removeShortcut()
			controller.destroy()
		},
		{ once: true }
	)
	return controller
}