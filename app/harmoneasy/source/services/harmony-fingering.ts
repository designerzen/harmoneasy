import type IOChainManager from "audiobus/io/IO-chain-manager"
import { NOTE_NAMES } from "audiobus/io/harmony"
import { element, onChange, section, action } from "./music-tools-dom"
import { remember, selectField, type SettingStore } from "./gadget-fields"
import {
	pianoScaleFingering,
	guitarChordFingerings,
	guitarFingeringNotes
} from "./instrument-fingering"

function noteName(note: number) {
	return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`
}

function table(caption: string, headings: string[], rows: string[][]) {
	const grid = element("table")
	grid.append(element("caption", caption))
	const head = element("thead"),
		header = element("tr")
	for (const label of headings) {
		const cell = element("th", label)
		cell.scope = "col"
		header.append(cell)
	}
	head.append(header)
	const body = element("tbody")
	for (const values of rows) {
		const row = element("tr")
		values.forEach((value, i) => {
			const cell = element(i === 0 ? "th" : "td", value)
			if (cell instanceof HTMLTableCellElement && i === 0) {
				cell.scope = "row"
			}
			row.append(cell)
		})
		body.append(row)
	}
	grid.append(head, body)
	return grid
}

export function mountHarmonyFingering(
	host: HTMLElement,
	manager: IOChainManager,
	audition: (notes: number[]) => Promise<void>,
	status: HTMLElement,
	settings?: SettingStore
) {
	const piano = section(host, "Piano scale fingering")
	piano.append(
		element(
			"p",
			"One octave, tonic to tonic. Fingers: 1 thumb, 2 index, 3 middle, 4 ring, 5 little finger. Practise slowly with a relaxed hand."
		)
	)
	const hand = selectField(piano, "Piano hand", [
		{ name: "Right", value: "right" },
		{ name: "Left", value: "left" }
	])
	const direction = selectField(piano, "Scale direction", [
		{ name: "Ascending", value: "up" },
		{ name: "Descending", value: "down" }
	])
	remember(hand, "hand", settings)
	remember(direction, "direction", settings)
	const pianoResult = element("div")
	pianoResult.className = "harmony-fingering"
	piano.append(pianoResult)
	function renderPiano() {
		const result = pianoScaleFingering(
			manager.harmony,
			hand.value === "left" ? "left" : "right",
			direction.value === "down"
		)
		pianoResult.replaceChildren()
		if (!result) {
			pianoResult.append(
				element(
					"p",
					"No fingering guidance for this scale. Choose Major, Natural minor, Harmonic minor or Melodic minor in Current scale and chord."
				)
			)
			return
		}
		pianoResult.append(
			table(
				`${NOTE_NAMES[manager.harmony.root]} ${result.name} · ${hand.value === "left" ? "Left" : "Right"} hand · ${direction.value === "down" ? "Descending" : "Ascending"}`,
				["Note", "Finger", "Movement"],
				result.steps.map((step, i, steps) => {
					const previous = steps[i - 1]?.finger
					const crossing =
						previous !== undefined &&
						Math.abs(previous - step.finger) > 1 &&
						(previous === 1 || step.finger === 1)
					return [
						step.label,
						String(step.finger),
						crossing ? (step.finger === 1 ? "Thumb under" : "Finger over thumb") : "—"
					]
				})
			)
		)
		if (result.naturalDescent) {
			pianoResult.append(
				element(
					"p",
					"Classical melodic minor descends as natural minor, lowering the sixth and seventh degrees."
				)
			)
		}
		pianoResult.append(
			element(
				"p",
				"Read each row in order. Use the finger shown to play that note; the movement column marks a thumb crossing."
			)
		)
	}
	onChange(hand, renderPiano)
	onChange(direction, renderPiano)

	const guitar = section(host, "Guitar chord fingering")
	guitar.append(
		element(
			"p",
			"Standard tuning E A D G B E. Fretting hand: 1 index, 2 middle, 3 ring, 4 little finger. 0 = open; X = muted. Keep fingertips just behind the fret."
		)
	)
	const variant = selectField(guitar, "Guitar shape", [])
	const guitarResult = element("div")
	guitarResult.className = "harmony-fingering"
	guitar.append(guitarResult)
	let shapes = guitarChordFingerings(manager.harmony)
	const play = action(
		"Audition guitar shape",
		async () => {
			const shape = shapes[variant.selectedIndex]
			if (shape) {
				await audition(guitarFingeringNotes(shape))
			}
		},
		status
	)
	guitar.append(
		play,
		element(
			"p",
			"Audition uses the selected chain’s instrument. Shape suggestions cover major and minor triads; choose a comfortable position for your hand."
		)
	)
	function renderGuitar() {
		const shape = shapes[variant.selectedIndex]
		guitarResult.replaceChildren()
		play.disabled = !shape
		if (!shape) {
			guitarResult.append(
				element(
					"p",
					"No supported fingering for this chord and bass. The fretboard view remains available for exploring its notes."
				)
			)
			return
		}
		const notes = [40, 45, 50, 55, 59, 64]
		guitarResult.append(
			table(
				shape.name,
				["String (low to high)", "Fret", "Finger", "Note"],
				shape.frets.map((fret, i) => [
					`${6 - i} · ${NOTE_NAMES[notes[i] % 12]}`,
					fret === null ? "X" : String(fret),
					fret === null ? "—" : fret === 0 ? "0 (open)" : String(shape.fingers[i]),
					fret === null ? "Muted" : noteName(notes[i] + fret)
				])
			)
		)
		if (shape.barre) {
			guitarResult.append(
				element(
					"p",
					`Barre: lay finger 1 across strings ${shape.barre.from} to ${shape.barre.to} at fret ${shape.barre.fret}. Place the other fingers as shown.`
				)
			)
		}
	}
	onChange(variant, renderGuitar)
	return {
		refresh() {
			renderPiano()
			const selected = variant.value
			shapes = guitarChordFingerings(manager.harmony)
			variant.replaceChildren(
				...shapes.map((shape) => {
					const option = element("option", shape.name)
					option.value = shape.name
					return option
				})
			)
			variant.disabled = shapes.length === 0
			if (shapes.some((shape) => shape.name === selected)) {
				variant.value = selected
			}
			renderGuitar()
		}
	}
}