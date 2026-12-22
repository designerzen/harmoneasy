import {
	EVENT_DEVICE_CHANGE,
	EVENT_DEVICE_LIST_CHANGED,
	EVENT_GAMEPAD_CONNECTED,
	EVENT_GAMEPAD_DISCONNECTED,
	EVENT_KEY_DOWN
} from "audiobus/events/event-constants"
import { dialogContent, onDialogClose } from "control-surface/dialog"
import { sharedWebMidi } from "audiobus/midi/shared-webmidi"
import { missingDevices, type PresetDevice } from "./preset-audience"
import type { PresetPage } from "./preset-page"
import { playerButton } from "./player-controls"
import { requestAppFullscreen } from "./app-fullscreen"

const devicePrompts: Record<PresetDevice, string> = {
	screen: "Tap the screen",
	"computer-keyboard": "Connect your keyboard",
	midi: "Plug in your musical keyboard",
	"bluetooth-midi": "Connect your Bluetooth instrument",
	gamepad: "Plug in your game controller",
	microphone: "Connect your microphone",
	camera: "Connect your camera",
	switch: "Connect your switch",
	"stream-deck": "Connect your Stream Deck",
	"phone-motion": "Open this link on your phone",
	vibration: "Connect a vibration device"
}

/** Focus Stage sends directly to the chains, so screen fallback needs no physical inputs. */
export function screenPlayerPreset(preset: PresetPage): PresetPage {
	const page = structuredClone(preset)
	page.workspace.devices = page.workspace.devices.filter(
		(device: { direction: string }) => device.direction !== "input"
	)
	for (const chain of page.workspace.chains) {
		chain.inputs = []
		chain.disabledInputs = []
		// The hardware surface may contain unavailable panels; the fallback uses Focus Stage.
		chain.options = { ...chain.options, controlSurfaces: [], mainSurfaceId: undefined }
	}
	return page
}

/**
 * Probe only already-permitted MIDI; opening a player link must not trigger a permission prompt.
 * A first-time keyboard is requested by an explicit button instead.
 */
export function createPlayerStart(
	dialog: HTMLElement,
	start: (button: HTMLButtonElement, onScreen: boolean) => void,
	reload: () => void = () => window.location.reload()
) {
	document.documentElement.dataset.player = "true"
	for (const element of document.querySelectorAll<HTMLElement>(
		"#main-content, #action-bar, #midi-transport-control"
	))
		{element.inert = true}
	dialog.classList.add("player-start-dialog")
	const panel = dialogContent(dialog)
	panel.querySelector("ui-dialog-title")!.textContent = "Play music"
	const container = document.createElement("section")
	container.className = "player-start"
	const title = document.createElement("h1")
	title.textContent = "Harmoneasy"
	const description = document.createElement("p")
	const device = document.createElement("div")
	device.className = "player-device"
	device.setAttribute("role", "status")
	const icon = document.createElement("span")
	icon.className = "player-device-icon"
	icon.setAttribute("aria-hidden", "true")
	icon.textContent = "♬"
	const message = document.createElement("p")
	device.append(icon, message)
	const play = playerButton("Tap to play", () => begin(false))
	play.host.className = "player-play"
	play.button.disabled = true
	const screen = playerButton("Play on screen instead", () => begin(true))
	screen.host.hidden = true
	const midi = playerButton("Use my music keyboard", () => void connectMidi())
	midi.host.hidden = true
	const midiStatus = document.createElement("p")
	midiStatus.setAttribute("role", "status")
	const failure = document.createElement("p")
	failure.setAttribute("role", "alert")
	failure.hidden = true
	const retry = playerButton("Try again", reload)
	retry.host.className = "player-retry"
	retry.host.hidden = true
	container.append(
		title,
		description,
		failure,
		retry.host,
		device,
		play.host,
		screen.host,
		midi.host,
		midiStatus
	)
	panel.append(container)
	let page: PresetPage | undefined,
		disposed = false,
		failed = false,
		releaseMidi: (() => void) | undefined
	let media: MediaDeviceInfo[] = []
	const abort = new AbortController()
	function begin(onScreen: boolean) {
		// Start first: it creates and resumes the audio context, which Safari only allows
		// synchronously inside the tap. Fullscreen also needs the gesture and follows at once.
		start(play.button, onScreen)
		void requestAppFullscreen(document)
	}
	/** Called from the tap, so the browser can show its one-time permission prompt. */
	async function connectMidi() {
		if (releaseMidi || disposed) {return}
		midiStatus.textContent = ""
		try {
			const release = await sharedWebMidi.acquire()
			if (disposed) {release()}
			else {releaseMidi = release}
		} catch {
			midiStatus.textContent =
				"Your browser did not allow music keyboards. Allow MIDI for this site, then try again."
		}
		update()
	}
	const update = () => {
		if (disposed || failed) {return}
		const available: PresetDevice[] = ["screen", "computer-keyboard"]
		try {
			if (Array.from(navigator.getGamepads?.() ?? []).some(Boolean)) {available.push("gamepad")}
		} catch {
			/* Policy may disable gamepads. */
		}
		if (sharedWebMidi.inputs.length) {available.push("midi", "bluetooth-midi")}
		if (media.some((item) => item.kind === "audioinput")) {available.push("microphone")}
		if (media.some((item) => item.kind === "videoinput")) {available.push("camera")}
		if (typeof navigator.vibrate === "function") {available.push("vibration")}
		const missing = missingDevices(page?.catalogue?.audience, available)
		device.hidden = !missing.length
		message.textContent = missing.map((kind) => devicePrompts[kind]).join(". ")
		play.host.hidden = Boolean(missing.length)
		screen.host.hidden = !missing.length
		const audience = page?.catalogue?.audience
		const wantsMidi =
			missing.some((kind) => kind === "midi" || kind === "bluetooth-midi") ||
			Boolean(audience?.worksWith?.includes("midi"))
		midi.host.hidden = !wantsMidi || Boolean(releaseMidi) || !navigator.requestMIDIAccess
	}
	const enumerate = async () => {
		try {
			media = (await navigator.mediaDevices?.enumerateDevices()) ?? []
		} catch {
			media = []
		}
		update()
	}
	for (const event of [EVENT_GAMEPAD_CONNECTED, EVENT_GAMEPAD_DISCONNECTED])
		{window.addEventListener(event, update, { signal: abort.signal })}
	sharedWebMidi.addEventListener(EVENT_DEVICE_LIST_CHANGED, update, { signal: abort.signal })
	navigator.mediaDevices?.addEventListener(EVENT_DEVICE_CHANGE, enumerate, {
		signal: abort.signal
	})
	const permittedMidi = async () => {
		try {
			const permission = await navigator.permissions?.query({
				name: "midi",
				sysex: true
			} as PermissionDescriptor)
			if (permission?.state === "granted" && !disposed) {
				const release = await sharedWebMidi.acquire()
				if (disposed) {release()}
				else {
					releaseMidi = release
					update()
				}
			}
		} catch {
			/* Permission probing is optional across browsers. */
		}
	}
	void permittedMidi()
	void enumerate()
	window.addEventListener(EVENT_KEY_DOWN, update, { signal: abort.signal })
	onDialogClose(
		dialog,
		() => {
			disposed = true
			abort.abort()
			releaseMidi?.()
		},
		{ once: true }
	)
	return {
		/** A failed preset load must not leave the player waiting on a disabled button. */
		setError(text = "We could not load this music. Check your connection and try again.") {
			if (disposed) {return}
			failed = true
			title.textContent = "Harmoneasy"
			description.hidden = true
			failure.textContent = text
			failure.hidden = false
			retry.host.hidden = false
			device.hidden = play.host.hidden = screen.host.hidden = midi.host.hidden = true
			retry.button.focus({ preventScroll: true })
		},
		setPreset(preset?: PresetPage) {
			if (failed) {return}
			page = preset
			title.textContent = preset?.name ?? "Harmoneasy"
			description.textContent =
				preset?.catalogue?.audience?.blurb ??
				preset?.description ??
				"Make music with a touch."
			play.button.disabled = false
			update()
		}
	}
}