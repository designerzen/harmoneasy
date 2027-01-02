import {
	LyricSession,
	writeSong,
	type LyricLine,
	type LyricOptions,
	type LyricSection,
	type LyricSyllable,
	type VoiceId
} from "lyrics-generator/src/index.ts"
import type { DispatchRecord, EmotionFamily, Genre, Phrase } from "audiobus-input-composer"
import type { LyricCue, LyricsTrack } from "audiobus/formats/lyrics"

/** A written line and the section it belongs to. */
export interface SungLine {
	/** Stable while its phrase is revised or replayed: `${phrase}:${line}` (composer) or `${round}:${line}` (notes). */
	id: string
	section: LyricSection
	line: LyricLine
	/** A song's own words: its syllables' start and duration are seconds, not beats. */
	song?: boolean
}

export interface LyricCursor {
	line: SungLine
	/** The lead syllable sounding or last sung; -1 while only the backing vocal has started. */
	syllable: number
	/** The backing-vocal syllable sounding now, or -1. */
	echo: number
}

/**
 * composer: following a composer's phrases and notes. song: a song's own lyrics, lit as its
 * player sings them. notes: any notes advance the words.
 */
export type LyricMode = "idle" | "composer" | "song" | "notes"

export interface LyricState {
	mode: LyricMode
	title: string
	lines: readonly SungLine[]
	current?: LyricCursor
	next?: SungLine
	/** Whole beats until the next line starts while the lead rests (composer only). */
	countIn?: number
}

export interface FollowerSettings {
	voice: VoiceId | ""
	theme: string
	lyricSeed: string
	/** Used when no composer leads. */
	genre: Genre
	emotion: EmotionFamily
	intensity: number
	tempo: number
}

export interface FollowerHooks {
	changed(state: LyricState): void
	/** The line voices should sing next, sent before its first note where possible. */
	prepare?(line: SungLine): void
}

/** Note-ons closer together than this are one onset (a chord), in milliseconds. */
export const CHORD_WINDOW_MS = 35
/** Phrases kept per composer, so a follower that joins late can write the one already playing. */
const PHRASES_KEPT = 3
/** Lines kept while following an endless composer. */
const LINES_KEPT = 160
const EPSILON = 1e-3
const DEFAULT_SEED = "harmoneasy"
/** Notes this long after a song's last lyric sing written words again, in milliseconds. */
export const SONG_IDLE_MS = 20000
const NOTE_PARTS = ["melody", "bass", "harmony", "percussion", "pad", "answer"] as const

interface SongWords {
	track: LyricsTrack
	emotion: EmotionFamily
	intensity: number
	lines: SungLine[]
	/** Each line's syllables as shown: a lyric's own index to the one it lights. */
	shown: number[][]
}

/** Letters and numbers are sung; punctuation around a word is shown in the line, not lit. */
const SUNG = /[\p{L}\p{N}]/u

/** A song's own words as sung lines, a section a verse, timed in seconds. */
export function songLines(
	track: LyricsTrack,
	emotion: EmotionFamily,
	intensity: number
): Pick<SongWords, "lines" | "shown"> {
	const paragraphs = new Set(track.lines.map((line) => line.paragraph)).size
	const sections = new Map<number, LyricSection>()
	const lines: SungLine[] = []
	const shown: number[][] = []
	track.lines.forEach((source, index) => {
		let section = sections.get(source.paragraph)
		if (!section) {
			section = {
				phrase: source.paragraph,
				name: track.title || "Lyrics",
				role: "verse",
				start: source.start,
				length: 0,
				emotion,
				intensity,
				label: paragraphs > 1 ? `Part ${sections.size + 1}` : "",
				instrumental: false,
				lines: []
			}
			sections.set(source.paragraph, section)
		}
		const map: number[] = []
		const syllables: LyricSyllable[] = []
		source.syllables.forEach((syllable, s) => {
			const first = s === 0 || source.syllables[s - 1].wordEnd
			let text = syllable.text
			if (first) {
				text = text.replace(/^[^\p{L}\p{N}']+/u, "")
			}
			if (syllable.wordEnd) {
				text = text.replace(/[^\p{L}\p{N}']+$/u, "")
			}
			if (!SUNG.test(text)) {
				// a word end on punctuation ends the word before it
				if (syllable.wordEnd && syllables.length) {
					syllables[syllables.length - 1].wordEnd = true
				}
				map.push(Math.max(0, syllables.length - 1))
				return
			}
			map.push(syllables.length)
			syllables.push({
				text,
				wordEnd: syllable.wordEnd,
				start: syllable.start,
				duration: Math.max(0, syllable.end - syllable.start),
				noteIds: [`${index}:${s}`],
				stress: 0
			})
		})
		const line: LyricLine = {
			text: source.text,
			scheme: "X",
			endWord: syllables.at(-1)?.text ?? "",
			start: source.start,
			end: source.end,
			target: syllables.length,
			syllables
		}
		section.lines.push(line)
		section.length = source.end - section.start
		lines.push({ id: `song:${index}`, section, line, song: true })
		shown.push(map)
	})
	return { lines, shown }
}

const isNoteOn = (bytes: readonly number[]) => (bytes[0] & 0xf0) === 0x90 && (bytes[2] ?? 0) > 0
const notesFor = (line: LyricLine, index: number) =>
	Math.max(1, line.syllables[index]?.noteIds.length ?? 1)

/**
 * The words a voice sings for a line: its text, with a lone "-" for every extra note of a
 * melisma, so a voice that takes one syllable per note keeps pace with the lyric.
 */
export function singableText(line: LyricLine): string {
	const extras: number[] = []
	let extra = 0
	for (const syllable of line.syllables) {
		extra += Math.max(0, syllable.noteIds.length - 1)
		if (syllable.wordEnd) {
			extras.push(extra)
			extra = 0
		}
	}
	let word = 0
	return line.text
		.split(/\s+/)
		.filter(Boolean)
		.map((token) => {
			if (!/[A-Za-z]/.test(token)) {
				return token
			}
			const held = extras[word++] ?? 0
			return held ? `${token} ${Array(held).fill("-").join(" ")}` : token
		})
		.join(" ")
}

/**
 * Writes lyrics and follows the music with them. While a composer leads (its notes reach this
 * follower) the words are written to each phrase's melody and lit by the composer's own notes;
 * otherwise a planned song is sung one syllable per note onset.
 */
export class LyricFollower {
	#settings: () => FollowerSettings
	#hooks: FollowerHooks
	#mode: LyricMode = "idle"
	#current?: LyricCursor
	#fed?: string
	#feedTimer?: ReturnType<typeof setTimeout>

	// following a composer
	#sources = new Set<string>()
	#phrases = new Map<string, Phrase[]>()
	#follow?: string
	#playing = false
	#session?: LyricSession
	#lines: SungLine[] = []
	#byNote = new Map<string, { line: SungLine; syllable: number; echo: boolean }>()
	#beat = 0
	#countIn?: number

	// following a song's own lyrics
	#song?: SongWords
	#songNext?: SungLine
	#lastCue = -Infinity

	// following notes
	#plan?: { lines: SungLine[]; title: string; round: number }
	#planned = false
	#line = 0
	#syllable = -1
	#held = 0
	#lastOnset = -Infinity

	constructor(settings: () => FollowerSettings, hooks: FollowerHooks) {
		this.#settings = settings
		this.#hooks = hooks
	}

	get mode(): LyricMode {
		return this.#mode
	}

	/** The composer being followed, if any. */
	get following(): string | undefined {
		return this.#mode === "composer" ? this.#follow : undefined
	}

	get state(): LyricState {
		if (this.#mode === "composer") {
			return {
				mode: this.#mode,
				title: this.#session?.title ?? "",
				lines: this.#lines,
				current: this.#current,
				next: this.#nextComposerLine(),
				countIn: this.#countIn
			}
		}
		if (this.#mode === "song" && this.#song) {
			const { lines, track } = this.#song
			const index = this.#current ? lines.indexOf(this.#current.line) : -1
			return {
				mode: this.#mode,
				title: track.title ?? "",
				lines,
				current: this.#current,
				next: this.#current ? lines[index + 1] : this.#songNext
			}
		}
		const plan = this.#plan
		return {
			mode: this.#mode,
			title: plan?.title ?? "",
			lines: plan?.lines ?? [],
			current: this.#current,
			next: this.#nextPlannedLine()
		}
	}

	#lyricOptions(round = 0): LyricOptions {
		const { voice, theme, lyricSeed } = this.#settings()
		const seed = lyricSeed.trim()
		return {
			voice: voice || undefined,
			theme: theme.trim() || undefined,
			lyricSeed: round ? `${seed || DEFAULT_SEED}-${round}` : seed || undefined
		}
	}

	#emit(): void {
		this.#hooks.changed(this.state)
	}

	/** Hand voices the line to sing next, once, after the current task (so a note in flight keeps its word). */
	#prepare(line: SungLine | undefined, now = false): void {
		clearTimeout(this.#feedTimer)
		if (!line || line.id === this.#fed || !this.#hooks.prepare) {
			return
		}
		const feed = () => {
			this.#fed = line.id
			this.#hooks.prepare?.(line)
		}
		if (now) {
			feed()
		} else {
			this.#feedTimer = setTimeout(feed, 0)
		}
	}

	/** After the cursor moves: on the last note of a line, the next line is readied for voices. */
	#afterMove(next: SungLine | undefined, syllableDone: boolean): void {
		const cursor = this.#current
		if (!cursor) {
			return
		}
		// a backing vocal answers a line already sung: the next line may be fed already
		if (cursor.echo >= 0) {
			return
		}
		if (cursor.line.id !== this.#fed && cursor.syllable >= 0) {
			// joined mid-line: better late than never
			this.#prepare(cursor.line, true)
		}
		const last = cursor.line.line.syllables.length - 1
		if (cursor.syllable === last && syllableDone) {
			this.#prepare(next)
		}
	}

	// ---------- following a composer ----------

	/** A composer announced a phrase it is about to play. */
	composerPhrase(source: string, phrase: Phrase): void {
		this.#sources.add(source)
		const kept = (this.#phrases.get(source) ?? []).filter(
			(p) => (p.songPosition ?? p.index) !== (phrase.songPosition ?? phrase.index)
		)
		kept.push(phrase)
		this.#phrases.set(source, kept.slice(-PHRASES_KEPT))
		if (source === this.#follow && this.#mode === "composer") {
			this.#write(phrase)
			this.#emit()
		}
	}

	/** A composer dispatched a note. */
	composerNote(source: string, record: DispatchRecord): void {
		this.#sources.add(source)
		if (source !== this.#follow || this.#mode !== "composer" || !isNoteOn(record.bytes)) {
			return
		}
		this.#beat = record.beat
		const before = this.#current
		const countIn = this.#countIn
		const hit = this.#byNote.get(record.eventId)
		let syllableDone = true
		if (hit) {
			// a melisma's syllable is done on its last note
			syllableDone =
				hit.echo || hit.line.line.syllables[hit.syllable]?.noteIds.at(-1) === record.eventId
			const same = before?.line === hit.line
			this.#current = {
				line: hit.line,
				syllable: hit.echo
					? same
						? before.syllable
						: hit.line.line.syllables.length - 1
					: hit.syllable,
				echo: hit.echo ? hit.syllable : -1
			}
		} else {
			this.#followBeat(record.beat)
		}
		this.#countIn = this.#leadIn()
		if (this.#current !== before || this.#countIn !== countIn) {
			this.#afterMove(this.#nextComposerLine(), syllableDone)
			this.#emit()
		}
	}

	/** A composer started or stopped. */
	composerState(source: string, playing: boolean): void {
		this.#sources.add(source)
		if (source !== this.#follow) {
			return
		}
		if (playing) {
			this.#playing = true
			return
		}
		// Stopped: the next start composes afresh, and so do the words.
		this.#playing = false
		this.#phrases.delete(source)
		this.#follow = undefined
		this.#leaveComposer()
		this.#emit()
	}

	/** Whether this source is a composer announcing its phrases. */
	isComposer(source: string | undefined): boolean {
		return source !== undefined && this.#sources.has(source)
	}

	/** A composer's notes reach this follower: follow its song from now on. */
	adopt(source: string): void {
		if (this.#follow === source && this.#mode === "composer") {
			return
		}
		this.#follow = source
		this.#playing = true
		this.#mode = "composer"
		this.#resetComposer()
		for (const phrase of this.#phrases.get(source) ?? []) {
			this.#write(phrase)
		}
		this.#emit()
	}

	#resetComposer(): void {
		this.#session = undefined
		this.#lines = []
		this.#byNote.clear()
		this.#current = undefined
		this.#countIn = undefined
		this.#fed = undefined
	}

	#leaveComposer(): void {
		this.#resetComposer()
		this.#mode = this.#plan ? "notes" : "idle"
		this.#song = undefined
		this.#line = 0
		this.#syllable = -1
		this.#held = 0
	}

	#write(phrase: Phrase): void {
		this.#session ??= new LyricSession(phrase.options, this.#lyricOptions())
		const section = this.#session.phrase(phrase)
		const prefix = `${section.phrase}:`
		const lines = this.#lines.filter((line) => !line.id.startsWith(prefix))
		section.lines.forEach((line, index) => lines.push({ id: prefix + index, section, line }))
		lines.sort((a, b) => a.line.start - b.line.start)
		this.#lines = lines.slice(-LINES_KEPT)
		this.#byNote.clear()
		for (const sung of this.#lines) {
			sung.line.syllables.forEach((syllable, index) => {
				for (const id of syllable.noteIds) {
					// a split note carries several syllables: it lights the first
					if (!this.#byNote.has(id)) {
						this.#byNote.set(id, { line: sung, syllable: index, echo: false })
					}
				}
			})
			sung.line.echo?.syllables.forEach((syllable, index) => {
				for (const id of syllable.noteIds) {
					this.#byNote.set(id, { line: sung, syllable: index, echo: true })
				}
			})
		}
		// a revised phrase keeps its words: keep the cursor on the rewritten line
		const current = this.#current
		if (current) {
			const line = this.#lines.find((sung) => sung.id === current.line.id)
			this.#current = line ? { ...current, line } : undefined
		}
		if (!this.#current) {
			this.#prepare(this.#nextComposerLine(), true)
		}
	}

	/** Rap and spoken lines have no melody notes: follow the beat through them instead. */
	#followBeat(beat: number): void {
		const line = this.#lines.find(
			(sung) =>
				sung.line.start <= beat + EPSILON &&
				beat <= sung.line.end + EPSILON &&
				sung.line.syllables.some((syllable) => !syllable.noteIds.length)
		)
		if (!line) {
			return
		}
		let syllable = -1
		line.line.syllables.forEach((s, index) => {
			if (!s.noteIds.length && s.start <= beat + EPSILON) {
				syllable = index
			}
		})
		const current = this.#current
		if (syllable >= 0 && (current?.line !== line || current.syllable !== syllable)) {
			this.#current = { line, syllable, echo: -1 }
		}
	}

	#nextComposerLine(): SungLine | undefined {
		const current = this.#current
		if (current) {
			const index = this.#lines.indexOf(current.line)
			return this.#lines[index + 1]
		}
		return this.#lines.find((sung) => sung.line.end > this.#beat)
	}

	/** Beats left before the next line while the lead rests, counted down from four. */
	#leadIn(): number | undefined {
		const current = this.#current
		if (current && this.#beat < current.line.line.end) {
			return undefined
		}
		const next = this.#nextComposerLine()
		if (!next) {
			return undefined
		}
		const beats = Math.ceil(next.line.start - this.#beat - EPSILON)
		return beats >= 1 && beats <= 4 ? beats : undefined
	}

	// ---------- following a song's own lyrics ----------

	#songWords(track: LyricsTrack): SongWords {
		const { emotion, intensity } = this.#settings()
		const song = this.#song
		if (song?.track === track && song.emotion === emotion && song.intensity === intensity) {
			return song
		}
		return { track, emotion, intensity, ...songLines(track, emotion, intensity) }
	}

	/**
	 * A song's player reached a syllable of its lyrics (or, at -1, the start of a line): light it.
	 * Returns whether the words moved. A composer that leads keeps the words it writes.
	 */
	songCue(cue: LyricCue, now: number): boolean {
		if (this.#mode === "composer" && this.#playing) {
			return false
		}
		this.#lastCue = now
		const song = this.#songWords(cue.track)
		if (song !== this.#song) {
			this.#fed = undefined
		}
		this.#song = song
		this.#mode = "song"
		const line = song.lines[cue.line]
		if (!line) {
			return false
		}
		if (cue.syllable < 0) {
			this.#current = undefined
			this.#songNext = line
			this.#prepare(line, true)
		} else {
			this.#current = {
				line,
				syllable: song.shown[cue.line]?.[cue.syllable] ?? 0,
				echo: -1
			}
			this.#songNext = undefined
			// the lyric's own last syllable, though punctuation after it is not lit
			const last = cue.syllable === cue.track.lines[cue.line].syllables.length - 1
			if (line.id !== this.#fed) {
				this.#prepare(line, true)
			}
			if (last) {
				this.#prepare(song.lines[cue.line + 1])
			}
		}
		this.#emit()
		return true
	}

	/** The song stopped: its words go, and notes write words again. */
	stopSong(): void {
		if (this.#mode !== "song") {
			return
		}
		this.#song = undefined
		this.#songNext = undefined
		this.#current = undefined
		this.#fed = undefined
		this.#mode = this.#plan ? "notes" : "idle"
		this.#line = 0
		this.#syllable = -1
		this.#held = 0
		this.#emit()
	}

	// ---------- following notes ----------

	/** Write the song notes will sing, if it is not written yet. */
	plan(round = this.#plan?.round ?? 0): void {
		const settings = this.#settings()
		const seed = settings.lyricSeed.trim() || DEFAULT_SEED
		const { song } = writeSong(
			{
				seed,
				genre: settings.genre,
				emotion: settings.emotion,
				intensity: settings.intensity,
				tempo: Math.round(Math.min(240, Math.max(30, settings.tempo || 120))),
				form: "song",
				songLength: "standard",
				parts: [...NOTE_PARTS]
			},
			this.#lyricOptions(round)
		)
		const lines: SungLine[] = []
		for (const section of song.sections) {
			section.lines.forEach((line, index) =>
				lines.push({ id: `${round}:${section.phrase}:${index}`, section, line })
			)
		}
		this.#plan = { lines, title: song.title, round }
		this.#planned = true
		if (this.#mode === "idle") {
			this.#mode = "notes"
		}
		if (this.#mode === "notes" && !this.#current) {
			this.#prepare(this.#nextPlannedLine(), true)
		}
	}

	/** A note started. Returns whether it moved the words. */
	note(now: number, source?: string): boolean {
		if (this.isComposer(source)) {
			this.adopt(source!)
			return false
		}
		if (this.#mode === "composer" && this.#playing) {
			return false
		}
		if (this.#mode === "song") {
			// a song's notes are sung to its own words, until it has been quiet a while
			if (now - this.#lastCue < SONG_IDLE_MS) {
				return false
			}
			this.stopSong()
		}
		if (now - this.#lastOnset < CHORD_WINDOW_MS) {
			return false
		}
		this.#lastOnset = now
		if (!this.#planned) {
			this.plan()
		}
		const lines = this.#plan!.lines
		if (!lines.length) {
			return false
		}
		this.#mode = "notes"
		if (this.#held > 0) {
			// a melisma: the same syllable carries on to this note
			this.#held--
			this.#afterMove(this.#nextPlannedLine(), this.#held === 0)
			this.#emit()
			return true
		}
		let line = lines[this.#line]
		if (this.#syllable + 1 >= (line?.line.syllables.length ?? 0)) {
			this.#line++
			this.#syllable = -1
			if (this.#line >= lines.length) {
				// the song is sung: write the next one, new words to the same feeling
				this.plan(this.#plan!.round + 1)
				this.#line = 0
			}
			line = this.#plan!.lines[this.#line]
		}
		this.#syllable++
		this.#held = notesFor(line.line, this.#syllable) - 1
		this.#current = { line, syllable: this.#syllable, echo: -1 }
		this.#afterMove(this.#nextPlannedLine(), this.#held === 0)
		this.#emit()
		return true
	}

	#nextPlannedLine(): SungLine | undefined {
		const lines = this.#plan?.lines
		if (!lines?.length) {
			return undefined
		}
		return this.#current ? lines[this.#line + 1] : lines[this.#line]
	}

	/** Sing the planned song from its first line again. */
	restart(): void {
		this.#line = 0
		this.#syllable = -1
		this.#held = 0
		this.#current = undefined
		this.#fed = undefined
		if (this.#mode !== "composer") {
			this.#prepare(this.#nextPlannedLine(), true)
		}
		this.#emit()
	}

	/** The words' settings changed: write them again, keeping the place in the music. */
	rewrite(): void {
		this.#fed = undefined
		if (this.#mode === "song" && this.#song) {
			const place = this.#current
			const next = this.#songNext
			const song = this.#songWords(this.#song.track)
			const at = (line?: SungLine) =>
				line ? song.lines[this.#song!.lines.indexOf(line)] : undefined
			this.#current =
				place && at(place.line) ? { ...place, line: at(place.line)! } : undefined
			this.#songNext = at(next)
			this.#song = song
		}
		if (this.#mode === "composer" && this.#follow) {
			const cursor = this.#current
			this.#resetComposer()
			for (const phrase of this.#phrases.get(this.#follow) ?? []) {
				this.#write(phrase)
			}
			if (cursor) {
				const line = this.#lines.find((sung) => sung.id === cursor.line.id)
				this.#current = line ? { ...cursor, line } : undefined
			}
		}
		if (this.#planned) {
			const place = { line: this.#line, syllable: this.#syllable }
			this.plan(this.#plan?.round ?? 0)
			const lines = this.#plan!.lines
			this.#line = Math.min(place.line, Math.max(0, lines.length - 1))
			this.#syllable = Math.min(
				place.syllable,
				(lines[this.#line]?.line.syllables.length ?? 0) - 1
			)
			this.#held = 0
			if (this.#mode === "notes" && this.#current) {
				this.#current = lines[this.#line]
					? { line: lines[this.#line], syllable: this.#syllable, echo: -1 }
					: undefined
			}
		}
		this.#emit()
	}

	destroy(): void {
		clearTimeout(this.#feedTimer)
		this.#hooks = { changed: () => {} }
	}
}