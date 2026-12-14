import {
	EVENT_CLICK,
	EVENT_KEY_DOWN,
	EVENT_POINTER_DOWN,
	EVENT_RESIZE,
	EVENT_WHEEL
} from "audiobus/events/event-constants"
import { button, element } from "./dom"
import type { NodeInfoEntry } from "./node-info-guide"

let activeClose: (() => void) | null = null

export interface NodeInfoControl {
	element: HTMLDivElement
	trigger: HTMLButtonElement
	panel: HTMLDivElement
	setInfo(info: NodeInfoEntry | string | undefined): void
	open(): void
	close(restoreFocus?: boolean): void
	destroy(): void
}

function createInfoIcon(): SVGSVGElement {
	const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg")
	icon.setAttribute("class", "node-info-icon")
	icon.setAttribute("viewBox", "0 0 24 24")
	icon.setAttribute("aria-hidden", "true")
	icon.setAttribute("focusable", "false")
	icon.innerHTML =
		'<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7" r="1" fill="currentColor" stroke="none"/>'
	return icon
}

function createCloseIcon(): SVGSVGElement {
	const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg")
	icon.setAttribute("viewBox", "0 0 24 24")
	icon.setAttribute("aria-hidden", "true")
	icon.setAttribute("focusable", "false")
	icon.innerHTML = '<path d="M6 6l12 12M18 6 6 18"/>'
	return icon
}

function normalizeInfo(info: NodeInfoEntry | string): NodeInfoEntry {
	if (typeof info !== "string") {
		return info
	}
	return {
		id: "node",
		name: "Node info",
		kind: "output",
		kindLabel: "Info",
		summary: info,
		details: info,
		signalFlow: ""
	}
}

/**
 * Top-layer positioned info dialog anchored to a node header's info button.
 * Renders via Popover API so it stays at 1:1 viewport scale regardless of graph zoom
 * and never shifts node layout.
 */
export function createNodeInfo(initial?: NodeInfoEntry | string): NodeInfoControl {
	const root = element("div", "node-info")
	const trigger = document.createElement("button")
	const panel = element("div", "node-info-popover")
	const abort = new AbortController()
	const id = `node-info-${crypto.randomUUID()}`
	const titleId = `${id}-title`

	trigger.type = "button"
	trigger.className = "node-info-trigger"
	trigger.setAttribute("aria-haspopup", "dialog")
	trigger.setAttribute("aria-expanded", "false")
	trigger.setAttribute("aria-controls", id)
	trigger.title = "Show device information"
	trigger.setAttribute("aria-label", "Show device information")
	trigger.append(createInfoIcon())

	panel.id = id
	panel.setAttribute("role", "dialog")
	panel.setAttribute("aria-labelledby", titleId)
	panel.hidden = true
	panel.tabIndex = -1

	root.append(trigger, panel)

	let current: NodeInfoEntry | null = null

	const renderContent = (entry: NodeInfoEntry) => {
		panel.replaceChildren()
		panel.dataset.kind = entry.kind

		const header = element("div", "node-info-header")
		const titleGroup = element("div", "node-info-title-group")
		const headingRow = element("div", "node-info-heading-row")

		if (entry.icon) {
			const icon = document.createElement("img")
			icon.className = "node-info-element-icon"
			icon.src = entry.icon
			icon.alt = ""
			icon.setAttribute("aria-hidden", "true")
			headingRow.append(icon)
		}

		const heading = element("h3", "node-info-title", entry.name)
		heading.id = titleId
		headingRow.append(heading)

		const meta = element("div", "node-info-meta")
		meta.append(element("span", "node-info-badge", entry.kindLabel))
		if (entry.signalFlow) {
			meta.append(element("span", "node-info-flow", entry.signalFlow))
		}

		titleGroup.append(headingRow, meta)

		const closeBtn = button("", () => close(true), "node-info-close")
		closeBtn.title = "Close info"
		closeBtn.setAttribute("aria-label", "Close info")
		closeBtn.append(createCloseIcon())

		header.append(titleGroup, closeBtn)
		panel.append(header)

		if (entry.diagram) {
			const figure = element("figure", "node-info-diagram")
			figure.innerHTML = entry.diagram
			panel.append(figure)
		}

		const body = element("div", "node-info-body")
		const summaryText = entry.summary.trim()
		const detailsText = entry.details.trim()

		if (summaryText) {
			body.append(element("p", "node-info-summary", summaryText))
		}
		if (detailsText && detailsText !== summaryText) {
			body.append(element("p", "node-info-details", detailsText))
		}
		if (entry.tip) {
			const tip = element("p", "node-info-tip")
			tip.append(element("strong", "", "Tip: "), document.createTextNode(entry.tip))
			body.append(tip)
		}
		if (entry.attribution?.author) {
			const credit = element("p", "node-info-credit")
			const parts = [entry.attribution.author, entry.attribution.license].filter(Boolean)
			credit.textContent = parts.join(" · ")
			body.append(credit)
		}

		panel.append(body)
	}

	const position = () => {
		panel.style.removeProperty("--info-max-height")
		const anchor = trigger.getBoundingClientRect()
		const rect = panel.getBoundingClientRect()
		const gap = 12
		const margin = 12
		const width = rect.width || 320
		const height = rect.height || 220

		const idealLeft = anchor.left + anchor.width / 2 - width / 2
		const left = Math.max(margin, Math.min(idealLeft, window.innerWidth - width - margin))

		const below = window.innerHeight - anchor.bottom - gap - margin
		const above = anchor.top - gap - margin
		const flipped = below < Math.min(height, 260) && above > below

		panel.dataset.side = flipped ? "above" : "below"
		panel.style.left = `${left}px`
		panel.style.top = flipped ? "auto" : `${anchor.bottom + gap}px`
		panel.style.bottom = flipped ? `${window.innerHeight - anchor.top + gap}px` : "auto"
		panel.style.setProperty("--info-max-height", `${Math.max(120, flipped ? above : below)}px`)
		panel.style.setProperty(
			"--info-pointer",
			`${Math.max(18, Math.min(width - 18, anchor.left + anchor.width / 2 - left))}px`
		)
	}

	const close = (restoreFocus = false) => {
		if (panel.hidden) {
			return
		}
		if (activeClose === close) {
			activeClose = null
		}
		if (typeof panel.hidePopover === "function" && panel.hasAttribute("popover")) {
			try {
				panel.hidePopover()
			} catch {
				// Ignore if popover was already dismissed by the browser.
			}
		}
		panel.hidden = true
		trigger.setAttribute("aria-expanded", "false")
		if (restoreFocus && trigger.isConnected) {
			trigger.focus({ preventScroll: true })
		}
	}

	const open = () => {
		if (!current) {
			return
		}
		if (activeClose && activeClose !== close) {
			activeClose()
		}
		activeClose = close
		panel.hidden = false
		trigger.setAttribute("aria-expanded", "true")
		if (typeof panel.showPopover === "function") {
			panel.setAttribute("popover", "manual")
			try {
				panel.showPopover()
			} catch {
				// Fallback to fixed positioning if top-layer promotion is unavailable.
			}
		}
		position()
		panel.focus({ preventScroll: true })
	}

	const setInfo = (info: NodeInfoEntry | string | undefined) => {
		if (!info) {
			current = null
			close()
			root.hidden = true
			return
		}
		const normalized = normalizeInfo(info)
		current = normalized
		root.hidden = false
		const label = `Info: ${normalized.name}`
		trigger.title = label
		trigger.setAttribute("aria-label", label)
		renderContent(normalized)
		if (!panel.hidden) {
			position()
		}
	}

	const listen = { signal: abort.signal }

	trigger.addEventListener(
		EVENT_POINTER_DOWN,
		(event) => {
			event.stopPropagation()
		},
		listen
	)

	trigger.addEventListener(
		EVENT_CLICK,
		(event) => {
			event.stopPropagation()
			if (panel.hidden) {
				open()
			} else {
				close(true)
			}
		},
		listen
	)

	panel.addEventListener(
		EVENT_POINTER_DOWN,
		(event) => {
			event.stopPropagation()
		},
		listen
	)

	panel.addEventListener(
		EVENT_CLICK,
		(event) => {
			event.stopPropagation()
		},
		listen
	)

	document.addEventListener(
		EVENT_POINTER_DOWN,
		(event) => {
			if (!panel.hidden && !root.contains(event.target as Node)) {
				close()
			}
		},
		listen
	)

	document.addEventListener(
		EVENT_KEY_DOWN,
		(event) => {
			if (panel.hidden || event.isComposing) {
				return
			}
			if (event.key === "Escape") {
				event.preventDefault()
				event.stopPropagation()
				close(true)
			}
		},
		listen
	)

	window.addEventListener(
		EVENT_RESIZE,
		() => {
			if (!panel.hidden) {
				position()
			}
		},
		listen
	)

	window.addEventListener(
		EVENT_WHEEL,
		(event) => {
			if (!panel.hidden && !panel.contains(event.target as Node)) {
				close()
			}
		},
		{ signal: abort.signal, passive: true }
	)

	setInfo(initial)

	return {
		element: root,
		trigger,
		panel,
		setInfo,
		open,
		close,
		destroy() {
			close()
			abort.abort()
			root.remove()
		}
	}
}
