import { afterEach, describe, expect, it, vi } from "vitest"
import { File as NodeFile } from "node:buffer"
import AudioCommand from "audiobus/commands/audio-command"
import AudioEvent from "audiobus/models/audio-event"
import { NOTE_ON, NOTE_OFF } from "audiobus/commands/commands"
import { parseLilyPond } from "audiobus/formats/lilypond"
import { detectImportFile, importMusicalFile } from "audiobus/importers/file-import"
import { createLilyPondFromAudioEventRecording } from "audiobus/exporters/adapter-lilypond"
import { loadMidi } from "audiobus/io/midi-song"
import {
	findMutopiaPiece,
	mutopiaLilyPondUrl,
	mutopiaMidiUrl,
	mutopiaPieceUrl,
	mutopiaPlayableUrl,
	searchMutopiaPieces,
	type MutopiaPiece
} from "audiobus/io/mutopia"

const file = (text: string, name: string) => new NodeFile([text], name) as unknown as File
const on = (commands: AudioCommand[]) => commands.filter((c) => c.type === NOTE_ON)

afterEach(() => vi.unstubAllGlobals())

describe("LilyPond and Mutopia Project format support", () => {
	it("parses Mutopia headers, variables, transpose, ties, chords, repeats, tuplets, and polyphony", () => {
		const score = `
\\version "2.18.2"
\\header {
  mutopiatitle = "Prelude 1"
  composer = "J. S. Bach"
  opus = "BWV 846"
  mutopiainstrument = "Harpsichord, Piano"
  style = "Baroque"
  footer = "Mutopia-2011/09/12-5"
}

right = {
  \\transpose c c' {
    \\time 4/4
    \\key c \\major
    \\tempo 4 = 120
    r8 g16 c' <e g c'>4 ~ <e g c'>4
    \\repeat unfold 2 { c8 d }
    \\tuplet 3/2 { e8 f g }
  }
}

left = \\relative c {
  <<
    { c4 d e f }
    \\\\
    { c,2 g2 }
  >>
}

\\score {
  \\new PianoStaff <<
    \\new Staff = "up" \\right
    \\new Staff = "down" \\left
  >>
  \\layout {}
  \\midi {}
}
`
		const result = parseLilyPond(score, "wtk1-prelude1.ly")
		expect(result.metadata).toMatchObject({
			title: "Prelude 1",
			composer: "J. S. Bach",
			opus: "BWV 846",
			instrument: "Harpsichord, Piano",
			style: "Baroque",
			mutopiaId: "Mutopia-2011/09/12-5"
		})
		expect(result.song.name).toBe("Prelude 1 — J. S. Bach")
		expect(result.song.tempos[0]?.bpm).toBe(120)
		expect(result.song.meters[0]).toMatchObject({ numerator: 4, denominator: 4 })
		expect(result.song.key).toEqual({ fifths: 0, mode: "major" })
		expect(result.song.tracks.length).toBeGreaterThanOrEqual(3)
		// Transposed up one octave: g (55) + 12 = 67, c' (60) + 12 = 72
		const rightNotes = result.song.tracks[0].notes
		expect(rightNotes[0].number).toBe(67)
		expect(rightNotes[0].start).toBeCloseTo(0.25, 4)
		expect(rightNotes[1].number).toBe(72)
		// Tied chord notes merged to half note (1.0s at 120 BPM)
		const chordNote = rightNotes.find((n) => n.number === 64 && n.start > 0.4)
		expect(chordNote?.duration).toBeCloseTo(1.0, 3)
		expect(on(result.commands).length).toBe(result.noteCount)
	})

	it("round-trips Harmoneasy's own LilyPond exporter", async () => {
		const events = [
			new AudioEvent(
				Object.assign(new AudioCommand(), {
					type: NOTE_ON,
					number: 60,
					channel: 1,
					velocity: 100,
					from: "test"
				}),
				0
			),
			new AudioEvent(
				Object.assign(new AudioCommand(), {
					type: NOTE_OFF,
					number: 60,
					channel: 1,
					velocity: 0,
					from: "test"
				}),
				0.5
			),
			new AudioEvent(
				Object.assign(new AudioCommand(), {
					type: NOTE_ON,
					number: 64,
					channel: 1,
					velocity: 100,
					from: "test"
				}),
				0.5
			),
			new AudioEvent(
				Object.assign(new AudioCommand(), {
					type: NOTE_OFF,
					number: 64,
					channel: 1,
					velocity: 0,
					from: "test"
				}),
				1.25
			)
		]
		const ly = createLilyPondFromAudioEventRecording(
			{ events, duration: 1.25, name: "Roundtrip Tune" },
			{ BPM: 120 }
		)
		const f = file(ly, "roundtrip.ly")
		const detected = await detectImportFile(f)
		expect(detected.format.id).toBe("lilypond")
		const imported = await importMusicalFile(f)
		const notes = on(imported.commands)
		expect(notes.map((n) => n.number)).toEqual([60, 64])
		expect(notes[0].startAt).toBeCloseTo(0, 3)
		expect(notes[0].endAt).toBeCloseTo(0.5, 3)
		expect(notes[1].startAt).toBeCloseTo(0.5, 3)
		expect(notes[1].endAt).toBeCloseTo(1.25, 3)
	})

	it("loads LilyPond URLs transparently through loadMidi", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(`\\version "2.24.0"\n\\score { \\relative c' { c4 d e f } }`)
			)
		)
		const midi = await loadMidi(
			"https://raw.githubusercontent.com/MutopiaProject/MutopiaProject/master/ftp/Test/test.ly"
		)
		expect(midi.tracks[0].notes.map((n) => n.midi)).toEqual([60, 62, 64, 65])
	})

	it("builds Mutopia URLs and searches pieces by composer, title, opus, and style", () => {
		const pieces: MutopiaPiece[] = [
			{
				id: 5,
				slug: "wtk1-prelude1-5",
				title: "Das Wohltemperierte Clavier I, Praeludium I",
				composer: "J. S. Bach",
				path: "BachJS/BWV846/wtk1-prelude1",
				lyFile: "wtk1-prelude1.ly",
				midFile: "wtk1-prelude1.mid",
				style: "Baroque",
				instrument: "Harpsichord, Piano",
				opus: "BWV 846",
				license: "Public Domain"
			},
			{
				id: 99,
				slug: "suite-99",
				title: "Orchestral Suite",
				composer: "W. A. Mozart",
				path: "MozartWA/K525/suite",
				lyFile: "suite-lys.zip",
				midFile: "suite.mid",
				style: "Classical",
				instrument: "Orchestra",
				license: "Public Domain"
			}
		]
		expect(mutopiaPieceUrl(5)).toBe("https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=5")
		expect(mutopiaMidiUrl(pieces[0])).toBe(
			"https://www.mutopiaproject.org/ftp/BachJS/BWV846/wtk1-prelude1/wtk1-prelude1.mid"
		)
		expect(mutopiaLilyPondUrl(pieces[0])).toBe(
			"https://raw.githubusercontent.com/MutopiaProject/MutopiaProject/master/ftp/BachJS/BWV846/wtk1-prelude1/wtk1-prelude1.ly"
		)
		expect(mutopiaLilyPondUrl(pieces[1])).toBeUndefined()
		expect(mutopiaPlayableUrl(pieces[0])).toContain("raw.githubusercontent.com")
		expect(mutopiaPlayableUrl(pieces[1])).toContain("mutopiaproject.org/ftp/")
		expect(searchMutopiaPieces(pieces, "bach baroque").results).toHaveLength(1)
		expect(findMutopiaPiece(pieces, "wtk1-prelude1-5")?.id).toBe(5)
		expect(findMutopiaPiece(pieces, "5")?.slug).toBe("wtk1-prelude1-5")
	})
})