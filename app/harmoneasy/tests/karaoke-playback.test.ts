// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it } from "vitest"
import { Timer } from "netronome"
import AudioCommand from "audiobus/commands/audio-command"
import { LYRIC, NOTE_OFF, NOTE_ON } from "audiobus/commands/commands"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import { lyricCommands, midiLyrics, parseLrc } from "audiobus/formats/lyrics"
import InputMIDIFile from "audiobus/io/inputs/input-midi-file"
import { TransformerMIDIFilePlayer } from "audiobus/io/transformers/transformer-midi-file-player"
import OutputLyrics from "../source/libs/lyrics/output-lyrics"
import { KaraokeView } from "../source/libs/lyrics/lyrics-view"
import {
	EVENT_LYRICS_LINE,
	lyricsBus,
	type LyricsLineDetail
} from "../source/libs/lyrics/lyrics-bus"
import { groupMedia } from "../source/services/media-import"

const note = (type: string, number: number, startAt: number, channel = 1) =>
	Object.assign(new AudioCommand(), {
		type,
		number,
		velocity: type === NOTE_ON ? 100 : 0,
		startAt,
		channel
	})

/** Four half-second melody notes on channel 1, over a held chord on channel 2. */
const TUNE = [
	...[60, 62, 64, 65].flatMap((number, i) => [
		note(NOTE_ON, number, i * 0.5),
		note(NOTE_OFF, number, i * 0.5 + 0.4)
	]),
	...[48, 52].flatMap((number) => [note(NOTE_ON, number, 0, 2), note(NOTE_OFF, number, 2, 2)])
]

/** A one-track MIDI file: four quarter notes at 120 bpm, lyric events on each. */
function karaokeUrl(): string {
	const body: number[] = []
	const lyrics = ["Twin-", "kle ", "lit-", "tle"]
	for (let n = 0; n < 4; n++) {
		const text = [...new TextEncoder().encode(lyrics[n])]
		body.push(
			0,
			0xff,
			0x05,
			text.length,
			...text,
			0,
			0x90,
			60 + n,
			100,
			0x83,
			0x60,
			0x80,
			60 + n,
			0
		)
	}
	body.push(0, 0xff, 0x2f, 0)
	const bytes = [
		...[..."MThd"].map((c) => c.charCodeAt(0)),
		0,
		0,
		0,
		6,
		0,
		0,
		0,
		1,
		1,
		0xe0,
		...[..."MTrk"].map((c) => c.charCodeAt(0)),
		0,
		0,
		body.length >> 8,
		body.length & 0xff,
		...body
	]
	return `data:audio/midi;base64,${btoa(String.fromCharCode(...bytes))}`
}

const lyricsIn = (commands: IAudioCommand[]) =>
	commands.filter((command) => command.type === LYRIC).map((command) => command.text)

describe("a MIDI file input with lyrics", () => {
	it("plays each syllable as a lyric command just before its note, fitted to the melody", () => {
		const input = new InputMIDIFile({
			fileName: "Tune",
			commands: TUNE,
			lyrics: "Twinkle little"
		})
		expect(input.lyrics?.lines.map((line) => line.text)).toEqual(["Twinkle little"])
		const heard: IAudioCommand[] = []
		input.dispatch = (command) => void heard.push(command)
		input.startClock()
		input.updateTime(10)
		input.updateTime(12.5)
		expect(lyricsIn(heard)).toEqual(["", "Twin", "kle", "lit", "tle"])
		// the syllable comes just before the melody note it is sung on, at its time
		const second = heard.findIndex((command) => command.text === "kle")
		expect(heard[second + 1]).toMatchObject({ type: NOTE_ON, number: 62, startAt: 10.5 })
		expect(heard[second].startAt).toBe(10.5)
	})

	it("takes new lyrics, or none, and saves them as the file's text", () => {
		const input = new InputMIDIFile({ commands: TUNE })
		expect(input.lyrics).toBeUndefined()
		input.setLyrics("[00:00.50]Hello", "hello.lrc")
		expect(input.options).toMatchObject({ lyrics: "[00:00.50]Hello", lyricsName: "hello.lrc" })
		expect(input.lyrics?.lines[0].syllables[0].start).toBe(0.5)
		input.setLyrics(undefined)
		expect(input.lyrics).toBeUndefined()
		expect(input.options.lyrics).toBeUndefined()
	})
})

describe("the MIDI File Player with a karaoke file", () => {
	it("reads the file's own lyrics, and lights one syllable a key press in step mode", async () => {
		const player = new TransformerMIDIFilePlayer({ playbackMode: "step" })
		await player.loadMIDIFile(karaokeUrl())
		const press = (at: number) =>
			player.transform([note(NOTE_ON, 60, at), note(NOTE_OFF, 60, at + 0.1)], new Timer())
		const first = press(0)
		expect(lyricsIn(first)).toEqual(["", "Twin"])
		expect(lyricsIn(press(1))).toEqual(["kle"])
		expect(lyricsIn(press(2))).toEqual(["lit"])

		// a lyrics file takes the file's words' place, fitted to its melody
		player.setLyrics("One two three four")
		player.reset()
		expect(lyricsIn(press(3))).toEqual(["", "One"])
		player.destroy()
	})
})

describe("the Lyrics output singing a song's own lyrics", () => {
	const outputs: OutputLyrics[] = []
	afterEach(() => {
		outputs.splice(0).forEach((output) => output.destroy())
	})

	it("shows the line coming, lights each syllable, hands voices the line, and lets go on stop", () => {
		const output = new OutputLyrics({ subtitles: false })
		outputs.push(output)
		const track = parseLrc(
			"[ti:Twinkle]\n[00:01.00]<00:01.00>Twin<00:01.50>kle, <00:02.00>star!\n\n[00:04.00]Up above"
		)
		const cues = lyricCommands(track, "song")
		const fed: LyricsLineDetail[] = []
		const listen = (event: Event) => fed.push((event as CustomEvent<LyricsLineDetail>).detail)
		lyricsBus.addEventListener(EVENT_LYRICS_LINE, listen)
		try {
			output.sendCommand(cues[0])
			expect(output.state.mode).toBe("song")
			expect(output.state.title).toBe("Twinkle")
			expect(output.state.current).toBeUndefined()
			expect(output.state.next?.line.text).toBe("Twinkle, star!")
			expect(fed.map((line) => line.text)).toEqual(["Twinkle, star!"])
			expect(fed[0].syllables?.map((s) => [s.text, s.seconds])).toEqual([
				["Twin", 0.5],
				["kle", 0.5],
				["star", 1]
			])

			output.sendCommand(cues[2])
			expect(output.state.current).toMatchObject({ syllable: 1 })
			expect(output.state.current?.line.section.label).toBe("Part 1")
			// notes of the song do not move its words
			output.sendCommand(note(NOTE_ON, 60, 0))
			expect(output.state.current).toMatchObject({ syllable: 1 })

			output.sendCommand(cues[3])
			expect(output.state.next?.line.text).toBe("Up above")
			output.stopClock()
			expect(output.state.mode).not.toBe("song")
			expect(output.state.current).toBeUndefined()
		} finally {
			lyricsBus.removeEventListener(EVENT_LYRICS_LINE, listen)
		}
	})
})

it("pairs a lyrics file with the MIDI file of the same name dropped with it", () => {
	const file = (name: string) => new File(["x"], name)
	const song = file("twinkle.mid")
	const other = file("ode.mid")
	const words = file("twinkle.lrc")
	expect(groupMedia([other, song, words])).toEqual([
		{ media: other },
		{ media: song, lyrics: words }
	])
	const alone = file("words.txt")
	expect(groupMedia([alone])).toEqual([{ media: alone }])
})
describe("the karaoke presets", () => {
	const presetDevice = (file: string, id: string) =>
		JSON.parse(readFileSync(`presets/karaoke/${file}.json`, "utf8")).workspace.devices.find(
			(device: { id: string }) => device.id === id
		).definition

	it("fits Twinkle's lyrics file to its tune, a line a phrase", () => {
		const input = new InputMIDIFile(
			presetDevice("twinkle-twinkle-sing-along", "song-file").options
		)
		const lines = input.lyrics!.lines
		expect(lines).toHaveLength(6)
		expect(lines.map((line) => Number(line.start.toFixed(2)))).toEqual([
			0, 5.05, 10.11, 15.16, 20.21, 25.26
		])
		expect(lines[3].text).toBe("Like a diamond in the sky.")
	})

	it("ships a karaoke file of Frère Jacques with its French words", () => {
		const bytes = new Uint8Array(readFileSync("public/midi/frere-jacques.kar"))
		// 256 ticks a beat at 110 bpm
		const track = midiLyrics(bytes, (ticks) => (ticks / 256) * (60 / 110))!
		expect(track.title).toBe("Frère Jacques")
		expect(track.lines).toHaveLength(8)
		expect(track.lines[1].text).toBe("Dormez-vous? Dormez-vous?")
		expect(track.lines.map((line) => line.paragraph)).toEqual([0, 0, 0, 0, 1, 1, 1, 1])
	})
})
it("shows a song's line as karaoke, accented words and punctuation kept, the sung syllable lit", () => {
	const track = parseLrc("[00:01.00]<00:01.00>Frè<00:01.50>re <00:02.00>Jac<00:02.50>ques,")
	const output = new OutputLyrics({ subtitles: false })
	try {
		const cues = lyricCommands(track, "song")
		output.sendCommand(cues[0])
		output.sendCommand(cues[2])
		const view = new KaraokeView("test", false)
		view.render(output.state, { echoes: false, tempo: 120 })
		const spans = [...view.element.querySelectorAll<HTMLElement>(".lyrics-syl")]
		expect(spans.map((span) => span.textContent)).toEqual(["Frè", "re", "Jac", "ques"])
		expect(spans.map((span) => span.dataset.state ?? "")).toEqual(["sung", "now", "", ""])
		expect(view.element.querySelector(".lyrics-line-text")?.textContent).toBe("Frère Jacques,")
		expect(view.element.querySelector(".lyrics-karaoke-label")?.textContent).toBe("Lyrics")
	} finally {
		output.destroy()
	}
})