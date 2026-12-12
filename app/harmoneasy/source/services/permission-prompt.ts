import { createActionButton } from "audiobus/io/action-button"
import { EVENT_CLICK, EVENT_DEVICES_AWAITING_PERMISSION } from "audiobus/events/event-constants"
import type { MediaPermission } from "audiobus/io/media-permissions"
import { announceLive } from "../libs/dialog-utils"

/** The part of the IO manager the prompt needs. */
export interface PermissionPromptManager extends EventTarget {
	devicesAwaitingPermission(): Array<{ device: object; permissions: readonly MediaPermission[] }>
	startDevicesAwaitingPermission(permission?: MediaPermission): Promise<void>
}

const COPY: Record<MediaPermission, { button: string; reason: string; blocked: string }> = {
	microphone: {
		button: "Allow microphone",
		reason: "so you can play by singing or clapping.",
		blocked:
			"The microphone is blocked. Allow it in your browser's site settings, then try again."
	},
	camera: {
		button: "Allow camera",
		reason: "so you can play with your hands and movement.",
		blocked: "The camera is blocked. Allow it in your browser's site settings, then try again."
	}
}
const KINDS: readonly MediaPermission[] = ["microphone", "camera"]

export interface PermissionPrompt {
	element: HTMLElement
	refresh(): void
	destroy(): void
}

/**
 * A friendly prompt for devices that were left stopped because starting them would make the
 * browser ask for the microphone or camera. The button click is the gesture that lets the
 * browser show its own question. Sits above the editor and the performance view.
 */
export function createPermissionPrompt(
	manager: PermissionPromptManager,
	doc: Document = document
): PermissionPrompt {
	const element = doc.createElement("section")
	element.className = "permission-prompt"
	element.setAttribute("role", "region")
	element.setAttribute("aria-label", "Allow microphone or camera")
	element.hidden = true
	doc.body.append(element)

	// "Not now" is remembered per device, so a device added later still asks.
	const dismissed = new WeakSet<object>()
	const blocked = new Set<MediaPermission>()
	let announced = ""

	const waitingFor = (kind: MediaPermission) =>
		manager
			.devicesAwaitingPermission()
			.filter((entry) => entry.permissions.includes(kind) && !dismissed.has(entry.device))

	const refresh = () => {
		element.replaceChildren()
		const kinds = KINDS.filter((kind) => waitingFor(kind).length > 0)
		element.hidden = kinds.length === 0
		if (!kinds.length) {
			announced = ""
			return
		}
		for (const kind of kinds) {
			const copy = COPY[kind]
			const row = doc.createElement("div")
			row.className = "permission-prompt-row"
			const text = doc.createElement("p")
			text.textContent = blocked.has(kind)
				? copy.blocked
				: `Some of your instruments need ${kind} access ${copy.reason}`
			const allow = createActionButton(copy.button)
			allow.host.classList.add("permission-prompt-allow")
			allow.button.addEventListener(EVENT_CLICK, () => {
				allow.button.disabled = true
				void manager
					.startDevicesAwaitingPermission(kind)
					.catch((error) => console.warn(`Could not start ${kind} devices`, error))
					.finally(() => {
						// Still waiting means the person (or the browser) said no.
						if (waitingFor(kind).length) {
							blocked.add(kind)
						} else {
							blocked.delete(kind)
						}
						refresh()
					})
			})
			row.append(text, allow.host)
			element.append(row)
		}
		const notNow = createActionButton("Not now")
		notNow.host.classList.add("permission-prompt-dismiss")
		notNow.button.addEventListener(EVENT_CLICK, () => {
			KINDS.forEach((kind) =>
				waitingFor(kind).forEach((entry) => dismissed.add(entry.device))
			)
			blocked.clear()
			refresh()
		})
		element.append(notNow.host)
		const message = kinds.map((kind) => COPY[kind].button).join(" and ")
		if (message !== announced) {
			announced = message
			announceLive(
				`${message}: some instruments need permission to start. Press the button when you are ready.`,
				"polite",
				doc
			)
		}
	}

	manager.addEventListener(EVENT_DEVICES_AWAITING_PERMISSION, refresh)
	refresh()
	return {
		element,
		refresh,
		destroy() {
			manager.removeEventListener(EVENT_DEVICES_AWAITING_PERMISSION, refresh)
			element.remove()
		}
	}
}