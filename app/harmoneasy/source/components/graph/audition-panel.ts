import {
	EVENT_CLICK,
	EVENT_CONFIGURATION_CHANGED,
	EVENT_POINTER_CANCEL,
	EVENT_POINTER_DOWN,
	EVENT_POINTER_LEAVE,
	EVENT_POINTER_UP,
	INPUT_EVENT
} from "audiobus/events/event-constants"
import { NOTE_OFF, NOTE_ON } from "audiobus/commands/commands"
import { musicalCommand } from "audiobus/io/event-clip"
import { noteNumberToName } from "audiobus/conversion/note-to-name"
import type IOChain from "audiobus/io/IO-chain"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import { announceLive } from "../../libs/dialog-utils"
import type { ChainUIContext } from "./chain-ui-context"
import { mountDeviceGui } from "./device-gui-views"
import { createGlobalSwitch } from "./global-setting"
import { element, button } from "./dom"

export type AuditionKind = "input" | "output" | "effect" | "transformer"

export interface AuditionOptions {
	kind: AuditionKind
	name: string
	description?: string
	/** The device or transformer being tried */
	candidate: any
	/** Put the candidate into the audition chain (a copy of the current chain) */
	place(chain: IOChain): void
	/** Omit for swaps: a replacement keeps the replaced item's global setting */
	global?: boolean
	onGlobalChange(global: boolean): void
	commitLabel: string
	/** Add the candidate, as configured, to the real chain */
	onCommit(): Promise<void> | void
	onBack(): void
}

/** One octave from middle C, for trying outputs, effects and transformers */
const TEST_NOTES = [60, 62, 64, 65, 67, 69, 71, 72]
const PHRASE = [60, 64, 67, 72, 67, 64, 60]
const NOTE_LENGTH = 350
const PHRASE_STEP = 220

/**
 * Try a device or transformer before adding it. It plays in a copy of the
 * current chain (the chain itself is muted meanwhile), shows its full controls,
 * and is added exactly as configured.
 */
export function createAuditionPanel(
	{ chain, chainId, manager }: ChainUIContext,
	options: AuditionOptions
) {
	const { kind, name, candidate } = options
	const audition = manager.beginAudition(chainId, options.place)
	const abort = new AbortController()
	const timers = new Set<ReturnType<typeof setTimeout>>()
	/** Note-ons sent per note; each needs its own note-off */
	const sounding = new Map<number, number>()
	let connecting: Promise<void> | undefined
	let destroyed = false
	let releaseGui = () => {}

	const panel = element("section", "audition-panel nodrag nopan nowheel")
	panel.setAttribute("aria-label", `Try ${name}`)
	const heading = element("h3", "audition-title", `Trying ${name}`)
	heading.tabIndex = -1
	const status = element(
		"p",
		"audition-status",
		`Playing through a copy of ${chain.options.name ?? "this chain"}. The chain is muted until you add ${name} or go back.`
	)
	status.setAttribute("role", "status")
	panel.append(heading)
	if (options.description) {
		panel.append(element("p", "audition-description", options.description))
	}
	panel.append(status)

	const send = async (commands: IAudioCommand[]) => {
		if (destroyed || audition.isDestroyed) {
			return
		}
		if (manager.transportRunning) {
			// Scheduled like played notes, so delays, quantise and grooves are heard.
			for (const command of commands) {
				await audition.addCommandToQueue(command)
			}
			return
		}
		const transformed = await audition.transformerManager.transform(commands, audition.timer)
		if (!destroyed && !audition.isDestroyed) {
			await audition.triggerAudioCommandsOnDevice(transformed)
		}
	}
	const note = (number: number, on: boolean) => {
		const count = sounding.get(number) ?? 0
		if (!on && !count) {
			return
		}
		sounding.set(number, count + (on ? 1 : -1))
		void manager.audioContext?.resume()
		const now = audition.timer.now
		void send([
			musicalCommand({
				type: on ? NOTE_ON : NOTE_OFF,
				number,
				value: number,
				velocity: on ? 90 : 0,
				channel: 1,
				startAt: now,
				time: now,
				from: "audition"
			})
		]).catch((error) => announceLive(`Could not play ${name}: ${String(error)}`, "assertive"))
	}
	const later = (action: () => void, delay: number) => {
		const timer = setTimeout(() => {
			timers.delete(timer)
			action()
		}, delay)
		timers.add(timer)
	}
	const tap = (number: number, at = 0) => {
		later(() => note(number, true), at)
		later(() => note(number, false), at + NOTE_LENGTH)
	}

	if (kind === "input") {
		const heard = element("p", "audition-heard", `Play ${name} to hear it through this chain.`)
		heard.setAttribute("aria-live", "polite")
		audition.addEventListener(
			INPUT_EVENT,
			(event) => {
				const command = (event as Event & { command?: IAudioCommand }).command
				if (command?.type === NOTE_ON) {
					heard.textContent = `Receiving: ${noteNumberToName(command.number)}`
				}
			},
			{ signal: abort.signal }
		)
		panel.append(heard)
	} else {
		const keys = element("div", "audition-keys")
		keys.setAttribute("role", "group")
		keys.setAttribute("aria-label", "Test notes")
		for (const number of TEST_NOTES) {
			const label = noteNumberToName(number)
			const key = button(label, () => {}, "audition-key")
			key.setAttribute("aria-label", `Play ${label}`)
			key.addEventListener(
				EVENT_POINTER_DOWN,
				(event) => {
					key.setPointerCapture?.(event.pointerId)
					note(number, true)
				},
				{ signal: abort.signal }
			)
			for (const type of [EVENT_POINTER_UP, EVENT_POINTER_CANCEL, EVENT_POINTER_LEAVE]) {
				key.addEventListener(type, () => note(number, false), { signal: abort.signal })
			}
			// Keyboard activation has no pointer: play a short note.
			key.addEventListener(
				EVENT_CLICK,
				(event) => {
					if (event.detail === 0) {
						tap(number)
					}
				},
				{ signal: abort.signal }
			)
			keys.append(key)
		}
		const phrase = button(
			"Play test phrase",
			() => PHRASE.forEach((number, index) => tap(number, index * PHRASE_STEP)),
			"audition-phrase"
		)
		panel.append(keys, phrase)
	}

	const connectable =
		kind !== "transformer" &&
		candidate.requiresConnectionControl !== false &&
		typeof candidate.connect === "function"
	if (connectable) {
		const connection = button("", () => void toggleConnection(), "audition-connect")
		const label = () => {
			connection.textContent = candidate.isConnected ? "Disconnect" : "Connect"
			connection.setAttribute(
				"aria-label",
				`${candidate.isConnected ? "Disconnect" : "Connect"} ${name}`
			)
		}
		const toggleConnection = async () => {
			if (connecting) {
				return
			}
			connection.disabled = true
			connecting = (async () => {
				try {
					if (candidate.isConnected) {
						await candidate.disconnect?.()
					} else {
						await candidate.connect()
					}
					if (!destroyed) {
						announceLive(
							`${name} ${candidate.isConnected ? "connected" : "disconnected"}.`
						)
					}
				} catch (error) {
					if (!destroyed) {
						announceLive(`Could not connect ${name}: ${String(error)}`, "assertive")
					}
				}
			})()
			await connecting
			connecting = undefined
			if (!destroyed) {
				connection.disabled = false
				candidate.dispatchEvent?.(new Event(EVENT_CONFIGURATION_CHANGED))
				label()
			}
		}
		label()
		panel.append(connection)
	}

	const controls = element("div", "audition-controls")
	controls.setAttribute("role", "group")
	controls.setAttribute("aria-label", `${name} settings`)
	if (candidate.createGui) {
		releaseGui = mountDeviceGui(candidate, controls, true)
	} else {
		controls.textContent = `${name} has no settings to adjust.`
	}
	panel.append(controls)

	if (options.global !== undefined) {
		panel.append(createGlobalSwitch(options.global, options.onGlobalChange).element)
	}

	const actions = element("div", "audition-actions")
	const back = button("Back to list", () => options.onBack(), "audition-back")
	const commit = button(options.commitLabel, () => void add(), "cta audition-commit")
	const add = async () => {
		commit.disabled = true
		try {
			await options.onCommit()
		} catch (error) {
			commit.disabled = false
			announceLive(String(error), "assertive")
		}
	}
	actions.append(back, commit)
	panel.append(actions)
	queueMicrotask(() => heading.focus())

	return {
		element: panel,
		/** Settles once any connect or disconnect in progress has finished */
		settled: () => connecting ?? Promise.resolve(),
		/** End the audition; the caller then adds or discards the candidate. */
		destroy() {
			if (destroyed) {
				return
			}
			destroyed = true
			abort.abort()
			timers.forEach(clearTimeout)
			timers.clear()
			// Ending the audition sends all-notes-off to every output it played.
			sounding.clear()
			releaseGui()
			if (manager.auditionChain === audition) {
				manager.endAudition()
			}
			panel.remove()
		}
	}
}