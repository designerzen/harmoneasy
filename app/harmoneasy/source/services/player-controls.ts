import { gadgetInput, gadgetCheckbox } from "audiobus/io/device-controls"
import { createActionButton } from "audiobus/io/action-button"
import {
	EVENT_CLICK,
	EVENT_CHECKED_CHANGE,
	EVENT_KEY_DOWN,
	EVENT_KEY_UP,
	EVENT_POINTER_DOWN,
	EVENT_POINTER_UP,
	EVENT_POINTER_CANCEL,
	EVENT_POINTER_LEAVE,
	EVENT_BLUR,
	EVENT_VISIBILITY_CHANGE
} from "audiobus/events/event-constants"
import { announceLive, openModalDialog } from "../libs/dialog-utils"
import { closeDialog, createDialogGadget } from "control-surface/dialog"
import {
	clearDevicePin,
	createUnlockHold,
	playerMode,
	setDevicePin,
	unlockPlayer
} from "./player-mode"
import { buildPlayerShareUrl, PLAYER_QR_MAX_LENGTH, type PlayerShareOptions } from "./player-share"

export function playerButton(label: string, action: () => void) {
	const control = createActionButton(label)
	control.host.style.setProperty("--control-height", "var(--player-control-height, 48px)")
	control.button.addEventListener(EVENT_CLICK, action)
	return control
}

function pinDialog() {
	const {
		host: dialog,
		content,
		addActions
	} = createDialogGadget({
		title: "Unlock player",
		className: "player-dialog",
		closeOnOutsidePress: false
	})
	const field = gadgetInput("Four-digit PIN")
	const input = field.control
	input.setAttribute("type", "password")
	input.setAttribute("inputmode", "numeric")
	input.setAttribute("maxlength", "4")
	input.autofocus = true
	const status = document.createElement("p")
	status.setAttribute("role", "status")
	const submit = playerButton("Unlock", () => {
		void unlockPlayer(String(input.value ?? "")).then((unlocked) => {
			if (unlocked) {
				closeDialog(dialog)
				announceLive("Player unlocked.", "assertive")
			} else {
				status.textContent = "That PIN did not match. Try again."
				input.value = ""
			}
		})
	})
	const cancel = playerButton("Cancel", () => closeDialog(dialog))
	content.append(field.host, status)
	addActions(cancel.host, submit.host)
	document.body.append(dialog)
	void openModalDialog(dialog, { removeOnClose: true })
}

export function createPlayerUnlock() {
	const { host, button } = playerButton("Hold to unlock", () => {})
	host.className = "player-unlock"
	button.setAttribute("aria-label", "Hold for three seconds to unlock player")
	button.style.touchAction = "none"
	const hold = createUnlockHold()
	let frame = 0
	let holding = false
	const cancel = () => {
		holding = false
		hold.cancel()
		cancelAnimationFrame(frame)
		host.style.setProperty("--hold-progress", "0deg")
	}
	const tick = () => {
		const progress = hold.progress()
		host.style.setProperty("--hold-progress", `${progress * 360}deg`)
		if (progress >= 1 && hold.complete()) {
			cancel()
			if (playerMode().hasPin) {
				pinDialog()
			} else {
				void unlockPlayer()
				announceLive("Player unlocked.", "assertive")
			}
		} else {
			frame = requestAnimationFrame(tick)
		}
	}
	const start = () => {
		if (holding || !playerMode().locked) {
			return
		}
		holding = true
		hold.start()
		announceLive("Keep holding for three seconds to unlock.", "assertive")
		frame = requestAnimationFrame(tick)
	}
	button.addEventListener(EVENT_POINTER_DOWN, (event) => {
		if (event.button === 0) {
			event.preventDefault()
			button.focus()
			start()
		}
	})
	for (const name of [EVENT_POINTER_UP, EVENT_POINTER_CANCEL, EVENT_POINTER_LEAVE, EVENT_BLUR]) {
		button.addEventListener(name, cancel)
	}
	button.addEventListener(EVENT_KEY_DOWN, (event) => {
		if (event.key === " " || event.key === "Enter") {
			event.preventDefault()
			if (!event.repeat) {
				start()
			}
		}
	})
	button.addEventListener(EVENT_KEY_UP, cancel)
	window.addEventListener(EVENT_BLUR, cancel)
	const visibility = () => {
		if (document.hidden) {
			cancel()
		}
	}
	document.addEventListener(EVENT_VISIBILITY_CHANGE, visibility)
	return {
		element: host,
		destroy() {
			cancel()
			window.removeEventListener(EVENT_BLUR, cancel)
			document.removeEventListener(EVENT_VISIBILITY_CHANGE, visibility)
			host.remove()
		}
	}
}

export function openPlayerShare(options: PlayerShareOptions) {
	const { host: dialog, content } = createDialogGadget({
		title: "Share for players",
		className: "player-dialog player-share",
		closeOnOutsidePress: false
	})
	const lockField = gadgetCheckbox("Lock the player view", options.locked ?? false)
	const lock = lockField.control
	let locked = options.locked ?? false
	const link = document.createElement("a")
	const qr = document.createElement("img")
	qr.alt = "QR code for this player link"
	qr.width = qr.height = 320
	const status = document.createElement("p")
	status.setAttribute("role", "status")
	let href = "",
		generation = 0
	const update = async () => {
		const version = ++generation
		href = buildPlayerShareUrl({ ...options, locked })
		link.href = href
		link.textContent = href
		qr.hidden = true
		status.textContent =
			href.length > PLAYER_QR_MAX_LENGTH
				? "This link is too long for a reliable QR code. Use Copy link instead."
				: ""
		if (href.length > PLAYER_QR_MAX_LENGTH) {
			return
		}
		try {
			const { default: QRCode } = await import("qrcode")
			const image = await QRCode.toDataURL(href, {
				width: 320,
				margin: 4,
				errorCorrectionLevel: "M"
			})
			if (version === generation) {
				qr.src = image
				qr.hidden = false
			}
		} catch {
			if (version === generation) {
				status.textContent = "QR unavailable. Use Copy link instead."
			}
		}
	}
	lock.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
		locked = Boolean((event as CustomEvent<{ value: boolean }>).detail.value)
		void update()
	})
	const copy = playerButton("Copy link", () => {
		void navigator.clipboard.writeText(href).then(
			() => {
				status.textContent = "Link copied."
			},
			() => {
				status.textContent = "Could not copy. Select the link to copy it."
			}
		)
	})
	const pinField = gadgetInput("Four-digit PIN for this device")
	const pinInput = pinField.control
	pinInput.setAttribute("type", "password")
	pinInput.setAttribute("inputmode", "numeric")
	pinInput.setAttribute("maxlength", "4")
	const pinStatus = document.createElement("p")
	pinStatus.setAttribute("role", "status")
	const setPin = playerButton("Set a PIN on this device", () => {
		void setDevicePin(String(pinInput.value ?? "")).then((saved) => {
			pinStatus.textContent = saved
				? "PIN saved on this device only. It is never part of the link."
				: "Enter exactly four digits."
			if (saved) {
				pinInput.value = ""
			}
		})
	})
	const removePin = playerButton("Remove the PIN", () => {
		clearDevicePin()
		pinStatus.textContent = "PIN removed from this device."
	})
	content.append(
		lockField.host,
		qr,
		link,
		status,
		copy.host,
		pinField.host,
		setPin.host,
		removePin.host,
		pinStatus
	)
	document.body.append(dialog)
	void update()
	void openModalDialog(dialog, { removeOnClose: true })
}