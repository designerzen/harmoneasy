import { element, searchReset } from "./dom"

const SEARCH_ICON =
	'<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg>'

/** Header shared by the add dialogs and sidebar panels: a title bar above one search and filter row. */
export function createPickerHeader(title: string, header = element("header")) {
	header.classList.add("picker-header")
	const titleBar = element("div", "picker-title-bar")
	titleBar.append(element("h2", "picker-title", title))
	header.append(titleBar)
	return { header, titleBar }
}

/** The search box with its clear button, followed by the classification filters. */
export function createPickerSearch({
	choiceLabel,
	autofocus,
	filter,
	onReset
}: {
	choiceLabel: string
	autofocus: boolean
	filter: HTMLElement
	onReset: () => void
}) {
	const row = element("div", "picker-filter-row")
	const field = element("div", "picker-search")
	const search = element("input")
	search.type = "search"
	search.autofocus = autofocus
	search.placeholder = `Search ${choiceLabel}…`
	search.setAttribute("aria-label", `Search ${choiceLabel}`)
	field.innerHTML = SEARCH_ICON
	field.append(search)
	const updateReset = searchReset(field, search, () => {
		search.value = ""
		onReset()
	})
	row.append(field, filter)
	return { row, search, updateReset }
}