import { EVENT_CHANGE, EVENT_CLICK, EVENT_KEY_DOWN } from "audiobus/events/event-constants"
import { EXPORT_FORMATS, type ExportFormat } from "audiobus/exporters/registry"
import { EXPORT_GROUPS } from "./export-menu"
import { MENU_SHORTCUTS, PALETTE_SHORTCUT } from "./shortcuts"
import { THEME_PRESETS } from "./theme"

export const EVENT_FOCUS_IN = "focusin"
export const EVENT_POINTER_OVER = "pointerover"

const ICONS = import.meta.glob<string>("../assets/icons/*.svg", {
	query: "?raw",
	import: "default",
	eager: true
})

const EXPORT_ICONS: Record<ExportFormat["kind"], string> = {
	notes: "midi",
	score: "score",
	project: "mixer",
	text: "text",
	tracker: "grid"
}

const CHORDS = new Map<string, string>(
	[PALETTE_SHORTCUT, ...MENU_SHORTCUTS].map(({ id, chord }) => [id, chord])
)

/**
 * The application's menu bar. Its items live in index.html and are of three kinds:
 * - an item with an `id` is the control itself, and the feature it opens listens to it;
 * - `data-control` names another control on the page, which the item presses and mirrors;
 * - `data-select` and `data-value` choose a value in a settings field.
 * `data-icon` names a file in assets/icons and `data-shortcut` an entry in shortcuts.ts.
 */
export function createAppMenu(root: Document): () => void {
	const bar = root.querySelector<HTMLElement>("#app-menu")
	if (!bar) {
		return () => {}
	}
	const abort = new AbortController()

	const addItem = (list: Element | null, label: string, data: DOMStringMap = {}) => {
		const row = root.createElement("li")
		const item = root.createElement("button")
		item.type = "button"
		item.textContent = label
		Object.assign(item.dataset, data)
		row.append(item)
		list?.append(row)
		return { row, item }
	}

	for (const { name, hue } of THEME_PRESETS) {
		const { item } = addItem(bar.querySelector("#theme-submenu"), name, {
			select: "theme-preset",
			value: String(hue)
		})
		item.setAttribute("role", "menuitemradio")
	}

	// Every export format, one submenu per kind. Each presses its button in the Export dialog.
	const exports = bar.querySelector("#export-submenu")
	for (const [kind, label] of Object.entries(EXPORT_GROUPS) as [ExportFormat["kind"], string][]) {
		const formats = EXPORT_FORMATS.filter((format) => format.kind === kind)
		if (formats.length) {
			const { row } = addItem(exports, label, { icon: EXPORT_ICONS[kind] })
			const submenu = root.createElement("ul")
			for (const format of formats) {
				addItem(submenu, format.label, {
					control: `btn-${format.id}-export`,
					icon: EXPORT_ICONS[kind]
				})
			}
			row.append(submenu)
		}
	}

	for (const item of bar.querySelectorAll<HTMLElement>("[data-icon]")) {
		item.insertAdjacentHTML("afterbegin", ICONS[`../assets/icons/${item.dataset.icon}.svg`])
	}

	const sync = () => {
		bar.toggleAttribute("no-hotkeys", root.documentElement.dataset.shortcuts === "off")
		for (const item of bar.querySelectorAll<HTMLElement>("[data-control]")) {
			const control = root.getElementById(item.dataset.control!)
			const unavailable =
				!control || control.hidden || control.matches(':disabled, [aria-disabled="true"]')
			setAttribute(item, "aria-disabled", String(unavailable))
			// The control's title says why it cannot be used.
			setAttribute(item, "title", (unavailable && control?.title) || null)
			if (item.hasAttribute("data-when-shown") && control) {
				item.toggleAttribute("hidden", Boolean(control.hidden))
			}
			if (item.hasAttribute("aria-checked")) {
				setAttribute(
					item,
					"aria-checked",
					String(control?.getAttribute("aria-pressed") === "true")
				)
			}
		}
		for (const item of bar.querySelectorAll<HTMLElement>("[data-select]")) {
			const select = root.getElementById(item.dataset.select!) as HTMLSelectElement | null
			setAttribute(item, "aria-checked", String(select?.value === item.dataset.value))
		}
		for (const item of bar.querySelectorAll<HTMLElement>("[data-shortcut]")) {
			// Play and Stop share a hotkey, which belongs to whichever is shown.
			setAttribute(
				item,
				"data-hotkey",
				item.hidden ? null : (CHORDS.get(item.dataset.shortcut!) ?? null)
			)
		}
	}

	bar.addEventListener(
		EVENT_CLICK,
		(event) => {
			const item = (event.target as Element).closest<HTMLElement>(
				"[data-control], [data-select]"
			)
			if (!item) {
				return
			}
			if (item.dataset.control) {
				root.getElementById(item.dataset.control)?.click()
			} else {
				const select = root.getElementById(item.dataset.select!) as HTMLSelectElement | null
				if (select) {
					select.value = item.dataset.value!
					select.dispatchEvent(new Event(EVENT_CHANGE, { bubbles: true }))
				}
			}
			sync()
		},
		{ signal: abort.signal }
	)

	// The controls change all the time and their menus are rarely open, so catch up just before use:
	// as someone reaches the bar, or presses a hotkey anywhere.
	const early = { signal: abort.signal, capture: true }
	for (const type of [EVENT_POINTER_OVER, EVENT_FOCUS_IN, EVENT_CLICK]) {
		bar.addEventListener(type, sync, early)
	}
	root.defaultView?.addEventListener(
		EVENT_KEY_DOWN,
		(event) => {
			if (event.ctrlKey || event.metaKey || event.altKey) {
				sync()
			}
		},
		early
	)

	// A dialog opened from the bar returns focus to its host element, which cannot take it.
	bar.focus = (options) =>
		bar.shadowRoot?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(options)

	sync()
	return () => abort.abort()
}

/** Write only real changes, because the bar redraws after each one. */
function setAttribute(element: HTMLElement, name: string, value: string | null): void {
	if (value === null) {
		element.removeAttribute(name)
	} else if (element.getAttribute(name) !== value) {
		element.setAttribute(name, value)
	}
}