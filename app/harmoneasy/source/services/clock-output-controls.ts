import {
	EVENT_DEVICE_LIST_CHANGED,
	EVENT_PAGE_HIDE,
	EVENT_TRANSPORT_CHANGED,
	EVENT_VALUE_CHANGE
} from "audiobus/events/event-constants"
import { gadgetSelectItem } from "audiobus/io/device-controls"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import { sharedWebMidi } from "audiobus/midi/shared-webmidi"
import type { SelectGadget } from "../libs/gadget-controls"
import { CLOCK_OUTPUT_ALL, CLOCK_OUTPUT_OFF, ClockOutput } from "./clock-output"
import type { ClockSourceController } from "./clock-source"

/** Select items need a value, so off has one here. */
const OFF = "off"

export function createClockOutputControls(
	manager: IOChainManager,
	clock: ClockSourceController,
	saved: { device: string; deviceName: string },
	persist: (device: string, deviceName: string) => void
): ClockOutput {
	const select = document.getElementById("clock-output-device") as SelectGadget
	const items = select.querySelector("ui-select-content")!
	const status = document.getElementById("clock-output-status")!
	const output = new ClockOutput(
		() => manager.transportRunning,
		() => clock.followedNames
	)
	clock.isEcho = (name) => output.isEcho(name)

	const render = () => {
		const ports = sharedWebMidi.outputs
		items.replaceChildren(
			gadgetSelectItem(OFF, "Off"),
			gadgetSelectItem(CLOCK_OUTPUT_ALL, "All MIDI devices"),
			...ports.map((port) => gadgetSelectItem(port.id, port.name || port.id))
		)
		const { device, deviceName } = output
		const listed =
			!output.isOn || device === CLOCK_OUTPUT_ALL || ports.some((port) => port.id === device)
		// The port may have come back under another ID
		const renamed = listed ? undefined : ports.find((port) => port.name === deviceName)
		if (!listed && !renamed) {
			const missing = gadgetSelectItem(
				device,
				`${deviceName || "MIDI device"} (disconnected)`
			)
			missing.setAttribute("disabled", "")
			items.append(missing)
		}
		select.value = renamed?.id ?? (device || OFF)
	}

	let access: Promise<unknown> | undefined
	const choose = async (device: string, deviceName: string) => {
		output.setDevice(device, deviceName)
		status.textContent = ""
		render()
		if (output.isOn) {
			try {
				await (access ??= sharedWebMidi.acquire())
				render()
			} catch {
				access = undefined
				status.textContent = "Allow MIDI access in your browser to send the clock."
			}
		}
	}

	select.addEventListener(EVENT_VALUE_CHANGE, (event) => {
		const value = (event as CustomEvent<{ value: string }>).detail?.value
		const device = !value || value === OFF ? CLOCK_OUTPUT_OFF : value
		const name = sharedWebMidi.outputs.find((port) => port.id === device)?.name ?? ""
		persist(device, name)
		void choose(device, name)
	})
	const abort = new AbortController()
	const { signal } = abort
	sharedWebMidi.addEventListener(EVENT_DEVICE_LIST_CHANGED, render, { signal })
	manager.addEventListener(
		EVENT_TRANSPORT_CHANGED,
		() => {
			if (!manager.transportRunning) {
				output.stop()
			}
		},
		{ signal }
	)
	window.addEventListener(
		EVENT_PAGE_HIDE,
		() => {
			abort.abort()
			output.stop()
		},
		{ once: true }
	)
	void choose(saved.device, saved.deviceName)
	return output
}