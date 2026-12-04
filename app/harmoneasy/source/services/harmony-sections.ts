import type IOChainManager from "audiobus/io/IO-chain-manager"
import { NOTE_NAMES, inferHarmony, parseSections } from "audiobus/io/harmony"
import { parseProgression, sectionStep } from "audiobus/io/music-tools"
import { gadgetSwitch } from "audiobus/io/device-controls"
import { INPUT_EVENT, NOTE_ON } from "audiobus/commands/commands"
import {
	EVENT_CHANGE,
	EVENT_HARMONY_SETTINGS_CHANGED,
	EVENT_WORKSPACE_RESTORED
} from "audiobus/events/event-constants"
import { action, download, element, section } from "./music-tools-dom"
import { mountChordEditor } from "./composition-tools"

/** The session's one chord timeline, with key detection from the notes played into `getChainIds`. */
export function mountSessionProgression(
	host: HTMLElement,
	manager: IOChainManager,
	getChainIds: () => string[],
	status: HTMLElement
) {
	const abort = new AbortController()
	const editor = mountChordEditor(host, manager, status)
	editor.refresh()
	const saved = action(
		"Add saved sketchpad sections to the progression",
		() => {
			const state = manager.musicTools
			state.progression = parseProgression([
				...state.progression,
				...state.sections.map(sectionStep)
			])
			state.sections = []
			manager.setMusicTools(state)
			status.textContent = "Sketchpad sections added to the end of the progression"
		},
		status
	)
	const earlier = action(
		"Add this project's earlier chords to the progression",
		() => {
			const state = manager.musicTools
			state.progression = parseProgression([
				...state.progression,
				...(state.earlierProgression ?? [])
			])
			delete state.earlierProgression
			manager.setMusicTools(state)
			status.textContent = "Earlier chords added to the end of the progression"
		},
		status
	)
	host.append(saved, earlier)
	const refresh = () => {
		earlier.hidden = !manager.musicTools.earlierProgression
		saved.hidden = !manager.musicTools.sections.length
	}
	for (const event of [EVENT_HARMONY_SETTINGS_CHANGED, EVENT_WORKSPACE_RESTORED]) {
		manager.addEventListener(event, refresh, { signal: abort.signal })
	}
	refresh()

	const append = (steps: unknown[]) => {
		const state = manager.musicTools
		state.progression = parseProgression([...state.progression, ...steps])
		manager.setMusicTools(state)
		editor.refresh()
	}
	const file = element("input")
	file.type = "file"
	file.accept = ".json"
	file.hidden = true
	file.addEventListener(
		EVENT_CHANGE,
		async () => {
			try {
				const chosen = file.files?.[0]
				if (!chosen) {
					return
				}
				if (chosen.size > 131072) {
					throw new Error("The file exceeds 128 KB")
				}
				const data = JSON.parse(await chosen.text())
				if (data.version !== 1) {
					throw new Error("Unsupported progression file")
				}
				// Sketchpad files hold sections; progression files hold chords.
				append(
					data.sections ? parseSections(data.sections).map(sectionStep) : data.progression
				)
				status.textContent = "Imported chords added to the end of the progression"
			} catch (error) {
				status.textContent = error instanceof Error ? error.message : String(error)
			}
			file.value = ""
		},
		{ signal: abort.signal }
	)
	host.append(
		action(
			"Add the current key and chord",
			() => {
				const { harmony } = manager
				const root = harmony.chordRoot ?? harmony.root
				append([
					{
						name: NOTE_NAMES[root],
						root,
						mask: harmony.chord,
						scale: harmony.scale,
						key: harmony.root,
						beats: 4
					}
				])
			},
			status
		),
		action(
			"Export progression",
			() =>
				download(
					JSON.stringify({ version: 1, progression: manager.musicTools.progression }),
					"harmony-progression.json",
					"application/json"
				),
			status
		),
		action("Import progression or sketchpad", () => file.click(), status),
		file
	)

	const detect = section(host, "Detect the key from playing")
	detect.append(
		element(
			"p",
			"Play notes into this chain. Candidate keys are suggestions; choose one to adopt it."
		)
	)
	let listening = false
	let notes: Array<{ number: number; velocity: number }> = []
	let timer: ReturnType<typeof setTimeout> | undefined
	const candidates = element("div")
	const listen = gadgetSwitch("Collect notes", false, (checked) => {
		listening = checked
	})
	detect.append(
		listen.host,
		action(
			"Clear evidence",
			() => {
				notes = []
				candidates.replaceChildren()
			},
			status
		),
		candidates
	)
	manager.addEventListener(
		INPUT_EVENT,
		(event) => {
			const { command, chainId } = (event as CustomEvent).detail
			if (
				!listening ||
				!getChainIds().includes(chainId) ||
				command.type !== NOTE_ON ||
				command.velocity <= 0
			) {
				return
			}
			notes = [...notes.slice(-127), { number: command.number, velocity: command.velocity }]
			timer ??= setTimeout(() => {
				timer = undefined
				candidates.replaceChildren(
					...inferHarmony(notes).map((candidate) =>
						action(
							`${candidate.name} · ${Math.round(candidate.coverage * 100)}% of evidence in scale`,
							() => manager.setHarmony(candidate),
							status
						)
					)
				)
			}, 200)
		},
		{ signal: abort.signal }
	)
	return {
		destroy() {
			abort.abort()
			clearTimeout(timer)
			editor.destroy()
		}
	}
}