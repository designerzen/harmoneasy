import { describe, expect, it } from "vitest"
import {
	commandParts,
	fitLyricsToMelody,
	lyricCommands,
	lyricsFormat,
	lyricsFromEvents,
	melodyOf,
	melodyPhrases,
	midiLyrics,
	parseLrc,
	parsePlainLyrics,
	parseSubtitles,
	readLyrics,
	splitSyllables,
	writeLrc,
	type LyricsTrack
} from "audiobus/formats/lyrics"
import { LYRIC, NOTE_OFF, NOTE_ON } from "audiobus/commands/commands"
import AudioCommand from "audiobus/commands/audio-command"
import { acceptsOutputChannel } from "audiobus/io/outputs/output-channel-filter"

/** 480 ticks a beat at the default 120 bpm */
const toSeconds = (ticks: number) => ticks / 960
const words = (track: LyricsTrack) => track.lines.map((line) => line.text)
const syllables = (track: LyricsTrack, line = 0) =>
	track.lines[line].syllables.map((syllable) => syllable.text)

/** A type 1 MIDI file: a melody track, and a words track of text or lyric events. */
function karaokeFile(events: [ticks: number, text: string][], type: 0x01 | 0x05 = 0x01) {
	const vlq = (value: number) => {
		const bytes = [value & 0x7f]
		while ((value >>= 7)) {
			bytes.unshift((value & 0x7f) | 0x80)
		}
		return bytes
	}
	const track = (body: number[]) => [
		...[..."MTrk"].map((c) => c.charCodeAt(0)),
		...[24, 16, 8, 0].map((shift) => ((body.length + 4) >>> shift) & 0xff),
		...body,
		0,
		0xff,
		0x2f,
		0
	]
	const melody: number[] = []
	// four quarter notes, the first running status
	for (let n = 0; n < 4; n++) {
		melody.push(0, ...(n ? [] : [0x90]), 60 + n, 100, ...vlq(480), 0x80, 60 + n, 0)
	}
	const text: number[] = []
	let last = 0
	for (const [ticks, words] of events) {
		const bytes = [...new TextEncoder().encode(words)]
		text.push(...vlq(ticks - last), 0xff, type, ...vlq(bytes.length), ...bytes)
		last = ticks
	}
	return new Uint8Array([
		...[..."MThd"].map((c) => c.charCodeAt(0)),
		0,
		0,
		0,
		6,
		0,
		1,
		0,
		2,
		480 >> 8,
		480 & 0xff,
		...track(melody),
		...track(text)
	])
}

describe("syllables", () => {
	it("cuts words as they are sung", () => {
		expect(splitSyllables("twinkle")).toEqual(["twin", "kle"])
		expect(splitSyllables("little")).toEqual(["lit", "tle"])
		expect(splitSyllables("star")).toEqual(["star"])
		expect(splitSyllables("wonder")).toEqual(["won", "der"])
		expect(splitSyllables("diamond")).toEqual(["di", "a", "mond"])
		expect(splitSyllables("nation")).toEqual(["na", "tion"])
		expect(splitSyllables("loved")).toEqual(["loved"])
		expect(splitSyllables("time")).toEqual(["time"])
		expect(splitSyllables("one")).toEqual(["one"])
		expect(splitSyllables("mile")).toEqual(["mile"])
		expect(splitSyllables("table")).toEqual(["ta", "ble"])
		expect(splitSyllables("oh-oh")).toEqual(["oh-", "oh"])
		expect(splitSyllables("夜空")).toEqual(["夜", "空"])
	})
})

describe("karaoke MIDI files", () => {
	it("reads a .kar file's words: its headers, lines, paragraphs and syllables", () => {
		const bytes = karaokeFile([
			[0, "@KMIDI KARAOKE FILE"],
			[0, "@TTwinkle Twinkle"],
			[0, "@TTraditional"],
			[0, "\\Twin"],
			[240, "kle "],
			[480, "twin"],
			[720, "kle"],
			[960, "/Lit"],
			[1200, "tle "],
			[1440, "star!"],
			[1680, "\\How "],
			[1920, "I"]
		])
		const track = midiLyrics(bytes, toSeconds)!
		expect(track.title).toBe("Twinkle Twinkle")
		expect(track.artist).toBe("Traditional")
		expect(words(track)).toEqual(["Twinkle twinkle", "Little star!", "How I"])
		expect(syllables(track)).toEqual(["Twin", "kle", "twin", "kle"])
		expect(track.lines.map((line) => line.paragraph)).toEqual([0, 0, 1])
		// 120 bpm: 480 ticks a half second
		expect(track.lines[0].syllables.map((s) => s.start)).toEqual([0, 0.25, 0.5, 0.75])
		expect(track.lines[0].syllables[0].end).toBe(0.25)
	})

	it("reads lyric events, with hyphens and line breaks in them", () => {
		const bytes = karaokeFile(
			[
				[0, "Twin-"],
				[240, "kle "],
				[480, "lit-"],
				[720, "tle\r"],
				[960, "star"],
				[1200, "\r"],
				[1440, "\r"],
				[1680, "Up "]
			],
			0x05
		)
		const track = midiLyrics(bytes, toSeconds)!
		expect(words(track)).toEqual(["Twinkle little", "star", "Up"])
		expect(track.lines.map((line) => line.paragraph)).toEqual([0, 0, 1])
	})

	it("takes each event as a word when none is spaced", () => {
		const track = lyricsFromEvents(
			["Hello", "my", "friend", "\r", "goodbye"].map((text, i) => ({ time: i, text }))
		)
		expect(words(track)).toEqual(["Hello my friend", "goodbye"])
	})

	it("finds no lyrics in a file without words", () => {
		const bytes = karaokeFile([[0, "Copyright 1999"]])
		expect(midiLyrics(bytes, (ticks) => ticks / 960)).toBeUndefined()
	})
})

describe("lyrics files", () => {
	it("reads LRC: tags, offset, repeated times, word times and verses", () => {
		const track = parseLrc(
			[
				"[ti:Song]",
				"[ar:Someone]",
				"[offset:+500]",
				"[00:10.50]<00:10.50>Twin<00:11.00>kle <00:11.50>star",
				"[00:13.00]",
				"",
				"[00:15.00][01:15.00]Chorus line here"
			].join("\n")
		)
		expect(track.title).toBe("Song")
		expect(track.artist).toBe("Someone")
		expect(words(track)).toEqual(["Twinkle star", "Chorus line here", "Chorus line here"])
		expect(syllables(track)).toEqual(["Twin", "kle", "star"])
		expect(track.lines[0].syllables.map((s) => s.start)).toEqual([10, 10.5, 11])
		// the empty time ends the line
		expect(track.lines[0].end).toBe(12.5)
		expect(track.lines[1].start).toBe(14.5)
		expect(track.lines[2].start).toBe(74.5)
		expect(track.lines.map((line) => line.paragraph)).toEqual([0, 1, 1])
	})

	it("reads SRT and WebVTT cues as lines spread over their time", () => {
		const srt = parseSubtitles(
			"1\n00:00:01,000 --> 00:00:03,000\n<i>Hello</i> there\n\n2\n00:00:10,000 --> 00:00:11,000\nAgain\n"
		)
		expect(words(srt)).toEqual(["Hello there", "Again"])
		expect(srt.lines[0].syllables.map((s) => s.start)).toEqual([1, 1.5, 2])
		expect(srt.lines.map((line) => line.paragraph)).toEqual([0, 1])
		const vtt = parseSubtitles(
			"WEBVTT\n\n00:01.000 --> 00:02.000\n<00:01.000>One <00:01.500>two\n"
		)
		expect(vtt.lines[0].syllables.map((s) => [s.text, s.start])).toEqual([
			["One", 1],
			["two", 1.5]
		])
	})

	it("knows a lyrics file by its name or its words", () => {
		expect(lyricsFormat("anything", "song.lrc")).toBe("lrc")
		expect(lyricsFormat("[00:01.00]Hi")).toBe("lrc")
		expect(lyricsFormat("WEBVTT\n")).toBe("subtitles")
		expect(lyricsFormat("Twinkle twinkle\nlittle star")).toBe("text")
	})

	it("fits plain text to the melody a syllable a note, holding a syllable over '-'", () => {
		const plain = parsePlainLyrics("[Verse 1]\nTwinkle, twinkle -\n\nLittle star")
		const melody = Array.from({ length: 8 }, (_, i) => ({ start: i, end: i + 0.9 }))
		const track = fitLyricsToMelody(plain, melody)
		expect(words(track)).toEqual(["Twinkle, twinkle", "Little star"])
		expect(track.lines[0].syllables.map((s) => [s.text, s.start, s.end])).toEqual([
			// lit until each note ends
			["Twin", 0, 0.9],
			["kle,", 1, 1.9],
			["twin", 2, 2.9],
			// held over the next note
			["kle", 3, 4.9]
		])
		expect(track.lines[1].syllables[0].start).toBe(5)
		expect(track.lines[1].paragraph).toBe(1)
	})

	it("sings a line a phrase when the lines match the tune's phrases", () => {
		// two phrases of seven notes, each ending on a long note
		const melody = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14].map((beat) => ({
			start: beat / 2,
			end: beat / 2 + 0.4
		}))
		expect(melodyPhrases(melody).map((phrase) => phrase.length)).toEqual([7, 7])
		// "diamond" reads as three syllables where the tune sings two: the line still fits
		const track = fitLyricsToMelody(
			parsePlainLyrics("Like a diamond in the sky\nTwinkle twinkle little star"),
			melody
		)
		expect(track.lines[1].start).toBe(4)
		const first = track.lines[0].syllables
		expect(first).toHaveLength(8)
		// "di-a" share a note
		expect(first.map((s) => s.start)).toEqual([0, 0.5, 1, 1.2, 1.5, 2, 2.5, 3])
	})

	it("writes lyrics as LRC that reads back the same", () => {
		const track = readLyrics("Twinkle twinkle\n\nlittle star", {
			melody: Array.from({ length: 6 }, (_, i) => ({ start: i * 0.5, end: i * 0.5 + 0.4 }))
		})
		const again = parseLrc(writeLrc({ ...track, title: "Twinkle" }))
		expect(again.title).toBe("Twinkle")
		expect(words(again)).toEqual(words(track))
		expect(again.lines.map((line) => line.paragraph)).toEqual([0, 1])
		expect(again.lines.flatMap((line) => line.syllables.map((s) => s.start))).toEqual(
			track.lines.flatMap((line) => line.syllables.map((s) => s.start))
		)
	})
})

describe("the melody and lyric commands", () => {
	it("finds the melody: the named part, else the highest single line, chords as one onset", () => {
		const part = (pitch: number, chord = false) =>
			Array.from({ length: 6 }, (_, i) => [
				{ start: i, end: i + 0.5, pitch },
				...(chord ? [{ start: i + 0.01, end: i + 0.5, pitch: pitch + 4 }] : [])
			]).flat()
		expect(
			melodyOf([
				{ name: "Piano", notes: part(48, true) },
				{ name: "Flute", notes: part(72) }
			])
		).toHaveLength(6)
		const named = melodyOf([
			{ name: "Strings", notes: part(80) },
			{ name: "Vocal melody", notes: part(60, true) }
		])
		expect(named).toHaveLength(6)
		expect(named[0]).toEqual({ start: 0, end: 0.5 })
		const commands = [60, 62].flatMap((number, i) => [
			Object.assign(new AudioCommand(), {
				type: NOTE_ON,
				number,
				velocity: 90,
				startAt: i,
				channel: 2
			}),
			Object.assign(new AudioCommand(), {
				type: NOTE_OFF,
				number,
				startAt: i + 0.5,
				channel: 2
			})
		])
		expect(commandParts(commands)).toEqual([
			{
				name: "",
				drums: false,
				notes: [
					{ start: 0, end: 0.5, pitch: 60 },
					{ start: 1, end: 1.5, pitch: 62 }
				]
			}
		])
	})

	it("cues each syllable, after one at the start that shows the first line coming", () => {
		const track = parseLrc("[00:01.00]Hi there")
		const cues = lyricCommands(track, "song")
		expect(cues.map((cue) => [cue.type, cue.startAt, cue.text, cue.lyric?.syllable])).toEqual([
			[LYRIC, 0, "", -1],
			[LYRIC, 1, "Hi", 0],
			[LYRIC, 1.5, "there", 1]
		])
		expect(cues.every((cue) => cue.lyric?.track === track)).toBe(true)
		// lyrics reach an output whatever channels it listens to
		expect(acceptsOutputChannel({ options: { receiveChannels: [4] } }, cues[1])).toBe(true)
	})
})