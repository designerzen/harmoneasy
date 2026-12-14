/**
 * Draws the session bar's controls with accessible-gadgets. The native elements stay in the page,
 * hidden, as the models the rest of the app reads and listens to by id.
 */
import {
	adoptCheckbox,
	adoptNumber,
	adoptRange,
	adoptSelect,
	hideModel,
	type RangeOptions
} from "./gadget-fields"

const STEP_BUTTONS = [
	"btn-tempo-down",
	"btn-tempo-up",
	"btn-swing-down",
	"btn-swing-up",
	"btn-volume-down",
	"btn-volume-up"
]

export function upgradeSessionBar(root: ParentNode = document): void {
	const find = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)
	const select = (id: string, name: string) => {
		const model = find<HTMLSelectElement>(id)
		if (model) {
			adoptSelect(model, name)
		}
	}
	const range = (id: string, name: string, options: RangeOptions) => {
		const model = find<HTMLInputElement>(id)
		if (model) {
			adoptRange(model, name, { compact: true, ...options })
		}
	}
	select("clock-source", "Tempo clock source")
	select("clock-midi-device", "MIDI device")
	const dvsBpm = find<HTMLInputElement>("clock-dvs-bpm")
	if (dvsBpm) {
		adoptNumber(dvsBpm, "Track BPM")
	}
	const restart = find<HTMLInputElement>("clock-dvs-restart")
	if (restart) {
		adoptCheckbox(restart, "Restart on start")
	}
	range("tempo", "Tempo", { units: "BPM" })
	range("swing", "Swing", { units: "%", scale: 100 })
	range("volume", "Volume", { units: "%" })
	// The sliders have their own readout and buttons; these stay for code and commands that use them.
	for (const id of STEP_BUTTONS) {
		find(id)?.setAttribute("tabindex", "-1")
	}
	for (const id of ["tempo-control", "swing-control", "volume-control"]) {
		find(id)
			?.querySelectorAll(":scope > :is(.control-value, .control-stepper, #swing-output)")
			.forEach(hideModel)
	}
}