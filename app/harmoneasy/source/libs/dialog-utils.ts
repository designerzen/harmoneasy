/**
 * Utilities for creating and managing dialogs from HTML templates
 */

import { EVENT_CLICK } from "audiobus/events/event-constants"
import { closeDialog, dialogContent, onDialogClose, openDialog } from "control-surface/dialog"

export interface DialogOption {
	id: string
	label: string
	description?: string
	onClick: () => void | Promise<void>
}

/**
 * Announce a status or alert message using a persistent live region in the document.
 * Keeps the live region mounted and visible (visually hidden) so ATs reliably announce updates.
 */
export function announceLive(
	message: string,
	priority: "polite" | "assertive" = "polite",
	doc: Document = document
): void {
	if (priority === "polite" && doc.documentElement.dataset.announcements === "minimal") {
		return
	}
	const id = priority === "assertive" ? "app-live-alert" : "app-live-status"
	let region = doc.getElementById(id)
	if (!region) {
		region = doc.createElement("div")
		region.id = id
		region.className = "sr-only"
		region.setAttribute("role", priority === "assertive" ? "alert" : "status")
		region.setAttribute("aria-live", priority)
		region.setAttribute("aria-atomic", "true")
		doc.body.append(region)
	}
	region.textContent = ""
	queueMicrotask(() => {
		if (region?.isConnected) {
			region.textContent = message
		}
	})
}

/**
 * Report each time an `ag-dialog` opens or closes, once the change is on screen. Returns a function
 * that stops listening.
 */
export function onDialogToggle(host: HTMLElement, listener: (open: boolean) => void): () => void {
	const panel = dialogContent(host)
	let open = panel.hasAttribute("data-open")
	const observer = new MutationObserver(() => {
		const now = panel.hasAttribute("data-open")
		if (now !== open) {
			open = now
			listener(now)
		}
	})
	observer.observe(panel, { attributes: true, attributeFilter: ["data-open"] })
	return () => observer.disconnect()
}

/**
 * Open an `ag-dialog` as a modal. The component returns focus to the opener on close;
 * `returnFocusTo` only applies when that opener is gone. Resolves once the dialog closes.
 */
export function openModalDialog(
	host: HTMLElement,
	options: { removeOnClose?: boolean; returnFocusTo?: HTMLElement | null } = {}
): Promise<void> {
	return new Promise((resolve) => {
		onDialogClose(
			host,
			() => {
				const doc = host.ownerDocument
				if (options.removeOnClose) {
					host.remove()
				}
				setTimeout(() => {
					const fallback = options.returnFocusTo
					if (
						fallback?.isConnected &&
						(!doc.activeElement || doc.activeElement === doc.body)
					) {
						fallback.focus()
					}
				})
				resolve()
			},
			{ once: true }
		)
		openDialog(host)
	})
}

/**
 * Creates an `ag-dialog` from a template and fills its footer with option buttons
 * @param templateId - ID of the template element to clone
 * @param options - Array of dialog options (buttons)
 * @returns The `ag-dialog` host, appended to the body
 */
export function createDialogFromTemplate(templateId: string, options: DialogOption[]): HTMLElement {
	const template = document.getElementById(templateId) as HTMLTemplateElement
	if (!template) {
		throw new Error(`Template with ID "${templateId}" not found`)
	}
	const dialog = (
		template.content.cloneNode(true) as DocumentFragment
	).querySelector<HTMLElement>("ag-dialog")
	if (!dialog) {
		throw new Error(`ag-dialog not found in template "${templateId}"`)
	}
	const menu = dialogContent(dialog).querySelector("menu[slot='footer']")
	if (!menu) {
		throw new Error(`Footer menu not found in template "${templateId}"`)
	}
	menu.replaceChildren()
	options.forEach((option) => {
		const button = document.createElement("button")
		button.type = "button"
		button.className = "btn-option"
		button.id = option.id
		button.textContent = option.label

		if (option.description) {
			button.title = option.description
			button.setAttribute("aria-description", option.description)
		}

		button.addEventListener(EVENT_CLICK, async () => {
			try {
				await option.onClick()
				closeDialog(dialog)
			} catch (error) {
				console.error(`Error in dialog option "${option.label}":`, error)
			}
		})

		const item = document.createElement("li")
		item.append(button)
		menu.append(item)
	})
	document.body.appendChild(dialog)
	return dialog
}

/**
 * Shows a dialog and returns a promise that resolves when it's closed
 * @param dialog - The `ag-dialog` host to show
 * @returns Promise that resolves when dialog closes
 */
export function showDialog(dialog: HTMLElement): Promise<void> {
	return openModalDialog(dialog, { removeOnClose: true })
}

/**
 * Convenience function to create and show a dialog
 * @param templateId - ID of the template element to clone
 * @param options - Array of dialog options
 * @returns Promise that resolves when dialog closes
 */
export async function showDialogFromTemplate(
	templateId: string,
	options: DialogOption[]
): Promise<void> {
	const dialog = createDialogFromTemplate(templateId, options)
	return showDialog(dialog)
}