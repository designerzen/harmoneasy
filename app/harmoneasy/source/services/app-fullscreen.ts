import { EVENT_CLICK } from "audiobus/events/event-constants"
import { announceLive } from "../libs/dialog-utils"

export const EVENT_FULLSCREEN_CHANGE = "fullscreenchange"

/** Request from the activation gesture; unsupported fullscreen never prevents playing. */
export async function requestAppFullscreen(root: Document): Promise<void> {
	try {
		if (!root.fullscreenElement && root.fullscreenEnabled) {
			await root.documentElement.requestFullscreen()
		}
	} catch (error) {
		console.warn("Could not enter fullscreen", error)
	}
}

/**
 * The menu item that toggles fullscreen. Full-document fullscreen also enters native window
 * fullscreen in Electron.
 */
export function createAppFullscreen(root: Document): () => void {
	const button = root.getElementById("btn-app-fullscreen")
	if (!button) {
		return () => {}
	}
	// The item also holds its icon, so its text goes in an element of its own.
	const label = root.createElement("span")
	button.lastChild?.replaceWith(label)

	let pending = false
	const update = () => {
		const active = Boolean(root.fullscreenElement)
		label.textContent = active ? "Exit fullscreen" : "Fullscreen"
		button.setAttribute("aria-pressed", String(active))
		button.setAttribute(
			"aria-disabled",
			String(pending || (!active && !root.fullscreenEnabled))
		)
	}
	const toggle = async () => {
		if (button.getAttribute("aria-disabled") === "true") {
			return
		}
		pending = true
		try {
			// Call directly from the click to preserve browser user activation.
			const transition = root.fullscreenElement
				? root.exitFullscreen()
				: root.documentElement.requestFullscreen()
			update()
			await transition
		} catch (error) {
			announceLive("Could not change fullscreen. Please try again.", "polite", root)
			console.warn("Could not change app fullscreen", error)
		} finally {
			pending = false
			update()
		}
	}
	button.addEventListener(EVENT_CLICK, toggle)
	root.addEventListener(EVENT_FULLSCREEN_CHANGE, update)
	update()
	return () => {
		button.removeEventListener(EVENT_CLICK, toggle)
		root.removeEventListener(EVENT_FULLSCREEN_CHANGE, update)
	}
}