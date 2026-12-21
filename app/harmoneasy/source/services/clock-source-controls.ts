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
	type ClockSource
} from "./clock-source"

const chosen = (event: Event) => (event as CustomEvent<{ value: string }>).detail?.value

/** The short name the session bar's tempo button shows for what sets the tempo. */
const CLOCK_SOURCE_BADGES: Record<ClockSource | "microphone", string> = {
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
	persist: (source: ClockSource, device: string) => void,
	playingChanged: () => void,
	followMicrophone: (enabled: boolean) => Promise<void> = async () => {},
	persistReferenceBPM: (bpm: number) => void = () => {},
	persistRestartOnStart: (enabled: boolean) => void = () => {}
) {
	const select = document.getElementById("clock-source") as SelectGadget
	const device = document.getElementById("clock-midi-device") as SelectGadget
	const deviceItems = device.querySelector("ui-select-content")!
	const deviceLabel = document.getElementById("clock-midi-label")!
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
	const render = (source: ClockSource, selectedDevice: string) => {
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
			if (!connected && source !== value) {
				item.remove()
				return
			}
			item.toggleAttribute("disabled", !connected)
			item.querySelector("ui-select-item-text")!.textContent = connected
				? name
				: `${name} (disconnected)`
		}
		optionalSource("midi", "MIDI transport / clock", ports.length > 0)
		const dvsConnected = clockDvsInputs(manager).length > 0
		optionalSource("dvs", "DVS control vinyl", dvsConnected)
		if (source !== "internal" && microphone) {
			microphone = false
			void followMicrophone(false).catch(error)
		}
		select.value = microphone ? "microphone" : source
		const readout = document.getElementById("clock-source-readout")
		if (readout) {
			readout.textContent = CLOCK_SOURCE_BADGES[microphone ? "microphone" : source]
		}
		deviceItems.replaceChildren(...ports.map((port) => gadgetSelectItem(port.id, port.name)))
		const available = ports.some((port) => port.id === selectedDevice)
		if (selectedDevice && !available) {
			const unavailable = gadgetSelectItem(selectedDevice, `${selectedDevice} (disconnected)`)
			unavailable.setAttribute("disabled", "")
			deviceItems.append(unavailable)
		}
		device.value = selectedDevice
		deviceLabel.hidden = source !== "midi"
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
				control.disabled = source === "shared" || source === "midi" || source === "dvs"
			}
		}
		status.textContent =
			source === "midi"
				? available
					? "Waiting for MIDI transport and clock ticks."
					: "MIDI clock disconnected; transport stopped."
				: source === "dvs"
					? dvsConnected
						? "Waiting for the control vinyl signal; the platter starts and stops transport."
						: "DVS input disconnected; transport stopped."
					: source === "manual"
						? "One tick per press; 24 ticks per beat."
						: source === "shared"
							? "Following the host. Open Shared room to join or leave."
							: ""
		if (ready) {
			persist(source, selectedDevice)
			playingChanged()
		}
	}
	const controller = new ClockSourceController(timer, manager, link, render, error)
	ready = true
	select.removeAttribute("disabled")
	select.addEventListener(EVENT_VALUE_CHANGE, async (event) => {
		const choice = chosen(event)
		const requestedMicrophone = choice === "microphone"
		const source = requestedMicrophone ? "internal" : (choice as ClockSource)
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
			render(controller.source, controller.midiDevice)
		} catch (value) {
			render(controller.source, controller.midiDevice)
			error(value)
		} finally {
			select.removeAttribute("disabled")
		}
	})
	device.addEventListener(EVENT_VALUE_CHANGE, (event) => {
		void controller.setMidiDevice(chosen(event)).catch(error)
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
		const enabled = (event as CustomEvent<{ value: boolean | string }>).detail?.value === true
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