import { createActionButton } from "audiobus/io/action-button"
import { EVENT_CLICK } from "audiobus/events/event-constants"

export const EVENT_FULLSCREEN_CHANGE = "fullscreenchange"

/** Request from the activation gesture; unsupported fullscreen never prevents playing. */
export async function requestAppFullscreen(root: Document): Promise<void> {
	try {
		if (!root.fullscreenElement && root.fullscreenEnabled)
			{await root.documentElement.requestFullscreen()}
	} catch (error) {
		console.warn("Could not enter fullscreen", error)
	}
}

/** Full-document fullscreen also enters native window fullscreen in Electron. */
export function createAppFullscreen(root: Document): () => void {
	const panic = root.getElementById("btn-kill-switch")
	if (!panic) {
		return () => {}
	}

	const { host, button } = createActionButton("Fullscreen")
	host.className = "app-fullscreen"
	button.id = "btn-app-fullscreen"
	const status = root.createElement("span")
	status.className = "sr-only"
	status.setAttribute("role", "status")
	host.append(status)
	panic.before(host)

	let pending = false
	const update = () => {
		const active = Boolean(root.fullscreenElement)
		button.textContent = active ? "Exit fullscreen" : "Fullscreen"
		button.title = active ? "Exit fullscreen" : "Make the whole app fullscreen"
		button.setAttribute("aria-pressed", String(active))
		button.disabled = pending || (!active && !root.fullscreenEnabled)
	}
	const toggle = async () => {
		if (pending) {
			return
		}
		pending = true
		status.textContent = ""
		try {
			// Call directly from the click to preserve browser user activation.
			const transition = root.fullscreenElement
				? root.exitFullscreen()
				: root.documentElement.requestFullscreen()
			update()
			await transition
		} catch (error) {
			status.textContent = "Could not change fullscreen. Please try again."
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
		host.remove()
	}
}