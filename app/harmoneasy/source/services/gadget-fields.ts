/**
 * Form fields drawn with accessible-gadgets. Each keeps a hidden native control as its model, so
 * code reads and writes `value`, `checked` and `change` as usual while the gadget is what shows.
 */
import { gadgetInput, gadgetSelect, gadgetSwitch } from "audiobus/io/device-controls"
import { EVENT_CHANGE } from "audiobus/events/event-constants"
import { element } from "./music-tools-dom"

type Model = HTMLInputElement | HTMLSelectElement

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

function hide(host: HTMLElement, name: string, model: Model) {
	const label = element("label")
	label.hidden = true
	label.append(name, model)
	const view = element("div")
	view.className = "gadget-field"
	host.append(label, view)
	return view
}

const announce = (model: Model) => model.dispatchEvent(new Event(EVENT_CHANGE))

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
	const view = hide(host, name, model)
	let gadget: ReturnType<typeof gadgetSelect>
	const draw = () => {
		gadget = gadgetSelect(
			name,
			[...model.options].map((option) => ({
				name: option.textContent ?? option.value,
				value: option.value
			})),
			model.value,
			(value) => {
				if (value !== model.value) {
					model.value = value
					announce(model)
				}
			}
		)
		gadget.control.toggleAttribute("disabled", model.disabled)
		view.replaceChildren(gadget.host)
	}
	draw()
	follow(model, ["value", "selectedIndex"], () => gadget.set(model.value))
	// Ports and fingering shapes are repopulated while the panel is open.
	new MutationObserver(draw).observe(model, { childList: true, attributeFilter: ["disabled"] })
	return model
}

export function checkField(host: HTMLElement, name: string): HTMLInputElement {
	const model = element("input")
	model.type = "checkbox"
	const view = hide(host, name, model)
	const gadget = gadgetSwitch(name, false, (checked) => {
		if (checked !== model.checked) {
			model.checked = checked
			announce(model)
		}
	})
	view.append(gadget.host)
	follow(model, ["checked"], () => {
		gadget.control.checked = model.checked
	})
	return model
}

function inputField(host: HTMLElement, name: string, model: HTMLInputElement): HTMLInputElement {
	const view = hide(host, name, model)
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
	shown.addEventListener(EVENT_CHANGE, () => {
		model.value = shown.value
		announce(model)
	})
	follow(model, ["value"], sync)
	new MutationObserver(sync).observe(model, { attributes: true })
	sync()
	return model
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