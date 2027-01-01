import type IOChainManager from "audiobus/io/IO-chain-manager"
import type { PresetSetup } from "audiobus/io/preset-library"
import {
	EVENT_BLUR,
	EVENT_CLICK,
	EVENT_KEY_DOWN,
	EVENT_KEY_UP,
	EVENT_POINTER_CANCEL,
	EVENT_POINTER_DOWN,
	EVENT_POINTER_UP
} from "audiobus/events/event-constants"
import { createActionButton } from "audiobus/io/action-button"
import { createLoader } from "../../libs/loader"
import { getState } from "../../libs/state"
import {
	createPresetAudition,
	type AuditionNoteEvent,
	type AuditionState
} from "../../services/preset-audition"
import { auditionKeys, silentReason } from "../../services/preset-audition-phrase"
import { element } from "./dom"

/** A preset or setup that can be listened to. */
export interface Playable {
	id: string
	name: string
	/** Built only when asked for, as some setups are large. */
	getSetup(): PresetSetup | undefined
}

const SVG = "http://www.w3.org/2000/svg"
/** Seconds shown while someone plays the keys; the picture starts again after that, a phrase never does. */
const KEYS_WINDOW = 8
/** Fewest semitones shown, so that one repeated note does not fill the picture. */
const LEAST_RANGE = 16
/** How long a key sounds when it was activated without being held, as by a screen reader. */
const TAP_MS = 400

const volumePercent = () => {
	const volume = Number(getState("volume") ?? 50)
	return Number.isFinite(volume) ? Math.max(0, Math.min(100, volume)) : 50
}

/** The notes as they sound, left to right, so that the music can be seen as well as heard. */
function createNotePicture() {
	const svg = document.createElementNS(SVG, "svg")
	svg.setAttribute("class", "preset-notes")
	svg.setAttribute("preserveAspectRatio", "none")
	svg.setAttribute("aria-hidden", "true")
	const notes = document.createElementNS(SVG, "g")
	const head = document.createElementNS(SVG, "line")
	svg.append(notes, head)
	const sounding = new Map<number, { bar: SVGRectElement; from: number }>()
	let span = KEYS_WINDOW,
		loops = true,
		page = 0,
		low = Infinity,
		high = -Infinity

	const fit = () => {
		const middle = (low + high) / 2
		const range = Math.max(LEAST_RANGE, high - low + 4)
		const top = -(middle + range / 2)
		svg.setAttribute("viewBox", `0 ${top} ${span} ${range}`)
		head.setAttribute("y1", String(top))
		head.setAttribute("y2", String(top + range))
	}
	const clear = () => {
		notes.replaceChildren()
		sounding.clear()
	}
	const finish = (number: number, at: number) => {
		const note = sounding.get(number)
		if (note) {
			note.bar.setAttribute("width", String(Math.max(0.06, at - note.from)))
			sounding.delete(number)
		}
	}
	return {
		element: svg,
		reset(seconds: number) {
			clear()
			span = seconds || KEYS_WINDOW
			loops = !seconds
			page = 0
			low = 60
			high = 72
			head.setAttribute("x1", "0")
			head.setAttribute("x2", "0")
			fit()
		},
		note({ number, on, at }: AuditionNoteEvent) {
			this.move(at)
			const x = at - page * span
			finish(number, x)
			if (!on) {
				return
			}
			if (number < low || number > high) {
				low = Math.min(low, number)
				high = Math.max(high, number)
				fit()
			}
			const bar = document.createElementNS(SVG, "rect")
			bar.setAttribute("x", String(x))
			bar.setAttribute("y", String(-number - 0.4))
			bar.setAttribute("width", "0.06")
			bar.setAttribute("height", "0.8")
			notes.append(bar)
			sounding.set(number, { bar, from: x })
		},
		move(at: number) {
			if (loops && Math.floor(at / span) !== page) {
				page = Math.floor(at / span)
				clear()
			}
			const x = Math.min(span, at - page * span)
			head.setAttribute("x1", String(x))
			head.setAttribute("x2", String(x))
			for (const { bar, from } of sounding.values()) {
				bar.setAttribute("width", String(Math.max(0.06, x - from)))
			}
		}
	}
}

interface PresetPlayerOptions {
	manager?: IOChainManager
	/** Where the listen buttons are, so they can all show what is playing. */
	scope: ParentNode
	/** Listening to something also chooses it. */
	onListen(id: string): void
}

/**
 * Hearing presets before choosing one: a listen button for each row, and a player with the notes
 * as they sound and keys to try the preset with. Nothing sounds until a button or key is pressed.
 */
export function createPresetPlayer({ manager, scope, onListen }: PresetPlayerOptions) {
	const names = new Map<string, string>()
	/** Working out whether a preset can be heard means building it, so the answer is kept. */
	const silences = new Map<string, string>()
	let shown: Playable | undefined
	let frame = 0
	let picked = ""

	const picture = createNotePicture()
	const stage = element("div", "preset-stage")
	const idle = element("div", "preset-stage-idle")
	stage.append(idle, picture.element)
	const status = element("p", "preset-player-status")
	const controls = element("div", "preset-player-controls")
	const keys = element("div", "preset-keys")
	keys.setAttribute("role", "toolbar")
	const host = element("div", "preset-player")
	host.append(stage, controls, keys)
	/** What a screen reader is told; kept short, as the preset is sounding at the same time. */
	const live = element("p", "preset-player-live")
	live.setAttribute("role", "status")

	const audition = createPresetAudition({
		getVolume: () => volumePercent() / 100,
		session: manager,
		onChange: sync,
		onNote: (note) => picture.note(note)
	})

	const isOn = ({ id, phase }: AuditionState, item: string) =>
		id === item && (phase === "loading" || phase === "playing")

	function paintButton(control: HTMLButtonElement) {
		const id = control.dataset.listen!
		const name = names.get(id) ?? ""
		const { state } = audition
		const on = isOn(state, id)
		const phase = on ? state.phase : "idle"
		if (control.dataset.phase !== phase) {
			control.dataset.phase = phase
			control.style.removeProperty("--progress")
			control.setAttribute("aria-label", on ? `Stop ${name}` : `Listen to ${name}`)
			const label = control.querySelector(".preset-listen-label")
			if (label) {
				label.textContent = on ? "Stop" : "Listen"
			}
			control
				.querySelector(".preset-listen-icon")!
				.replaceChildren(...(phase === "loading" ? [createLoader()] : []))
		}
	}
	function paintStatus() {
		const { state } = audition
		const mine = !!shown && state.id === shown.id
		const silence = shown ? silenceOf(shown) : ""
		const volume = volumePercent()
		status.textContent =
			silence ||
			(mine && state.phase === "error"
				? state.message
				: mine && state.phase === "loading"
					? "Loading the sounds…"
					: !volume
						? "HarmonEasy’s volume is at 0, so turn it up to hear this."
						: manager?.transportRunning
							? "Your own music is muted while you listen."
							: "Hear a few bars, or play the keys.")
		status.toggleAttribute("data-error", mine && state.phase === "error")
	}
	function advance() {
		frame = 0
		const { state } = audition
		if (state.phase !== "playing" && state.phase !== "keys") {
			return
		}
		picture.move(audition.elapsed)
		if (state.phase === "playing") {
			for (const control of scope.querySelectorAll<HTMLElement>(
				'.preset-listen[data-phase="playing"]'
			)) {
				control.style.setProperty("--progress", String(audition.progress))
			}
		}
		frame = requestAnimationFrame(advance)
	}
	function sync(state: AuditionState) {
		for (const control of scope.querySelectorAll<HTMLButtonElement>(".preset-listen")) {
			paintButton(control)
		}
		const sounding = state.phase === "playing" || state.phase === "keys"
		if (sounding) {
			picture.reset(state.duration)
			if (!frame) {
				frame = requestAnimationFrame(advance)
			}
		}
		paintStage()
		paintStatus()
		const name = names.get(state.id) ?? ""
		live.textContent =
			state.phase === "error"
				? state.message
				: state.phase === "loading"
					? `Loading ${name}…`
					: state.phase === "playing"
						? `Playing ${name}`
						: ""
		live.toggleAttribute("data-error", state.phase === "error")
	}
	/** The notes stay on show after the phrase ends, until another preset is chosen. */
	function paintStage() {
		const { id, phase } = audition.state
		if (phase === "playing" || phase === "keys") {
			picked = id
		} else if (phase === "loading" || phase === "error") {
			picked = ""
		}
		const notes = !!shown && picked === shown.id
		stage.toggleAttribute("data-notes", notes)
	}
	function silenceOf(item: Playable) {
		let silence = silences.get(item.id)
		if (silence === undefined) {
			try {
				silence = silentReason(item.getSetup())
			} catch {
				silence = "This preset could not be opened."
			}
			silences.set(item.id, silence)
		}
		return silence
	}
	const toggle = (item: Playable) => {
		if (isOn(audition.state, item.id)) {
			void audition.stop()
			return
		}
		// Started first, while the browser still counts this as the person's own action.
		const listening = audition.listen(item.id, () => item.getSetup())
		onListen(item.id)
		void listening
	}

	function renderKeys(item: Playable) {
		keys.setAttribute("aria-label", `Keys to try ${item.name} with`)
		const setup = item.getSetup()
		const notes = setup ? auditionKeys(setup) : []
		keys.replaceChildren(
			...notes.map(({ number, name }, index) => {
				const key = element("button", "preset-key", name)
				key.type = "button"
				key.tabIndex = index ? -1 : 0
				const press = () => {
					key.dataset.held = ""
					void audition.press(item.id, () => item.getSetup(), number)
				}
				const release = () => {
					if ("held" in key.dataset) {
						delete key.dataset.held
						audition.let(number)
					}
				}
				key.addEventListener(EVENT_POINTER_DOWN, (event) => {
					if (event.button === 0) {
						key.setPointerCapture?.(event.pointerId)
						press()
					}
				})
				for (const type of [EVENT_POINTER_UP, EVENT_POINTER_CANCEL, EVENT_BLUR]) {
					key.addEventListener(type, release)
				}
				key.addEventListener(EVENT_KEY_DOWN, (event) => {
					if (event.key !== " " && event.key !== "Enter") {
						return
					}
					// Held like a piano key, rather than repeating as a button would.
					event.preventDefault()
					if (!event.repeat) {
						press()
					}
				})
				key.addEventListener(EVENT_KEY_UP, (event) => {
					if (event.key === " " || event.key === "Enter") {
						event.preventDefault()
						release()
					}
				})
				// Assistive technology activates a button without a pointer or a key.
				key.addEventListener(EVENT_CLICK, (event) => {
					if (event.detail === 0 && !("held" in key.dataset)) {
						press()
						setTimeout(release, TAP_MS)
					}
				})
				return key
			})
		)
	}
	keys.addEventListener(EVENT_KEY_DOWN, (event) => {
		const all = [...keys.querySelectorAll<HTMLButtonElement>(".preset-key")].filter(
			(key) => getComputedStyle(key).display !== "none"
		)
		const from = all.indexOf(event.target as HTMLButtonElement)
		const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: all.length - 1 }[
			event.key
		]
		if (from < 0 || to === undefined) {
			return
		}
		event.preventDefault()
		const next = all[(to + all.length) % all.length]
		all.forEach((key) => (key.tabIndex = key === next ? 0 : -1))
		next.focus()
	})

	/** A button that plays or stops one preset, or a quiet mark when it has nothing to play. */
	function listenButton(item: Playable, withLabel = false) {
		names.set(item.id, item.name)
		if (silenceOf(item)) {
			const mark = element("span", "preset-silent")
			mark.title = "No sound to hear"
			mark.append(element("span", "sr-only", "No sound to hear"))
			return mark
		}
		const { host: wrapper, button: control } = createActionButton("")
		wrapper.classList.add("preset-listen-host")
		control.className = "preset-listen"
		control.dataset.listen = item.id
		const mark = element("span", "preset-listen-icon")
		mark.setAttribute("aria-hidden", "true")
		control.append(mark)
		if (withLabel) {
			control.classList.add("preset-listen-wide")
			control.append(element("span", "preset-listen-label"))
		}
		control.onclick = () => toggle(item)
		paintButton(control)
		return wrapper
	}

	return {
		/** The player for the chosen preset. */
		element: host,
		live,
		listenButton,
		/** Show a preset in the player, with its artwork to look at until it is heard. */
		show(item: Playable, artwork: Element) {
			names.set(item.id, item.name)
			const { state } = audition
			if (state.id !== item.id && state.phase !== "idle") {
				void audition.stop()
			}
			const changed = shown?.id !== item.id
			shown = item
			idle.replaceChildren(artwork)
			const silent = silenceOf(item) !== ""
			if (changed) {
				controls.replaceChildren(...(silent ? [] : [listenButton(item, true)]), status)
				keys.hidden = silent
				if (silent) {
					keys.replaceChildren()
				} else {
					renderKeys(item)
				}
			}
			paintStage()
			paintStatus()
		},
		/** Forget what is known about presets that may have been edited. */
		forget() {
			silences.clear()
			names.clear()
			shown = undefined
		},
		stop: () => void audition.stop(),
		destroy() {
			cancelAnimationFrame(frame)
			frame = 0
			void audition.destroy()
		}
	}
}