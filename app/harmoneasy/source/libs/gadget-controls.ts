import { EVENT_CHANGE, EVENT_INPUT, EVENT_VALUE_CHANGE } from "audiobus/events/event-constants"
import { loadPopoverGadget, loadSegmentedGadget } from "audiobus/io/device-controls"

/** An accessible-gadgets slider: a numeric `value`, `input` as it moves and `change` on commit. */
export type SliderGadget = HTMLElement & { value: number; min: number; max: number; step: number }
/** An accessible-gadgets select: `value` is the chosen item's value and `valuechange` reports a choice. */
export type SelectGadget = HTMLElement & { value: string }
/** An accessible-gadgets checkbox: `checked` and `checkedchange`. */
export type CheckboxGadget = HTMLElement & { checked: boolean }

export interface SelectOption {
	value: string
	text: string
	disabled: boolean
}

export const isSliderGadget = (element: Element): element is SliderGadget =>
	element.localName === "ag-slider"
export const isSelectGadget = (element: Element): element is SelectGadget =>
	element.localName === "ui-select"
export const isCheckboxGadget = (element: Element): element is CheckboxGadget =>
	element.localName === "ui-checkbox"

/** Define the menu bar. Until then its items are a plain list of buttons. */
export const loadMenuBarGadget = async (): Promise<void> => {
	await import("accessible-gadgets/src/components/menu-bar")
}

/** The items a select offers, with their labels and whether each can be chosen. */
export function selectOptions(select: Element): SelectOption[] {
	return [...select.querySelectorAll("ui-select-item")].map((item) => {
		const value = item.getAttribute("value") ?? ""
		return {
			value,
			text:
				item.querySelector("ui-select-item-text")?.textContent?.trim() ||
				item.textContent?.trim() ||
				value,
			disabled: item.hasAttribute("disabled") || !!item.closest("ui-select-group[disabled]")
		}
	})
}

/** Move a slider as a person would: set its value, then tell listeners it moved and committed. */
export function moveSlider(slider: SliderGadget, value: number): void {
	slider.value = value
	slider.dispatchEvent(new Event(EVENT_INPUT, { bubbles: true }))
	slider.dispatchEvent(new Event(EVENT_CHANGE, { bubbles: true }))
}

/** Choose an item as a person would. Writing `value` is silent, so the choice is announced as well. */
export function chooseOption(select: SelectGadget, value: string): void {
	select.value = value
	select.dispatchEvent(new CustomEvent(EVENT_VALUE_CHANGE, { detail: { value } }))
}

/** Set a checkbox gadget's state silently, whether or not its element is defined yet. */
export function setGadgetChecked(control: CheckboxGadget, checked: boolean): void {
	if (customElements.get("ui-checkbox")) {
		control.checked = checked
	} else {
		control.toggleAttribute("default-checked", checked)
	}
}

/** The live region each gadget reports its state changes to. */
function gadgetFeedback(): HTMLElement {
	const status = document.createElement("p")
	status.dataset.feedback = ""
	status.setAttribute("role", "status")
	status.setAttribute("aria-atomic", "true")
	status.className = "sr-only"
	return status
}

/** An accessible-gadgets popover: a trigger button that opens a titled panel beside it. */
export function gadgetPopover(text: string, title = text) {
	void loadPopoverGadget()
	const host = document.createElement("ag-popover"),
		root = document.createElement("ui-popover"),
		triggerSlot = document.createElement("ui-popover-trigger"),
		trigger = document.createElement("button"),
		content = document.createElement("ui-popover-content"),
		heading = document.createElement("ui-popover-title")
	host.setAttribute("label", title)
	trigger.type = "button"
	trigger.append(text)
	triggerSlot.append(trigger)
	content.setAttribute("side", "bottom")
	content.setAttribute("align", "start")
	content.hidden = true
	heading.textContent = title
	content.append(heading)
	root.append(triggerSlot, content)
	host.append(root, gadgetFeedback())
	return { host, trigger, content }
}

/** An accessible-gadgets segmented control: one choice from a short row. */
export function gadgetSegmented(
	label: string,
	choices: ReadonlyArray<{ name: string; value: string }>,
	selected: string,
	change: (value: string) => void
) {
	void loadSegmentedGadget()
	const host = document.createElement("ag-segmented"),
		control = document.createElement("ui-segmented-control") as SelectGadget
	control.setAttribute("aria-label", label)
	control.setAttribute("default-value", selected)
	control.append(document.createElement("ui-segmented-control-indicator"))
	for (const { name, value } of choices) {
		const item = document.createElement("ui-segmented-control-item")
		item.setAttribute("value", value)
		item.textContent = name
		control.append(item)
	}
	control.addEventListener(EVENT_VALUE_CHANGE, (event) => {
		const value = (event as CustomEvent<{ value: unknown }>).detail?.value
		if (typeof value === "string" && value) {
			change(value)
		}
	})
	host.append(control, gadgetFeedback())
	return { host, control }
}