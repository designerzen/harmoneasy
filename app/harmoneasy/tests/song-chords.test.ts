// @vitest-environment happy-dom
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
	CHORD_FEATURE_BINS,
	CHORD_FRAME_SECONDS,
	chordFeatures
} from "../../../packages/audiobus/analysis/chord-features"
import { loadChordModel } from "../../../packages/audiobus/analysis/chord-model"
import {
	songChordName,
	songChordNotes,
	songChords,
	songProgression
} from "../../../packages/audiobus/analysis/song-chords"
import { INPUT_EVENT, NOTE_OFF, NOTE_ON } from "../../../packages/audiobus/commands/commands"
import { INPUT_FACTORIES } from "../../../packages/audiobus/io/input-factory"
import InputSongChords from "../../../packages/audiobus/io/inputs/input-song-chords"
import { parseProgression } from "../../../packages/audiobus/io/music-tools"

const RATE = 44100
const C_MAJOR = 1
const A_MINOR = 9 * 14
const NONE = 169

/** Notes with a few harmonics, one chord after another. */
function tones(chords: number[][], seconds: number): Float32Array {
	const samples = new Float32Array(chords.length * seconds * RATE)
	chords.forEach((notes, index) => {
		for (let i = 0; i < seconds * RATE; i++) {
			const time = i / RATE
			let value = 0
			for (const note of notes) {
				const phase = 2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * time
				value += Math.sin(phase) + Math.sin(2 * phase) / 2 + Math.sin(3 * phase) / 4
			}
			samples[index * seconds * RATE + i] = value * 0.06 * Math.exp(-(time % 1))
		}
	})
	return samples
}
const frames = (...runs: [chord: number, seconds: number][]) =>
	runs.flatMap(([chord, seconds]) =>
		new Array<number>(Math.round(seconds / CHORD_FRAME_SECONDS)).fill(chord)
	)
const grid = (beats: number, spacing = 0.5, first = 0) =>
	Array.from({ length: beats }, (_, beat) => first + beat * spacing)

describe("chord recognition", () => {
	it("puts a tone in its quarter-tone bin on every full frame", () => {
		const samples = new Float32Array(2 * RATE).map((_, i) =>
			Math.sin((2 * Math.PI * 440 * i) / RATE)
		)
		const features = chordFeatures(samples)
		expect(features.length / CHORD_FEATURE_BINS).toBe(1 + Math.floor(44100 / 2048))
		const frame = features.subarray(10 * CHORD_FEATURE_BINS, 11 * CHORD_FEATURE_BINS)
		// A4 is 45 semitones above C1
		expect(frame.indexOf(Math.max(...frame))).toBe(90)
	})
	it("names the chords of a synthesised progression", async () => {
		const file = await readFile(
			resolve(import.meta.dirname, "../../../packages/audiobus/analysis/chord-model.bin")
		)
		const model = loadChordModel(new Uint8Array(file).buffer)
		const classes = model.classify(
			chordFeatures(
				tones(
					[
						[36, 60, 64, 67],
						[45, 57, 60, 64],
						[41, 57, 60, 65],
						[43, 59, 62, 67]
					],
					4
				)
			)
		)
		const chart = songChords(classes, { beats: grid(16, 1), bpm: 60 })
		const heard = [2, 6, 10, 14].map((beat) =>
			songChordName(chart.find(({ start, beats }) => beat >= start && beat < start + beats)!)
		)
		expect(heard).toEqual(["C", "Am", "F", "G"])
	}, 30000)
	it("rejects a truncated model", () => {
		expect(() => loadChordModel(new ArrayBuffer(12))).toThrow(/damaged/)
	})
})

describe("song chord chart", () => {
	it("follows the beats, removes flicker and leaves gaps where there is no chord", () => {
		const classes = frames(
			[C_MAJOR, 1.9],
			[A_MINOR, 0.1],
			[A_MINOR, 1],
			[NONE, 1],
			[C_MAJOR, 1]
		)
		expect(songChords(classes, { beats: grid(10), bpm: 120 })).toEqual([
			{ start: 0, beats: 4, chord: C_MAJOR },
			{ start: 4, beats: 2, chord: A_MINOR },
			{ start: 8, beats: 2, chord: C_MAJOR }
		])
	})
	it("continues the beat after the analysed part, and without any detected beats", () => {
		const classes = frames([C_MAJOR, 4], [A_MINOR, 4])
		for (const beats of [grid(3), [0], []]) {
			expect(songChords(classes, { beats, bpm: 120 })).toEqual([
				{ start: 0, beats: 8, chord: C_MAJOR },
				{ start: 8, beats: 8, chord: A_MINOR }
			])
		}
		expect(songChords([], { beats: [], bpm: 0 })).toEqual([])
	})
	it("names and voices chords", () => {
		expect(songChordName({ chord: 11 * 14 + 6 })).toBe("Bm7")
		expect(songChordNotes({ chord: A_MINOR }, 3)).toEqual([57, 60, 64])
	})
	it("makes a valid progression that fills gaps and stays within its limits", () => {
		const steps = songProgression(
			[
				{ start: 2, beats: 2, chord: C_MAJOR },
				{ start: 6, beats: 300, chord: A_MINOR }
			],
			{ root: 0, scale: 2741 }
		)
		expect(steps.map(({ name, beats }) => [name, beats])).toEqual([
			["C", 6],
			["Am", 256],
			["Am", 44]
		])
		expect(steps[0]).toMatchObject({ mask: 145, root: 0, key: 0, scale: 2741 })
		expect(steps[1].mask).toBe(529)
		expect(parseProgression(steps)).toEqual(steps)
		// A loop ends mid-chord, or in a gap after one
		const chart = [
			{ start: 0, beats: 3, chord: C_MAJOR },
			{ start: 4, beats: 8, chord: A_MINOR }
		]
		expect(songProgression(chart, undefined, 8).map(({ beats }) => beats)).toEqual([4, 4])
		expect(songProgression(chart, undefined, 4).map(({ beats }) => beats)).toEqual([4])
		const long = Array.from({ length: 200 }, (_, start) => ({
			start,
			beats: 1,
			chord: start % 2 ? C_MAJOR : A_MINOR
		}))
		expect(songProgression(long)).toHaveLength(128)
	})
})

describe("Song Chords input", () => {
	const chords = [
		{ start: 0, beats: 2, chord: C_MAJOR },
		{ start: 3, beats: 1, chord: A_MINOR }
	]
	const inputs: InputSongChords[] = []
	const create = (options = {}) => {
		const input = new InputSongChords({ chords, now: () => 0, getBpm: () => 120, ...options })
		inputs.push(input)
		const heard: [string, number][] = []
		input.addEventListener(INPUT_EVENT, (event) => {
			const { command } = event as any
			heard.push([command.type, command.number])
		})
		const take = () => heard.splice(0)
		return { input, take }
	}
	afterEach(() => inputs.splice(0).forEach((input) => input.destroy()))
	const on = (...notes: number[]) => notes.map((note) => [NOTE_ON, note])
	const off = (...notes: number[]) => notes.map((note) => [NOTE_OFF, note])

	it("plays on the beat at the project tempo, rests in gaps and rewinds", () => {
		const { input, take } = create()
		input.updateTime(10)
		expect(take()).toEqual([])
		input.startClock()
		input.updateTime(10)
		expect(take()).toEqual(on(48, 52, 55))
		input.updateTime(10.9)
		expect(take()).toEqual([])
		input.updateTime(11)
		expect(take()).toEqual(off(48, 52, 55))
		input.updateTime(11.5)
		expect(take()).toEqual(on(57, 60, 64))
		input.stopClock()
		expect(take()).toEqual(off(57, 60, 64))
		input.startClock()
		input.updateTime(20)
		expect(take()).toEqual(on(48, 52, 55))
	})
	it("follows tempo changes and repeats a set number of beats", () => {
		let bpm = 60
		const { input, take } = create({ getBpm: () => bpm, loopBeats: 4, octave: 4 })
		input.startClock()
		input.updateTime(0)
		input.updateTime(1)
		expect(take()).toEqual(on(60, 64, 67))
		bpm = 240
		input.updateTime(1.5)
		expect(take()).toEqual([...off(60, 64, 67), ...on(69, 72, 76)])
		input.updateTime(1.75)
		expect(take()).toEqual([...off(69, 72, 76), ...on(60, 64, 67)])
	})
	it("joins a running transport at its beat", () => {
		const { input, take } = create({ getBeat: () => 7.5, loopBeats: 4 })
		input.startClock()
		input.updateTime(30)
		expect(take()).toEqual(on(57, 60, 64))
		input.updateTime(30.25)
		expect(take()).toEqual([...off(57, 60, 64), ...on(48, 52, 55)])
	})
	it("ignores damaged saved chords and shows the chart", async () => {
		const factory = INPUT_FACTORIES.find(({ id }) => id === "song-chords")!
		const input = (await factory.create({
			chords: [...chords, { start: -1, beats: 1, chord: 1 }, { chord: 400 }, null],
			fileName: "tune.mp3",
			octave: 99
		})) as InputSongChords
		inputs.push(input)
		expect(input.chords).toEqual(chords)
		expect(input.options.octave).toBe(7)
		const panel = await input.createGui()
		expect([...panel.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
			"C × 2",
			"Am × 1"
		])
		input.startClock()
		input.updateTime(0)
		expect(panel.querySelector("[aria-current]")!.textContent).toBe("C × 2")
	})
	it("reports a song that cannot be read, and keeps the old chords", async () => {
		vi.stubGlobal(
			"OfflineAudioContext",
			class {
				decodeAudioData = async () => {
					throw new Error("Unsupported audio")
				}
			}
		)
		const { input } = create()
		const panel = await input.createGui()
		await input.loadSong(new File(["nope"], "nope.txt"))
		expect(panel.querySelector("[role=status]")!.textContent).not.toContain("Reading")
		expect(input.chords).toEqual(chords)
		vi.unstubAllGlobals()
	})
})