/**
 * Form fields drawn with accessible-gadgets. Each keeps a hidden native control as its model, so
 * code reads and writes `value`, `checked` and `change` as usual while the gadget is what shows.
 * The create functions build the model; the `adopt` functions draw a gadget for a native control
 * that already exists in the page, so every consumer that finds it by id keeps working.
 */
import {
	gadgetCheckbox,
	gadgetInput,
	gadgetSelect,
	gadgetSwitch,
	loadSliderGadget
} from "audiobus/io/device-controls"
import { EVENT_CHANGE, EVENT_CHECKED_CHANGE, EVENT_INPUT } from "audiobus/events/event-constants"
import { element } from "./music-tools-dom"

type Model = HTMLInputElement | HTMLSelectElement
type Choice = ReturnType<typeof gadgetCheckbox>

/** Run `sync` after any programmatic write of one of the model's properties. */
function follow(model: Model, properties: string[], sync: () => void) {
	for (const property of properties) {
		let prototype = Object.getPrototypeOf(model)
		let native: PropertyDescriptor | undefined
		while (prototype && !native) {
			native = Object.getOwnPropertyDescriptor(prototype, property)
			prototype = Object.getPrototypeOf(prototype)
		}
		if (!native?.set) {
			continue
		}
		const { get, set } = native
		Object.defineProperty(model, property, {
			configurable: true,
			get: () => get!.call(model),
			set(next) {
				set.call(model, next)
				sync()
			}
		})
	}
	model.addEventListener(EVENT_CHANGE, sync)
}

function hide(host: HTMLElement, name: string, model: Model, view: HTMLElement) {
	const label = element("label")
	label.hidden = true
	label.append(name, model)
	host.append(label, view)
}

/** Hide a native element that a gadget now draws, from sight and from screen readers. */
export function hideModel(model: Element) {
	model.setAttribute("data-gadget-model", "")
	model.setAttribute("aria-hidden", "true")
}

/** The gadget stands in for a model that is already in the page: show it beside the model and hide the model. */
function seat(model: Model, view: HTMLElement) {
	// Screen readers meet the gadget only; the command palette still finds the model by its marker.
	hideModel(model)
	model.tabIndex = -1
	const wrapper = model.closest("label")
	const label = wrapper ?? model.labels?.[0]
	if (label) {
		label.dataset.gadgetLabel = ""
		label.setAttribute("aria-hidden", "true")
	}
	// MIDI learn binds the model; the gadget's own buttons would be duplicates.
	view.dataset.midiIgnore = ""
	;(wrapper ?? model).after(view)
	return view
}

const viewElement = () => {
	const view = element("div")
	view.className = "gadget-field"
	return view
}

/** Tell listeners the model changed; a control the person edits natively would bubble too. */
const announce = (model: Model, bubbles: boolean) =>
	model.dispatchEvent(new Event(EVENT_CHANGE, { bubbles }))

function mirrorSelect(model: HTMLSelectElement, name: string, bubbles: boolean) {
	const view = viewElement()
	let gadget: ReturnType<typeof gadgetSelect>
	const draw = () => {
		gadget = gadgetSelect(
			name,
			[...model.options]
				// An unavailable choice is not offered, unless it is the one in force.
				.filter((option) => !option.disabled || option.value === model.value)
				.map((option) => ({
					name: option.textContent ?? option.value,
					value: option.value
				})),
			model.value,
			(value) => {
				if (value !== model.value) {
					model.value = value
					announce(model, bubbles)
				}
			}
		)
		gadget.control.toggleAttribute("disabled", model.disabled)
		view.replaceChildren(gadget.host)
	}
	draw()
	follow(model, ["value", "selectedIndex", "disabled"], () => {
		gadget.set(model.value)
		gadget.control.toggleAttribute("disabled", model.disabled)
	})
	// Ports and fingering shapes are repopulated while the panel is open.
	new MutationObserver(draw).observe(model, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ["disabled"]
	})
	return view
}

export function selectField(
	host: HTMLElement,
	name: string,
	choices: ReadonlyArray<{ name: string; value: string }>,
	selected?: string
): HTMLSelectElement {
	const model = element("select")
	for (const choice of choices) {
		const option = element("option", choice.name)
		option.value = choice.value
		model.append(option)
	}
	if (selected !== undefined) {
		model.value = selected
	}
	hide(host, name, model, mirrorSelect(model, name, false))
	return model
}

/** Draw a gadget select for a `<select>` already in the page. */
export function adoptSelect(model: HTMLSelectElement, name: string): HTMLElement {
	return seat(model, mirrorSelect(model, name, true))
}

function mirrorChoice(
	model: HTMLInputElement,
	name: string,
	bubbles: boolean,
	make: (name: string, checked: boolean, change: (checked: boolean) => void) => Choice
) {
	const view = viewElement()
	const gadget = make(name, model.checked, (checked) => {
		if (checked !== model.checked) {
			model.checked = checked
			announce(model, bubbles)
		}
	})
	view.append(gadget.host)
	const sync = () => {
		if (gadget.control.checked !== model.checked) {
			gadget.control.checked = model.checked
		}
		// Before the component is defined the property is plain; the attribute seeds it on upgrade.
		gadget.control.toggleAttribute("default-checked", model.checked)
		gadget.control.toggleAttribute("disabled", model.disabled)
	}
	follow(model, ["checked", "disabled"], sync)
	sync()
	return view
}

const switchChoice = gadgetSwitch

const checkboxChoice = (name: string, checked: boolean, change: (checked: boolean) => void) => {
	const choice = gadgetCheckbox(name, checked)
	choice.control.addEventListener(EVENT_CHECKED_CHANGE, (event) =>
		change(Boolean((event as CustomEvent<{ value: boolean }>).detail?.value))
	)
	return choice
}

export function checkField(host: HTMLElement, name: string): HTMLInputElement {
	const model = element("input")
	model.type = "checkbox"
	hide(host, name, model, mirrorChoice(model, name, false, switchChoice))
	return model
}

/** Draw a gadget checkbox for a checkbox `<input>` already in the page. */
export function adoptCheckbox(model: HTMLInputElement, name: string): HTMLElement {
	return seat(model, mirrorChoice(model, name, true, checkboxChoice))
}

/** Draw a gadget switch for a checkbox `<input>` already in the page. */
export function adoptSwitch(model: HTMLInputElement, name: string): HTMLElement {
	return seat(model, mirrorChoice(model, name, true, switchChoice))
}

function mirrorInput(model: HTMLInputElement, name: string, bubbles: boolean) {
	const view = viewElement()
	const gadget = gadgetInput(name)
	const shown = gadget.control
	view.append(gadget.host)
	const sync = () => {
		// The model's limits are set after creation by some callers.
		for (const attribute of ["type", "min", "max", "step", "maxlength"]) {
			const value = model.getAttribute(attribute)
			if (value !== null) {
				shown.setAttribute(attribute, value)
			}
		}
		shown.disabled = model.disabled
		if (shown.value !== model.value) {
			shown.value = model.value
		}
	}
	shown.addEventListener(EVENT_CHANGE, (event) => {
		if (bubbles) {
			// The model announces the change in place of the inner input.
			event.stopPropagation()
		}
		model.value = shown.value
		announce(model, bubbles)
	})
	follow(model, ["value", "disabled"], sync)
	new MutationObserver(sync).observe(model, { attributes: true })
	sync()
	return view
}

function inputField(host: HTMLElement, name: string, model: HTMLInputElement): HTMLInputElement {
	hide(host, name, model, mirrorInput(model, name, false))
	return model
}

/** Draw a gadget field for a text or number `<input>` already in the page. */
export function adoptNumber(model: HTMLInputElement, name: string): HTMLElement {
	return seat(model, mirrorInput(model, name, true))
}

/** Show the value on the gadget as the model's value times `scale`, such as 0..1 as a percentage. */
export interface RangeOptions {
	units?: string
	scale?: number
	compact?: boolean
}

type Slider = HTMLElement & { value: number }

/** Draw a gadget slider for a range `<input>` already in the page. */
export function adoptRange(
	model: HTMLInputElement,
	name: string,
	{ units, scale = 1, compact }: RangeOptions = {}
): HTMLElement {
	loadSliderGadget()
	const view = viewElement()
	const slider = document.createElement("ag-slider") as Slider
	slider.setAttribute("label", name)
	if (units) {
		slider.setAttribute("units", units)
	}
	slider.toggleAttribute("compact", Boolean(compact))
	view.append(slider)
	const shown = (value: number) => Number((value * scale).toFixed(8))
	const limit = (attribute: string, fallback: number) => {
		const value = Number(model.getAttribute(attribute))
		return model.hasAttribute(attribute) && Number.isFinite(value) ? value : fallback
	}
	const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!
	// The gadget reports a write from the model too; that echo must not reach the model again.
	let pushing = false
	const push = () => {
		slider.setAttribute("min", String(shown(limit("min", 0))))
		slider.setAttribute("max", String(shown(limit("max", 100))))
		slider.setAttribute("step", String(shown(limit("step", 1))))
		slider.toggleAttribute("disabled", model.disabled)
		const next = shown(Number(model.value))
		if (!Number.isFinite(next) || Number(slider.value) === next) {
			return
		}
		pushing = true
		if (customElements.get("ag-slider")) {
			slider.value = next
		} else {
			slider.setAttribute("value", String(next))
		}
		// The gadget reports the write in a microtask of its own, which this one follows.
		queueMicrotask(() => (pushing = false))
	}
	const pull = (type: string) => (event: Event) => {
		// The model announces the change in place of the gadget.
		event.stopPropagation()
		if (pushing) {
			return
		}
		if (type === EVENT_INPUT) {
			const next = Number((Number(slider.value) / scale).toFixed(8))
			if (!Number.isFinite(next)) {
				return
			}
			nativeValue.set!.call(model, String(next))
		}
		model.dispatchEvent(new Event(type, { bubbles: true }))
	}
	slider.addEventListener(EVENT_INPUT, pull(EVENT_INPUT))
	slider.addEventListener(EVENT_CHANGE, pull(EVENT_CHANGE))
	follow(model, ["value", "min", "max", "step", "disabled"], push)
	// Code such as a stepper moves the value natively, then announces it.
	model.addEventListener(EVENT_INPUT, push)
	new MutationObserver(push).observe(model, {
		attributes: true,
		attributeFilter: ["min", "max", "step", "disabled"]
	})
	push()
	return seat(model, view)
}

export function textField(host: HTMLElement, name: string, value = "", maxLength?: number) {
	const model = element("input")
	if (maxLength) {
		model.maxLength = maxLength
	}
	model.value = value
	return inputField(host, name, model)
}

export function numberField(
	host: HTMLElement,
	name: string,
	value: number,
	min: number,
	max: number,
	step = 1
): HTMLInputElement {
	const model = element("input")
	model.type = "number"
	model.min = String(min)
	model.max = String(max)
	model.step = String(step)
	model.value = String(value)
	return inputField(host, name, model)
}

/** Panel settings saved with the device. */
export interface SettingStore {
	read(key: string): unknown
	write(key: string, value: string | boolean): void
}

/** Restore a control from the device's settings, and save each change to it. */
export function remember(control: Model, key: string, store?: SettingStore): void {
	if (!store) {
		return
	}
	const checkbox = control instanceof HTMLInputElement && control.type === "checkbox"
	const saved = store.read(key)
	const restore = () => {
		if (checkbox) {
			;(control as HTMLInputElement).checked = saved === true
		} else if (
			control instanceof HTMLSelectElement &&
			![...control.options].some((option) => option.value === saved)
		) {
			return false
		} else {
			control.value = String(saved)
		}
		return true
	}
	if (saved !== undefined && !restore()) {
		// The saved choice is not offered yet, such as a port that is still being listed.
		const waiting = new MutationObserver(() => {
			if (restore()) {
				waiting.disconnect()
			}
		})
		waiting.observe(control, { childList: true })
		control.addEventListener(EVENT_CHANGE, () => waiting.disconnect(), { once: true })
	}
	control.addEventListener(EVENT_CHANGE, () =>
		store.write(key, checkbox ? (control as HTMLInputElement).checked : control.value)
	)
}