import { describe, expect, it } from "vitest"
import { mapPitchSet } from "../../../packages/audiobus/tuning/pitch-class-set"
import {
	guitarChordFingerings,
	guitarFingeringNotes,
	pianoScaleFingering
} from "../source/services/instrument-fingering"

describe("piano fingering guidance", () => {
	it("pairs C and F major notes with the correct hand-specific thumb crossings", () => {
		const c = { root: 0, scale: 2741, chord: 145 }
		expect(
			pianoScaleFingering(c, "right", false)?.steps.map(({ note, finger }) => ({
				note,
				finger
			}))
		).toEqual(
			[60, 62, 64, 65, 67, 69, 71, 72].map((note, i) => ({
				note,
				finger: [1, 2, 3, 1, 2, 3, 4, 5][i]
			}))
		)
		expect(pianoScaleFingering(c, "left", true)?.steps.map((step) => step.finger)).toEqual([
			1, 2, 3, 1, 2, 3, 4, 5
		])
		const f = { ...c, root: 5, scale: mapPitchSet(2741, 1, 5) }
		expect(pianoScaleFingering(f, "right", false)?.steps.map((step) => step.finger)).toEqual([
			1, 2, 3, 4, 1, 2, 3, 4
		])
	})
	it("spells each scale degree correctly, including E sharp and B sharp", () => {
		const state = { root: 1, scale: mapPitchSet(2741, 1, 1), chord: 145 }
		expect(pianoScaleFingering(state, "right", false)?.steps.map((step) => step.label)).toEqual(
			["C♯4", "D♯4", "E♯4", "F♯4", "G♯4", "A♯4", "B♯4", "C♯5"]
		)
	})
	it("uses natural minor notes and fingers on classical melodic-minor descent", () => {
		const state = { root: 9, scale: mapPitchSet(2733, 1, 9), chord: 145 }
		expect(pianoScaleFingering(state, "right", false)?.steps.map((step) => step.note)).toEqual([
			69, 71, 72, 74, 76, 78, 80, 81
		])
		expect(pianoScaleFingering(state, "right", true)?.steps.map((step) => step.note)).toEqual([
			81, 79, 77, 76, 74, 72, 71, 69
		])
	})
	it("covers all tonics for supported families without inventing patterns for custom scales", () => {
		for (const mask of [2741, 1453, 2477, 2733]) {
			for (let root = 0; root < 12; root++) {
				for (const hand of ["right", "left"] as const) {
					const result = pianoScaleFingering(
						{ root, scale: mapPitchSet(mask, 1, root), chord: 145 },
						hand,
						false
					)!
					expect(result.steps).toHaveLength(8)
					expect(result.steps.every((step) => step.finger >= 1 && step.finger <= 5)).toBe(
						true
					)
					expect(result.steps[7].note - result.steps[0].note).toBe(12)
				}
			}
		}
		expect(
			pianoScaleFingering({ root: 0, scale: 1709, chord: 145 }, "right", false)
		).toBeUndefined()
	})
})

describe("guitar fingering guidance", () => {
	it("offers conventional open C and alternative barre voicings", () => {
		const shapes = guitarChordFingerings({ root: 0, scale: 2741, chord: 145 })
		expect(shapes[0].frets).toEqual([null, 3, 2, 0, 1, 0])
		expect(shapes[0].fingers).toEqual([null, 3, 2, 0, 1, 0])
		expect(shapes.some((shape) => shape.barre?.fret === 3)).toBe(true)
	})
	it("only offers complete chord voicings and honours a specified bass", () => {
		for (let root = 0; root < 12; root++) {
			for (const formula of [145, 137]) {
				const chord = mapPitchSet(formula, 1, root)
				const shapes = guitarChordFingerings({ root, scale: 2741, chord, bass: root })
				expect(shapes.length).toBeGreaterThan(0)
				for (const shape of shapes) {
					const notes = guitarFingeringNotes(shape)
					expect(notes[0] % 12).toBe(root)
					expect(notes.reduce((mask, note) => mask | (1 << (note % 12)), 0)).toBe(chord)
					shape.frets.forEach((fret, i) => {
						if (fret === null) {
							expect(shape.fingers[i]).toBeNull()
						} else if (fret === 0) {
							expect(shape.fingers[i]).toBe(0)
						} else {
							expect(shape.fingers[i]).toBeGreaterThan(0)
						}
					})
				}
			}
		}
		expect(guitarChordFingerings({ root: 0, scale: 2741, chord: 2193 })).toEqual([])
	})
})