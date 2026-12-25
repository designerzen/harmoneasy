// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
	compose,
	COMPOSER_NOTE,
	COMPOSER_PHRASE,
	COMPOSER_STATE_CHANGE,
	FAMILIES,
	type Phrase
} from "audiobus-input-composer"
import type { LyricLine } from "lyrics-generator/src/index.ts"
import { getOutputDefinition } from "audiobus/io/output-definitions"
import { announceComposer } from "audiobus/io/inputs/composer-bus"
import { NOTE_ON } from "audiobus/commands/commands"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import { LYRICS_OUTPUT_ID } from "../source/libs/lyrics-output"
import {
	LyricFollower,
	singableText,
	type FollowerSettings,
	type LyricState,
	type SungLine
} from "../source/libs/lyrics/lyric-follower"
import OutputLyrics, { sanitizeLyricsSettings } from "../source/libs/lyrics/output-lyrics"
import { EVENT_LYRICS_LINE, lyricsBus } from "../source/libs/lyrics/lyrics-bus"
import { linkLyricsToVoices, type LyricsLine } from "../source/services/lyrics-voices"

const SETTINGS: FollowerSettings = {
	voice: "",
	theme: "",
	lyricSeed: "test-words",
	genre: "pop",
	emotion: "joy",
	intensity: 0.5,
	tempo: 120
}

const noteOn = (from = "keyboard"): IAudioCommand =>
	({ type: NOTE_ON, number: 60, velocity: 100, from }) as IAudioCommand

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

/** The first composed phrases whose lyrics have melody notes to follow. */
function sungPhrases(): Phrase[] {
	const score = compose({
		seed: "lyrics-test",
		genre: "pop",
		emotion: "joy",
		intensity: 0.6,
		form: "song",
		songLength: "short",
		parts: ["melody", "bass", "harmony", "percussion", "answer"]
	})
	return score.phrases.filter((phrase) => phrase.events.some((e) => e.part === "melody"))
}

afterEach(() => {
	document.body.replaceChildren()
	vi.useRealTimers()
})

describe("Lyrics output", () => {
	it("is registered as a visual output", () => {
		const definition = getOutputDefinition(LYRICS_OUTPUT_ID)
		expect(definition?.name).toBe("Lyrics")
		expect(definition?.type).toBe("visual")
	})

	it("keeps only settings it can use", () => {
		const settings = sanitizeLyricsSettings({
			voice: "nope",
			genre: "trap",
			emotion: "sadness",
			intensity: 4,
			position: "middle",
			size: "large",
			feedVoices: "yes"
		})
		expect(settings.voice).toBe("")
		expect(settings.genre).toBe("trap")
		expect(settings.emotion).toBe("sadness")
		expect(settings.intensity).toBe(1)
		expect(settings.position).toBe("bottom")
		expect(settings.size).toBe("large")
		expect(settings.feedVoices).toBe(true)
	})
})

describe("Singable text", () => {
	it("adds a lone hyphen for each extra note of a melisma", () => {
		const line = {
			text: "Hold on, baby",
			syllables: [
				{
					text: "hold",
					wordEnd: true,
					start: 0,
					duration: 1,
					noteIds: ["a", "b", "c"],
					stress: 1
				},
				{ text: "on", wordEnd: true, start: 1, duration: 1, noteIds: ["d"], stress: 0 },
				{
					text: "ba",
					wordEnd: false,
					start: 2,
					duration: 1,
					noteIds: ["e", "f"],
					stress: 1
				},
				{ text: "by", wordEnd: true, start: 3, duration: 1, noteIds: ["g"], stress: 0 }
			]
		} as unknown as LyricLine
		expect(singableText(line)).toBe("Hold - - on, baby -")
	})
})

describe("Following notes", () => {
	it("sings one syllable per onset, counts a chord once and readies the next line", () => {
		const states: LyricState[] = []
		const prepared: SungLine[] = []
		const follower = new LyricFollower(() => SETTINGS, {
			changed: (state) => states.push(state),
			prepare: (line) => prepared.push(line)
		})
		follower.plan()
		const first = follower.state.next!
		expect(first).toBeTruthy()
		// the first line is ready for voices before any note
		expect(prepared[0]?.id).toBe(first.id)

		expect(follower.note(0)).toBe(true)
		expect(follower.state.current).toMatchObject({ line: first, syllable: 0 })
		// a second note of the same chord does not move the words
		expect(follower.note(10)).toBe(false)

		let time = 100
		const notes = (line: SungLine) =>
			line.line.syllables.reduce((sum, s) => sum + Math.max(1, s.noteIds.length), 0)
		for (let i = 1; i < notes(first); i++) {
			follower.note((time += 100))
		}
		const last = first.line.syllables.length - 1
		expect(follower.state.current).toMatchObject({ line: first, syllable: last })
		follower.note((time += 100))
		expect(follower.state.current?.line).not.toBe(first)
		expect(follower.state.current?.syllable).toBe(0)
		expect(states.length).toBeGreaterThan(2)
	})

	it("starts again from the top", () => {
		const follower = new LyricFollower(() => SETTINGS, { changed: () => {} })
		follower.plan()
		follower.note(0)
		follower.note(100)
		follower.restart()
		expect(follower.state.current).toBeUndefined()
		follower.note(200)
		expect(follower.state.current?.syllable).toBe(0)
		expect(follower.state.current?.line).toBe(follower.state.lines[0])
	})
})

describe("Following a composer", () => {
	it("writes each phrase to its melody and lights the syllable on its note", () => {
		const follower = new LyricFollower(() => SETTINGS, { changed: () => {} })
		const [phrase] = sungPhrases()
		follower.composerPhrase("composer-1", phrase)
		expect(follower.mode).toBe("idle")
		// its notes reach the follower: from now on it follows that composer
		expect(follower.note(0, "composer-1")).toBe(false)
		expect(follower.mode).toBe("composer")
		const state = follower.state
		const line = state.lines.find((l) => l.line.syllables.some((s) => s.noteIds.length))!
		expect(line).toBeTruthy()
		const index = line.line.syllables.findIndex((s) => s.noteIds.length)
		const syllable = line.line.syllables[index]
		const event = phrase.events.find((e) => e.id === syllable.noteIds[0])!
		follower.composerNote("composer-1", {
			beat: event.start,
			time: 0,
			bytes: [0x90, event.pitch, 100],
			eventId: event.id
		})
		expect(follower.state.current).toMatchObject({ syllable: index })
		expect(follower.state.current?.line.id).toBe(line.id)
		// another composer's notes are not this song's
		follower.composerNote("composer-2", {
			beat: event.start + 1,
			time: 0,
			bytes: [0x90, 60, 100],
			eventId: "elsewhere"
		})
		expect(follower.state.current?.line.id).toBe(line.id)
	})

	it("readies the next line after the last lead note and keeps it through backing vocals", async () => {
		const prepared: string[] = []
		const follower = new LyricFollower(() => SETTINGS, {
			changed: () => {},
			prepare: (line) => prepared.push(line.id)
		})
		const phrases = sungPhrases()
		for (const phrase of phrases) {
			follower.composerPhrase("c", phrase)
		}
		follower.adopt("c")
		const lines = follower.state.lines
		const index = lines.findIndex((l, i) => l.line.echo && lines[i + 1])
		expect(index).toBeGreaterThanOrEqual(0)
		const line = lines[index]
		const phrase = phrases.find((p) => line.id.startsWith(`${p.songPosition ?? p.index}:`))!
		const record = (eventId: string) => {
			const event = phrase.events.find((e) => e.id === eventId)!
			return { beat: event.start, time: 0, bytes: [0x90, event.pitch, 100], eventId }
		}
		for (const syllable of line.line.syllables) {
			for (const id of syllable.noteIds) {
				follower.composerNote("c", record(id))
			}
		}
		await settle()
		expect(prepared.at(-1)).toBe(lines[index + 1].id)
		const echo = line.line.echo!.syllables[0].noteIds[0]
		follower.composerNote("c", record(echo))
		await settle()
		expect(follower.state.current?.echo).toBe(0)
		expect(prepared.at(-1)).toBe(lines[index + 1].id)
	})

	it("ignores plain notes while a composer leads and lets go when it stops", () => {
		const follower = new LyricFollower(() => SETTINGS, { changed: () => {} })
		const [phrase] = sungPhrases()
		follower.composerPhrase("c", phrase)
		follower.composerState("c", true)
		follower.note(0, "c")
		expect(follower.note(100, "keyboard")).toBe(false)
		follower.composerState("c", false)
		expect(follower.mode).not.toBe("composer")
		expect(follower.note(300, "keyboard")).toBe(true)
		expect(follower.mode).toBe("notes")
	})
})

describe("Lyrics output on screen", () => {
	it("shows karaoke subtitles while notes move the words and removes them when destroyed", async () => {
		const output = new OutputLyrics({ lyricSeed: "screen", getBpm: () => 100 })
		await settle()
		output.sendCommand(noteOn())
		const strip = document.querySelector<HTMLElement>(
			'#lyrics-subtitles [data-zone="bottom"] .lyrics-strip'
		)
		expect(strip).toBeTruthy()
		expect(strip!.dataset.size).toBe("medium")
		expect(strip!.querySelector('.lyrics-syl[data-state="now"]')).toBeTruthy()
		// the next line waits in the other row
		expect(strip!.querySelectorAll(".lyrics-line").length).toBe(2)
		output.destroy()
		expect(document.getElementById("lyrics-subtitles")).toBeNull()
	})

	it("follows a composer announced on the bus", async () => {
		const output = new OutputLyrics({ lyricSeed: "bus" })
		const [phrase] = sungPhrases()
		announceComposer(COMPOSER_PHRASE, "bus-composer", phrase)
		announceComposer(COMPOSER_STATE_CHANGE, "bus-composer", { playing: true })
		output.sendCommand(noteOn("bus-composer"))
		const melody = phrase.events.find((e) => e.part === "melody")!
		announceComposer(COMPOSER_NOTE, "bus-composer", {
			beat: melody.start,
			time: 0,
			bytes: [0x90, melody.pitch, 100],
			eventId: melody.id
		})
		expect(output.state.mode).toBe("composer")
		expect(output.state.lines.length).toBeGreaterThan(0)
		const panel = await output.createGui()
		expect(panel.querySelector(".lyrics-status")?.textContent).toMatch(/composer/i)
		expect(panel.querySelector(".lyrics-sheet-line")).toBeTruthy()
		output.destroy()
	})

	it("keeps its settings for the workspace", () => {
		const output = new OutputLyrics({
			theme: "harbour lights",
			size: "small",
			subtitles: false
		})
		expect(output.options).toMatchObject({
			theme: "harbour lights",
			size: "small",
			subtitles: false
		})
		output.configure({ position: "top" })
		expect(output.options.position).toBe("top")
		output.destroy()
	})
})

describe("Lyrics as the voices' input", () => {
	function voice(own = "Hello there") {
		let live: string | undefined
		let feeling: LyricsLine | undefined
		return {
			uuid: "voice",
			singLyrics: (text: string | undefined, felt?: LyricsLine) => {
				live = text
				feeling = felt
			},
			get lyrics() {
				return live ?? own
			},
			get feeling() {
				return feeling
			},
			get own() {
				return own
			}
		}
	}

	it("hands each line to voices in the same chain and gives their words back", async () => {
		const output = new OutputLyrics({ lyricSeed: "voices" })
		const singer = voice()
		const elsewhere = voice("Mine")
		const manager = {
			entries: [
				["a", { outputs: [output, singer] }],
				["b", { outputs: [elsewhere] }]
			]
		} as unknown as IOChainManager
		const unlink = linkLyricsToVoices(manager)
		// the output readies its own first line first
		await settle()
		lyricsBus.dispatchEvent(
			new CustomEvent(EVENT_LYRICS_LINE, {
				detail: { source: output as IAudioOutput, text: "Golden harbour -" }
			})
		)
		await settle()
		expect(singer.lyrics).toBe("Golden harbour -")
		// the voice's own words are not touched, so nothing is saved
		expect(singer.own).toBe("Hello there")
		expect(elsewhere.lyrics).toBe("Mine")
		output.configure({ feedVoices: false })
		await settle()
		expect(singer.lyrics).toBe("Hello there")
		unlink()
		output.destroy()
	})

	it("gives voices that sing only vowels a vowel a note, and their own colour back", async () => {
		const output = new OutputLyrics({ lyricSeed: "vowels" })
		const sung: (readonly string[] | undefined)[] = []
		const trombone = {
			uuid: "trombone",
			singVowels: (vowels?: readonly string[]) => sung.push(vowels)
		}
		const unlink = linkLyricsToVoices({
			entries: [["a", { outputs: [output, trombone] }]]
		} as unknown as IOChainManager)
		await settle()
		lyricsBus.dispatchEvent(
			new CustomEvent(EVENT_LYRICS_LINE, {
				detail: {
					source: output as IAudioOutput,
					text: "Golden harbour -",
					syllables: [
						{ text: "gol", wordEnd: false, notes: 1, seconds: 0.5 },
						{ text: "den", wordEnd: true, notes: 1, seconds: 0.5 },
						{ text: "har", wordEnd: false, notes: 1, seconds: 0.5 },
						{ text: "bour", wordEnd: true, notes: 2, seconds: 1 }
					]
				}
			})
		)
		await settle()
		const vowels = sung.at(-1)!
		// a vowel for each note, the melisma's extra one too, in IPA
		expect(vowels).toHaveLength(5)
		expect(vowels.at(-1)).toBe(vowels.at(-2))
		expect(vowels.every((vowel) => /^[iɪeɛæaɑɔoʊuʌəɜ]$/.test(vowel))).toBe(true)
		unlink()
		expect(sung.at(-1)).toBeUndefined()
		output.destroy()
	})

	it("feeds the first line before the first note", async () => {
		const output = new OutputLyrics({ lyricSeed: "first" })
		const singer = voice()
		const unlink = linkLyricsToVoices({
			entries: [["a", { outputs: [output, singer] }]]
		} as unknown as IOChainManager)
		await settle()
		await settle()
		expect(singer.lyrics).not.toBe("Hello there")
		expect(singer.lyrics.length).toBeGreaterThan(0)
		// with the feeling of its section, so a voice can sing it in that mood
		expect(FAMILIES).toContain(singer.feeling?.emotion)
		expect(singer.feeling?.intensity).toBeGreaterThanOrEqual(0)
		// and its syllables, timed, for a voice that sings one a note
		const syllables = singer.feeling?.syllables ?? []
		expect(syllables.length).toBeGreaterThan(0)
		expect(syllables.map((syllable) => syllable.text).join("")).toMatch(/[a-z]/i)
		expect(syllables.at(-1)?.wordEnd).toBe(true)
		expect(syllables.every((syllable) => syllable.seconds > 0)).toBe(true)
		unlink()
		expect(singer.lyrics).toBe("Hello there")
		output.destroy()
	})
})