import { EVENT_CHANGE, EVENT_INPUT, EVENT_VALUE_CHANGE } from "audiobus/events/event-constants"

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