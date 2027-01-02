import {
	detectImportFile,
	FILE_IMPORT_FORMATS,
	IMPORT_FILE_ACCEPT,
	importFormatByName,
	playsAudioFiles,
	type DetectedImportFile,
	type ImportFormat
} from "audiobus/importers/file-import"
import {
	EVENT_CLICK,
	EVENT_CHANGE,
	EVENT_ABORT,
	EVENT_DRAG_OVER,
	EVENT_DRAG_LEAVE,
	EVENT_DROP
} from "audiobus/events/event-constants"

import { MAX_AUDIO_LOOP_BYTES } from "audiobus/io/media/audio-limits"
import {
	closeDialog,
	createDialogGadget,
	isDialogOpen,
	onDialogClose,
	openDialog
} from "control-surface/dialog"

type ImportKind = ImportFormat["kind"]

/** Where each kind of file lands, shown before and after files are chosen. */
const DESTINATIONS: Record<ImportKind, { title: string; summary: string; limit: string }> = {
	notes: {
		title: "Playable notes",
		summary:
			"MIDI, scores, tabs, tracker modules and DAW or vocal projects become a song you can play through your instruments.",
		limit: "Up to 64 MB"
	},
	audio: {
		title: "Loop Player",
		summary: "Audio clips load into a Loop Player that follows the transport.",
		limit: "Up to 64 MB"
	},
	arrangement: {
		title: "Timeline",
		summary:
			"ACID and REAPER projects and DJ mixes play as a whole. An .acd or .rpp holds no audio, so choose the files it uses with it.",
		limit: "Any size"
	},
	bundle: {
		title: "MIDI inputs / WAM2 instruments",
		summary: "Bundles add Web Audio Module instruments or MIDI inputs to the graph.",
		limit: "Up to 64 MB"
	},
	lyrics: {
		title: "Lyrics for the song",
		summary:
			"LRC, SRT, WebVTT and plain text lyrics are sung with the MIDI file chosen with them, or the song already in the chain, and shown by a Lyrics output. Plain text is sung a syllable a melody note.",
		limit: "Up to 64 MB"
	},
	soundfont: {
		title: "Rompler soundfont",
		summary: "SoundFonts are read in place by a new Rompler instrument.",
		limit: "Up to 1 GB"
	}
}

/** Notes on what each project format brings across, shown with the supported types. */
const PROJECT_LIMITS = [
	"Vocal projects load note pitches and timing.",
	"LMMS imports song-level piano-roll patterns at a fixed tempo.",
	"MuseScore loads written notes without expanding repeats or ornaments.",
	"REAPER loads audio items into a Timeline and embedded MIDI as notes; effects and sends are not imported. Glue slip-edited MIDI and crop it to its active take first.",
	"ACID projects load audio clips, envelopes and tempo changes; plugins and MIDI tracks are not imported.",
	"Audio tracks, plugins and effects in other projects are not imported."
]

const formatBytes = (bytes: number): string =>
	bytes < 1024
		? `${bytes} B`
		: bytes < 1024 * 1024
			? `${Math.round(bytes / 1024)} KB`
			: `${(bytes / (1024 * 1024)).toFixed(1)} MB`

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

/** Preview detected file types, then use the same automatic loader as file drops. */
export function installImportMenu(
	root: Document,
	trigger: HTMLElement,
	receive: (file: File) => void,
	signal: AbortSignal
): HTMLElement {
	const make = <K extends keyof HTMLElementTagNameMap>(
		tag: K,
		className?: string,
		text?: string
	): HTMLElementTagNameMap[K] => {
		const element = root.createElement(tag)
		if (className) {
			element.className = className
		}
		if (text !== undefined) {
			element.textContent = text
		}
		return element
	}

	const { host: dialog, content } = createDialogGadget({
		title: "Import files",
		id: "import-file-dialog"
	})
	dialog.dataset.importMenu = ""
	const description = root.createElement("ui-dialog-description")
	description.className = "file-dialog-lede"
	description.textContent =
		"Bring in music, audio loops, instruments and soundfonts. Each file is checked by its contents, so it loads in the right place even if it has been renamed."

	// Drop zone: the whole dialog accepts drops, this panel shows where and how.
	const input = make("input")
	input.type = "file"
	input.multiple = true
	input.accept = IMPORT_FILE_ACCEPT
	input.hidden = true
	input.setAttribute("aria-label", "Choose music, audio or instrument files")
	const browse = make("button", "primary", "Choose files…")
	browse.type = "button"
	browse.autofocus = true
	const zone = make("div", "import-drop")
	zone.append(
		make("p", "import-drop-title", "Drop files here"),
		make("p", "import-drop-hint", "or pick one or more from your device"),
		browse,
		input
	)

	// Selected files with what was detected and where each will go.
	const queue = make("section", "import-queue")
	queue.setAttribute("aria-labelledby", "import-queue-title")
	queue.hidden = true
	const queueTitle = make("h3", undefined, "Selected files")
	queueTitle.id = "import-queue-title"
	const list = make("ul", "import-files")
	list.setAttribute("aria-label", "Detected file types")
	queue.append(queueTitle, list)

	// Destinations, so people know what will happen before choosing anything.
	const guide = make("section", "import-destinations")
	guide.setAttribute("aria-labelledby", "import-destinations-title")
	const guideTitle = make("h3", undefined, "Where files go")
	guideTitle.id = "import-destinations-title"
	const cards = make("ul")
	for (const [kind, destination] of Object.entries(DESTINATIONS) as [
		ImportKind,
		(typeof DESTINATIONS)[ImportKind]
	][]) {
		const card = make("li")
		card.dataset.kind = kind
		const examples = FILE_IMPORT_FORMATS.filter((format) => format.kind === kind)
			.flatMap((format) => format.extensions)
			.slice(0, 6)
			.map((extension) => `.${extension}`)
			.join(" ")
		card.append(
			make("strong", undefined, destination.title),
			make("p", undefined, destination.summary),
			make("p", "import-destination-meta", `${destination.limit} · ${examples}`)
		)
		cards.append(card)
	}
	guide.append(guideTitle, cards)

	// Every registered format, grouped by destination.
	const details = make("details", "import-formats"),
		summary = make(
			"summary",
			undefined,
			`Supported file types (${FILE_IMPORT_FORMATS.length} formats)`
		),
		formats = make("dl")
	for (const [kind, destination] of Object.entries(DESTINATIONS) as [
		ImportKind,
		(typeof DESTINATIONS)[ImportKind]
	][]) {
		formats.append(make("dt", "import-formats-group", destination.title))
		for (const format of FILE_IMPORT_FORMATS.filter((entry) => entry.kind === kind)) {
			const extensions = make("dd")
			for (const extension of format.extensions) {
				extensions.append(make("code", undefined, `.${extension}`))
			}
			formats.append(make("dt", undefined, format.label), extensions)
		}
	}
	const scope = make("ul", "import-formats-notes")
	scope.setAttribute("aria-label", "What projects bring across")
	for (const note of PROJECT_LIMITS) {
		scope.append(make("li", undefined, note))
	}
	details.append(summary, formats, scope)

	const footer = make("footer", "file-dialog-footer"),
		status = make("p", "file-dialog-status", "No files selected."),
		cancel = make("button", "secondary", "Cancel"),
		load = make("button", "primary", "Import files")
	status.setAttribute("role", "status")
	cancel.type = "button"
	load.type = "button"
	load.disabled = true
	footer.slot = "footer"
	footer.append(status, cancel, load)

	content.append(description, zone, queue, guide, details, footer)
	root.body.append(dialog)

	let generation = 0
	let ready: File[] = []
	let total = 0
	const updateSummary = () => {
		load.disabled = ready.length === 0
		load.textContent = ready.length === 1 ? "Import file" : "Import files"
		queue.hidden = list.childElementCount === 0
		status.textContent = total
			? `${ready.length} of ${plural(total, "file")} ready to import.`
			: "No files selected."
	}
	const reset = () => {
		generation++
		ready = []
		total = 0
		list.replaceChildren()
		updateSummary()
	}
	const describe = (
		file: File,
		detected?: DetectedImportFile,
		error?: unknown,
		title = detected && DESTINATIONS[detected.format.kind].title
	) => {
		const row = make("li")
		row.dataset.state = error ? "error" : "ready"
		const name = make("span", "import-file-name", file.name)
		name.title = file.name
		const result = make("span", "import-file-result")
		if (error) {
			result.textContent = error instanceof Error ? error.message : String(error)
		} else {
			const kind = detected!.format.kind
			row.dataset.kind = kind
			result.textContent = `${detected!.format.label} → ${title}`
		}
		// Screen readers hear the whole row as one sentence.
		const sentence = make("span", "sr-only", ": ")
		const remove = make("button", "btn-close close-icon")
		remove.type = "button"
		remove.setAttribute("aria-label", `Remove ${file.name}`)
		remove.addEventListener(
			EVENT_CLICK,
			() => {
				const next = row.nextElementSibling ?? row.previousElementSibling
				row.remove()
				ready = ready.filter((entry) => entry !== file)
				total--
				updateSummary()
				;((next?.querySelector("button") as HTMLElement | null) ?? browse).focus()
			},
			{ signal }
		)
		row.append(name, sentence, result, make("span", "import-file-size", formatBytes(file.size)))
		row.append(remove)
		return row
	}
	const classify = async (files: File[]) => {
		reset()
		const request = generation
		total = files.length
		status.textContent = files.length ? "Detecting file types…" : "No files selected."
		const project = files.some((file) => playsAudioFiles(file.name))
		for (const file of files) {
			let detected: DetectedImportFile | undefined, error: unknown
			const named = importFormatByName(file.name)
			// Audio chosen with a project belongs to it, and may be longer than a loop
			const supplied = project && named?.kind === "audio"
			try {
				detected = supplied ? { format: named } : await detectImportFile(file)
				if (
					!supplied &&
					detected.format.kind === "audio" &&
					file.size > MAX_AUDIO_LOOP_BYTES
				) {
					throw new Error("Audio loops must be at most 64 MB")
				}
			} catch (reason) {
				error = reason
			}
			if (request !== generation || signal.aborted) {
				return
			}
			list.append(
				describe(
					file,
					detected,
					error,
					supplied ? DESTINATIONS.arrangement.title : undefined
				)
			)
			if (!error) {
				ready.push(file)
			}
			queue.hidden = false
		}
		if (request !== generation || signal.aborted) {
			return
		}
		updateSummary()
	}
	trigger.addEventListener(
		EVENT_CLICK,
		() => {
			openDialog(dialog)
		},
		{ signal }
	)
	browse.addEventListener(EVENT_CLICK, () => input.click(), { signal })
	cancel.addEventListener(EVENT_CLICK, () => closeDialog(dialog), { signal })
	input.addEventListener(
		EVENT_CHANGE,
		() => {
			const files = Array.from(input.files ?? [])
			input.value = ""
			void classify(files)
		},
		{ signal }
	)
	dialog.addEventListener(
		EVENT_DRAG_OVER,
		(event) => {
			event.preventDefault()
			event.stopPropagation()
			dialog.dataset.dragging = ""
		},
		{ signal }
	)
	dialog.addEventListener(
		EVENT_DRAG_LEAVE,
		(event) => {
			// Moving between children fires dragleave too; only clear when leaving the dialog.
			if (!dialog.contains(event.relatedTarget as Node | null)) {
				delete dialog.dataset.dragging
			}
		},
		{ signal }
	)
	dialog.addEventListener(
		EVENT_DROP,
		(event) => {
			event.preventDefault()
			event.stopPropagation()
			delete dialog.dataset.dragging
			void classify(Array.from(event.dataTransfer?.files ?? []))
		},
		{ signal }
	)
	load.addEventListener(
		EVENT_CLICK,
		() => {
			if (load.disabled) {
				return
			}
			const selected = ready.slice()
			closeDialog(dialog)
			selected.forEach((file) => receive(file))
		},
		{ signal }
	)
	const stopListening = onDialogClose(dialog, () => {
		delete dialog.dataset.dragging
		reset()
	})
	signal.addEventListener(
		EVENT_ABORT,
		() => {
			generation++
			stopListening()
			if (isDialogOpen(dialog)) {
				closeDialog(dialog)
			}
			dialog.remove()
		},
		{ once: true }
	)
	return dialog
}