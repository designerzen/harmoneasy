import { mapPitchSet, pitchClasses } from "audiobus/tuning/pitch-class-set"
import { NOTE_NAMES, type HarmonicState } from "audiobus/io/harmony"

// Conventional one-octave patterns, ordered by tonic C..B. Fingering tables:
// https://github.com/aortegaCampanillas/MIDIChords/blob/main/apps/web/static/piano_fingering.js
// Only named scale families with an explicit pattern receive guidance.
const MAJOR_RIGHT = [
	"12312345",
	"23123412",
	"12312345",
	"31234123",
	"12312345",
	"12341234",
	"23412312",
	"12312345",
	"34123123",
	"12312345",
	"21231234",
	"12312345"
]
const MAJOR_LEFT = [
	"54321321",
	"32143213",
	"54321321",
	"32143213",
	"54321321",
	"54321321",
	"43213214",
	"54321321",
	"32143213",
	"54321321",
	"32143213",
	"43214321"
]
const MINOR_RIGHT = [
	"12312345",
	"34123123",
	"12312345",
	"31234123",
	"12312345",
	"12341234",
	"23123123",
	"12312345",
	"34123123",
	"12312345",
	"21231234",
	"12312345"
]
const MINOR_LEFT = [
	"54321321",
	"32143213",
	"54321321",
	"21432132",
	"54321321",
	"54321321",
	"43213214",
	"54321321",
	"32132143",
	"54321321",
	"21321432",
	"43214321"
]
const HARMONIC_RIGHT = MINOR_RIGHT.map((pattern, root) => (root === 8 ? "23123123" : pattern))
const HARMONIC_LEFT = MINOR_LEFT.map((pattern, root) => (root === 8 ? "32143213" : pattern))
const MELODIC_RIGHT = MINOR_RIGHT.map(
	(pattern, root) =>
		({ 1: "23123412", 6: "23123412", 7: "12341234", 10: "41231234" })[root] ?? pattern
)
const MELODIC_LEFT = HARMONIC_LEFT.map((pattern, root) => (root === 10 ? "21432132" : pattern))

function scaleNoteName(note: number, root: number, degree: number) {
	const letters = "CDEFGAB"
	const letterIndex = (letters.indexOf(NOTE_NAMES[root][0]) + degree) % 7
	const natural = [0, 2, 4, 5, 7, 9, 11][letterIndex]
	const alteration = (((note % 12) - natural + 18) % 12) - 6
	const accidental = alteration < 0 ? "♭".repeat(-alteration) : "♯".repeat(alteration)
	return `${letters[letterIndex]}${accidental}${Math.floor((note - alteration) / 12) - 1}`
}

export function pianoScaleFingering(
	state: HarmonicState,
	hand: "right" | "left",
	descending: boolean
) {
	const relative = mapPitchSet(state.scale, 1, -state.root)
	const family = [
		{ mask: 2741, name: "Major", right: MAJOR_RIGHT, left: MAJOR_LEFT },
		{ mask: 1453, name: "Natural minor", right: MINOR_RIGHT, left: MINOR_LEFT },
		{ mask: 2477, name: "Harmonic minor", right: HARMONIC_RIGHT, left: HARMONIC_LEFT },
		{ mask: 2733, name: "Melodic minor", right: MELODIC_RIGHT, left: MELODIC_LEFT }
	].find((item) => item.mask === relative)
	if (!family) {
		return undefined
	}
	// Classical melodic minor descends as natural minor, with its own fingering.
	const naturalDescent = descending && relative === 2733
	const pattern = naturalDescent
		? (hand === "right" ? MINOR_RIGHT : MINOR_LEFT)[state.root]
		: family[hand][state.root]
	const offsets = [...pitchClasses(naturalDescent ? 1453 : relative), 12]
	const steps = offsets.map((offset, i) => ({
		note: 60 + state.root + offset,
		label: scaleNoteName(60 + state.root + offset, state.root, i),
		finger: Number(pattern[i])
	}))
	return { name: family.name, steps: descending ? steps.reverse() : steps, naturalDescent }
}

export interface GuitarFingering {
	name: string
	/** Low E through high E; null = muted, 0 = open. */
	frets: Array<number | null>
	fingers: Array<number | null>
	barre?: { fret: number; from: number; to: number }
}
const GUITAR_TUNING = [40, 45, 50, 55, 59, 64]
const OPEN_SHAPES: GuitarFingering[] = [
	{ name: "C open", frets: [null, 3, 2, 0, 1, 0], fingers: [null, 3, 2, 0, 1, 0] },
	{ name: "D open", frets: [null, null, 0, 2, 3, 2], fingers: [null, null, 0, 1, 3, 2] },
	{ name: "E open", frets: [0, 2, 2, 1, 0, 0], fingers: [0, 2, 3, 1, 0, 0] },
	{ name: "G open", frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, 0, 0, 0, 3] },
	{ name: "A open", frets: [null, 0, 2, 2, 2, 0], fingers: [null, 0, 1, 2, 3, 0] },
	{ name: "D minor open", frets: [null, null, 0, 2, 3, 1], fingers: [null, null, 0, 2, 3, 1] },
	{ name: "E minor open", frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0] },
	{ name: "A minor open", frets: [null, 0, 2, 2, 1, 0], fingers: [null, 0, 2, 3, 1, 0] }
]

/** Curated shapes only; do not guess fingers for arbitrary generated tablature. */
export function guitarChordFingerings(state: HarmonicState): GuitarFingering[] {
	const shapes = [...OPEN_SHAPES]
	for (let fret = 1; fret <= 12; fret++) {
		for (const minor of [false, true]) {
			shapes.push(
				{
					name: `E${minor ? " minor" : ""} shape · fret ${fret}`,
					frets: [fret, fret + 2, fret + 2, fret + (minor ? 0 : 1), fret, fret],
					fingers: [1, 3, 4, minor ? 1 : 2, 1, 1],
					barre: { fret, from: 6, to: 1 }
				},
				{
					name: `A${minor ? " minor" : ""} shape · fret ${fret}`,
					frets: [null, fret, fret + 2, fret + 2, fret + (minor ? 1 : 2), fret],
					fingers: [null, 1, minor ? 3 : 2, minor ? 4 : 3, minor ? 2 : 4, 1],
					barre: { fret, from: 5, to: 1 }
				}
			)
		}
	}
	return shapes.filter((shape) => {
		const notes = shape.frets.flatMap((fret, i) =>
			fret === null ? [] : [GUITAR_TUNING[i] + fret]
		)
		const mask = notes.reduce((value, note) => value | (1 << (note % 12)), 0)
		return mask === state.chord && (state.bass === undefined || notes[0] % 12 === state.bass)
	})
}

export function guitarFingeringNotes(shape: GuitarFingering): number[] {
	return shape.frets.flatMap((fret, i) => (fret === null ? [] : [GUITAR_TUNING[i] + fret]))
}