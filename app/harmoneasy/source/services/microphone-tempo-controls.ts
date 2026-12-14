import { EVENT_CHANGE, EVENT_CLICK, EVENT_KEY_DOWN } from "audiobus/events/event-constants"
import { chooseOption, type SelectGadget } from "../libs/gadget-controls"
import { element, selectField } from "./music-tools-dom"

export function mountMicrophoneTempoControls(
	host: HTMLDetailsElement,
	setTempo: (bpm: number) => void,
	setThreshold: (threshold: number) => void,
	restartListening: () => Promise<void>
) {
	const summary = element("summary", "Microphone setup")
	const status = element("output", "Starting microphone…")
	status.setAttribute("role", "status")
	status.setAttribute("aria-live", "polite")
	summary.append(status)
	const panel = element("div")
	panel.className = "microphone-tempo-panel"
	panel.append(element("strong", "Let your rhythm set the tempo"))
	const steps = element("ol")
	steps.append(
		element("li", "Set a starting tempo: tap the button below in time, or use the BPM slider."),
		element(
			"li",
			"Clap or play a steady beat near your microphone. Tempo follows gradually and stays steady during silence."
		)
	)
	const tap = element("button", "Tap starting tempo")
	tap.type = "button"
	const tapStatus = element("output", "Tap at least 4 times, once per beat.")
	tapStatus.id = "microphone-tap-status"
	tap.setAttribute("aria-describedby", tapStatus.id)
	tapStatus.setAttribute("role", "status")
	let taps: number[] = []
	tap.addEventListener(EVENT_CLICK, () => {
		const now = performance.now()
		const previous = taps.at(-1)
		if (previous !== undefined && now - previous > 3000) {
			taps = []
		}
		taps.push(now)
		if (taps.length > 8) {
			taps.shift()
		}
		if (taps.length < 4) {
			tapStatus.textContent = `${taps.length} of 4 taps — keep tapping`
			return
		}
		const bpm = (60000 * (taps.length - 1)) / (now - taps[0])
		if (bpm >= 20 && bpm <= 300) {
			setTempo(bpm)
			tapStatus.textContent = `Starting tempo: ${Math.round(bpm)} BPM. Now clap or play your beat.`
		} else {
			taps = []
			tapStatus.textContent = "Tap at a steady pace between 20 and 300 BPM."
		}
	})
	panel.append(steps, tap, tapStatus)
	const sensitivity = selectField(
		panel,
		"Beat detection",
		[
			{ name: "Quieter hits · more sensitive", value: "1.2" },
			{ name: "Normal hits · balanced", value: "2.5" },
			{ name: "Louder hits · ignore more noise", value: "5" }
		],
		"2.5"
	)
	const hint = element(
		"p",
		"Missing beats? Choose quieter hits. Picking up background noise? Choose louder hits. Use headphones so the microphone does not follow the app’s speakers."
	)
	hint.id = "microphone-detection-help"
	sensitivity.setAttribute("aria-describedby", hint.id)
	sensitivity.addEventListener(EVENT_CHANGE, () => setThreshold(Number(sensitivity.value)))
	const restart = element("button", "Restart listening")
	restart.type = "button"
	restart.addEventListener(EVENT_CLICK, async () => {
		restart.disabled = true
		try {
			await restartListening()
		} catch (error) {
			status.textContent = error instanceof Error ? error.message : String(error)
		} finally {
			restart.disabled = false
		}
	})
	const stop = element("button", "Stop following microphone")
	stop.type = "button"
	stop.addEventListener(EVENT_CLICK, () => {
		const source = document.getElementById("clock-source") as SelectGadget | null
		if (source && !source.hasAttribute("disabled")) {
			chooseOption(source, "internal")
			source.focus()
		}
	})
	const close = element("button", "Done")
	close.type = "button"
	const closePanel = () => {
		host.open = false
		summary.focus()
	}
	close.addEventListener(EVENT_CLICK, closePanel)
	host.addEventListener(EVENT_KEY_DOWN, (event) => {
		if (event.key === "Escape" && host.open) {
			event.preventDefault()
			event.stopPropagation()
			closePanel()
		}
	})
	const actions = element("div")
	actions.className = "microphone-tempo-actions"
	actions.append(restart, stop, close)
	panel.append(hint, actions)
	host.append(summary, panel)
	return {
		status(message: string) {
			if (status.textContent !== message) {
				status.textContent = message
			}
		},
		reset() {
			taps = []
			tapStatus.textContent = "Tap at least 4 times, once per beat."
			status.textContent = "Starting microphone…"
			host.open = true
		}
	}
}