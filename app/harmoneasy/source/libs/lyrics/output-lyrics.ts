import {
	COMPOSER_NOTE,
	COMPOSER_PHRASE,
	COMPOSER_STATE_CHANGE,
	FAMILIES,
	GENRES,
	type DispatchRecord,
	type EmotionFamily,
	type Genre,
	type Phrase
} from "audiobus-input-composer"
import { VOICES, type VoiceId } from "lyrics-generator/src/index.ts"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import { NOTE_ON } from "audiobus/commands/commands"
import { isLyricCommand } from "audiobus/formats/lyrics"
import { composerBus, type ComposerBusDetail } from "audiobus/io/inputs/composer-bus"
import {
	action,
	changed,
	devicePanel,
	gadgetInput,
	gadgetSelect,
	gadgetSwitch,
	loadSliderGadget
} from "audiobus/io/device-controls"
import { EVENT_CHANGE, EVENT_CONFIGURATION_CHANGED } from "audiobus/events/event-constants"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import { LyricFollower, singableText, type LyricState, type SungLine } from "./lyric-follower"
import {
	EVENT_LYRICS_LINE,
	EVENT_LYRICS_RELEASE,
	lyricsBus,
	type LyricsLineDetail,
	type LyricsReleaseDetail
} from "./lyrics-bus"
import {
	KaraokeView,
	LyricSheet,
	placeStrip,
	sectionLabel,
	removeStrip,
	type KaraokeOptions,
	type SubtitlePosition,
	type SubtitleSize
} from "./lyrics-view"

export interface LyricsSettings {
	/** Lyrical voice; empty follows the genre. */
	voice: VoiceId | ""
	/** A word or phrase to build the hook around. */
	theme: string
	/** Different words to the same music. */
	lyricSeed: string
	/** The feeling and style of the words when no composer leads. */
	genre: Genre
	emotion: EmotionFamily
	intensity: number
	/** Voice outputs in the same chains sing these words. */
	feedVoices: boolean
	/** Subtitles over the whole app, not only in this node. */
	subtitles: boolean
	position: SubtitlePosition
	size: SubtitleSize
	/** Show backing vocals beside the line. */
	echoes: boolean
}

export const DEFAULT_LYRICS_SETTINGS: LyricsSettings = {
	voice: "",
	theme: "",
	lyricSeed: "",
	genre: "pop",
	emotion: "joy",
	intensity: 0.5,
	feedVoices: true,
	subtitles: true,
	position: "bottom",
	size: "medium",
	echoes: true
}

const POSITIONS: readonly SubtitlePosition[] = ["bottom", "top"]
const SIZES: readonly SubtitleSize[] = ["small", "medium", "large"]
const WORD_SEEDS = [
	"ember",
	"harbour",
	"lantern",
	"meridian",
	"thistle",
	"cobalt",
	"saffron",
	"willow",
	"quarry",
	"marigold",
	"static",
	"velvet",
	"tundra",
	"orchard",
	"beacon",
	"driftwood"
]
/** Subtitles leave the screen this long after the music stops moving the words. */
export const SUBTITLE_IDLE_MS = 8000

const titleCase = (text: string) => text.replace(/(^|[\s-])\S/g, (match) => match.toUpperCase())

/** Keep only values a setting can take; anything else falls back to the current value. */
export function sanitizeLyricsSettings(
	patch: Partial<Record<keyof LyricsSettings, unknown>>,
	base: LyricsSettings = DEFAULT_LYRICS_SETTINGS
): LyricsSettings {
	const text = (value: unknown, fallback: string) =>
		typeof value === "string" ? value.slice(0, 120) : fallback
	const flag = (value: unknown, fallback: boolean) =>
		typeof value === "boolean" ? value : fallback
	const pick = <T extends string>(value: unknown, list: readonly T[], fallback: T): T =>
		list.includes(value as T) ? (value as T) : fallback
	return {
		voice:
			patch.voice === ""
				? ""
				: pick(patch.voice, Object.keys(VOICES) as VoiceId[], base.voice as VoiceId),
		theme: text(patch.theme, base.theme),
		lyricSeed: text(patch.lyricSeed, base.lyricSeed),
		genre: pick(patch.genre, GENRES, base.genre),
		emotion: pick(patch.emotion, FAMILIES, base.emotion),
		intensity:
			typeof patch.intensity === "number" && Number.isFinite(patch.intensity)
				? Math.min(1, Math.max(0, patch.intensity))
				: base.intensity,
		feedVoices: flag(patch.feedVoices, base.feedVoices),
		subtitles: flag(patch.subtitles, base.subtitles),
		position: pick(patch.position, POSITIONS, base.position),
		size: pick(patch.size, SIZES, base.size),
		echoes: flag(patch.echoes, base.echoes)
	}
}

interface Options extends Partial<LyricsSettings> {
	getBpm?: () => number
	/** The host passes its device options (audio context, mixer and so on); lyrics need none. */
	[option: string]: unknown
}

/**
 * OutputLyrics
 *
 * Words that follow the music. A song with lyrics (a karaoke MIDI file, or a MIDI file with a
 * lyrics file) lights its own words as its player sings them; with a composer in the chain the
 * lyrics are written to each phrase's melody (lyrics-generator) and lit by the composer's own
 * notes; with any other input, a song's worth of words is sung one syllable per note. The words
 * show as karaoke subtitles over the app and in the node, and voice outputs in the same chain can
 * sing them.
 */
export default class OutputLyrics extends EventTarget implements IAudioOutput {
	static ID = 0

	readonly uuid = `Output-Lyrics-${OutputLyrics.ID++}`
	readonly name = "Lyrics"
	readonly description =
		"A song's lyrics, or words written to the music, shown as karaoke subtitles"
	readonly isHidden = false
	readonly requiresConnectionControl = false
	readonly configurationAffectsNoteRouting = false
	readonly settingsMenuLabel = "Subtitles…"

	#settings: LyricsSettings
	#getBpm: () => number
	#follower: LyricFollower
	#listeners = new AbortController()
	#connected = true
	#destroyed = false
	#state: LyricState
	/** When a note last reached this output: the words are on screen while the music reaches it. */
	#lastHeard = -Infinity
	#idleTimer?: ReturnType<typeof setTimeout>
	#planTimer?: ReturnType<typeof setTimeout>
	#error?: string

	#strip?: KaraokeView
	#gui?: {
		element: HTMLElement
		karaoke: KaraokeView
		sheet: LyricSheet
		status: HTMLElement
		refresh(): void
	}

	get isConnected(): boolean {
		return this.#connected
	}

	get options(): LyricsSettings {
		return { ...this.#settings }
	}

	get state(): LyricState {
		return this.#state
	}

	constructor(options: Options = {}) {
		super()
		this.#settings = sanitizeLyricsSettings(options)
		this.#getBpm = typeof options.getBpm === "function" ? options.getBpm : () => 120
		this.#follower = new LyricFollower(() => ({ ...this.#settings, tempo: this.#getBpm() }), {
			changed: (state) => this.#changed(state),
			prepare: (line) => this.#feed(line)
		})
		this.#state = this.#follower.state
		const signal = this.#listeners.signal
		const on = <T>(type: string, handle: (source: string, detail: T) => void) =>
			composerBus.addEventListener(
				type,
				(event) => {
					const { source, detail } = (event as CustomEvent<ComposerBusDetail<T>>).detail
					this.#guard(() => handle(source, detail))
				},
				{ signal }
			)
		on<Phrase>(COMPOSER_PHRASE, (source, phrase) =>
			this.#follower.composerPhrase(source, phrase)
		)
		on<DispatchRecord>(COMPOSER_NOTE, (source, record) =>
			this.#follower.composerNote(source, record)
		)
		on<{ playing: boolean }>(COMPOSER_STATE_CHANGE, (source, state) =>
			this.#follower.composerState(source, state.playing)
		)
		// write the words notes will sing before the first note arrives
		this.#planTimer = setTimeout(() => this.#guard(() => this.#follower.plan()), 0)
	}

	hasAudioOutput(): boolean {
		return false
	}

	hasMidiOutput(): boolean {
		return false
	}

	/** Lyrics are drafts from templates: a failure shows in the node rather than stopping the chain. */
	#guard(run: () => void): void {
		if (this.#destroyed) {
			return
		}
		try {
			run()
			this.#error = undefined
		} catch (error) {
			this.#error = error instanceof Error ? error.message : String(error)
			console.warn("Lyrics could not follow the music", error)
			this.#gui?.refresh()
		}
	}

	#karaokeOptions(): KaraokeOptions {
		return { echoes: this.#settings.echoes, tempo: this.#getBpm() }
	}

	#changed(state: LyricState): void {
		this.#state = state
		this.#render()
	}

	#render(): void {
		if (this.#destroyed) {
			return
		}
		const options = this.#karaokeOptions()
		this.#gui?.karaoke.render(this.#state, options)
		this.#gui?.sheet.render(this.#state, options)
		this.#gui?.refresh()
		this.#renderStrip()
	}

	/**
	 * On screen while notes reach this output, and for a while after. A composer's phrases keep
	 * arriving on the bus whatever the chain does, so its notes (not the bus) decide: a bypassed
	 * or unplugged Lyrics node lets its subtitles go.
	 */
	#renderStrip(): void {
		const { subtitles, position, size } = this.#settings
		const quiet = performance.now() - this.#lastHeard
		const show =
			subtitles && this.#connected && Boolean(this.#state.current) && quiet < SUBTITLE_IDLE_MS
		clearTimeout(this.#idleTimer)
		if (!show || typeof document === "undefined") {
			if (this.#strip) {
				removeStrip(this.#strip.element)
				this.#strip.clear()
			}
			return
		}
		this.#strip ??= new KaraokeView("lyrics-strip", true)
		placeStrip(this.#strip.element, position, size)
		this.#strip.render(this.#state, this.#karaokeOptions())
		this.#idleTimer = setTimeout(() => this.#renderStrip(), SUBTITLE_IDLE_MS - quiet + 50)
	}

	#feed(line: SungLine): void {
		if (!this.#settings.feedVoices || !this.#connected) {
			return
		}
		// a song's own words are timed in seconds already
		const secondsPerBeat = line.song ? 1 : 60 / Math.max(1, this.#getBpm())
		lyricsBus.dispatchEvent(
			new CustomEvent<LyricsLineDetail>(EVENT_LYRICS_LINE, {
				detail: {
					source: this,
					text: singableText(line.line),
					emotion: line.section.emotion,
					intensity: line.section.intensity,
					syllables: line.line.syllables.map((syllable) => ({
						text: syllable.text,
						wordEnd: syllable.wordEnd,
						notes: syllable.noteIds.length,
						seconds: syllable.duration * secondsPerBeat
					}))
				}
			})
		)
	}

	#release(): void {
		lyricsBus.dispatchEvent(
			new CustomEvent<LyricsReleaseDetail>(EVENT_LYRICS_RELEASE, { detail: { source: this } })
		)
	}

	configure(patch: Partial<LyricsSettings>): void {
		const previous = this.#settings
		const next = sanitizeLyricsSettings(patch, previous)
		this.#settings = next
		const words: (keyof LyricsSettings)[] = [
			"voice",
			"theme",
			"lyricSeed",
			"genre",
			"emotion",
			"intensity"
		]
		if (words.some((key) => next[key] !== previous[key])) {
			this.#guard(() => this.#follower.rewrite())
		}
		if (previous.feedVoices && !next.feedVoices) {
			this.#release()
		}
		this.#render()
		changed(this)
	}

	/** New words to the same music. */
	newWords(): void {
		const n = Math.floor(Math.random() * 0xffffff)
		this.configure({ lyricSeed: `${WORD_SEEDS[n % WORD_SEEDS.length]}-${(n >>> 8) % 1000}` })
	}

	/** Notes sing the planned song from its first line again. */
	restart(): void {
		this.#follower.restart()
	}

	/** The words written so far, as a lyric sheet: headings, lines, backing vocals in brackets. */
	lyricsText(): string {
		const { lines, title } = this.#state
		if (!lines.length) {
			return ""
		}
		const out = [title || "Untitled"]
		let section: SungLine["section"] | undefined
		for (const sung of lines) {
			if (sung.section !== section) {
				section = sung.section
				out.push("", `[${sectionLabel(sung)}]`)
			}
			const { text, echo } = sung.line
			out.push(echo ? `${text} (${echo.text})` : text)
		}
		return `${out.join("\n")}\n`
	}

	#heard(source?: string): void {
		const now = performance.now()
		this.#lastHeard = now
		this.#guard(() => {
			// the words did not move (a chord's other notes, or a composer's), but the strip may now show;
			// once shown, its idle timer looks at the last note heard
			if (!this.#follower.note(now, source) && !this.#strip?.element.isConnected) {
				this.#renderStrip()
			}
		})
	}

	sendCommand(command: IAudioCommand): void {
		if (isLyricCommand(command)) {
			const now = performance.now()
			this.#lastHeard = now
			this.#guard(() => {
				if (
					!this.#follower.songCue(command.lyric, now) &&
					!this.#strip?.element.isConnected
				) {
					this.#renderStrip()
				}
			})
		} else if (command.type === NOTE_ON && command.velocity > 0) {
			this.#heard(command.from)
		}
	}

	/** The transport stopped: a song's words go with it. */
	stopClock(): void {
		this.#guard(() => this.#follower.stopSong())
	}

	noteOn(_note: number, velocity = 100): void {
		if (velocity > 0) {
			this.#heard()
		}
	}

	noteOff(_note: number): void {}

	allNotesOff(): void {}

	async connect(): Promise<void> {
		this.#connected = !this.#destroyed
		this.#render()
	}

	async disconnect(): Promise<void> {
		this.#connected = false
		this.#release()
		this.#render()
	}

	// ---------- GUI ----------

	async createGui(): Promise<HTMLElement> {
		if (this.#gui) {
			return this.#gui.element
		}
		const panel = devicePanel()
		panel.classList.add("lyrics-panel")
		const status = document.createElement("p")
		status.className = "lyrics-status"
		status.setAttribute("role", "status")
		const title = document.createElement("h3")
		title.className = "lyrics-title"
		const karaoke = new KaraokeView("lyrics-karaoke-panel", false)
		const sheet = new LyricSheet()
		panel.append(status, title, karaoke.element, sheet.element)

		const words = document.createElement("fieldset")
		const wordsLegend = document.createElement("legend")
		wordsLegend.textContent = "Words"
		words.append(wordsLegend)
		const voice = gadgetSelect(
			"Lyrical voice",
			[
				{ value: "", name: "Follow the genre" },
				...Object.values(VOICES).map((v) => ({ value: v.id, name: v.label }))
			],
			this.#settings.voice,
			(value) => this.configure({ voice: value as VoiceId | "" })
		)
		const hook = gadgetInput("Hook idea")
		hook.control.placeholder = "harbour lights"
		hook.control.value = this.#settings.theme
		let hookTimer: ReturnType<typeof setTimeout> | undefined
		hook.control.addEventListener("input", () => {
			clearTimeout(hookTimer)
			hookTimer = setTimeout(() => this.configure({ theme: hook.control.value }), 450)
		})
		words.append(voice.host, hook.host)
		action(words, "New words", () => this.newWords())
		action(words, "From the top", () => this.restart())
		action(
			words,
			"Copy lyrics",
			async () => {
				const text = this.lyricsText()
				await navigator.clipboard.writeText(text)
				status.textContent = text ? "Lyrics copied." : "No words written yet."
			},
			status
		)

		const feeling = document.createElement("fieldset")
		const feelingLegend = document.createElement("legend")
		feelingLegend.textContent = "Without a composer"
		const feelingHint = document.createElement("p")
		feelingHint.className = "lyrics-hint"
		feelingHint.textContent =
			"A composer in the chain sets the style and feeling. Otherwise these do, and each note sings the next syllable."
		feeling.append(feelingLegend, feelingHint)
		const genre = gadgetSelect(
			"Genre",
			GENRES.map((g) => ({ value: g, name: titleCase(g) })),
			this.#settings.genre,
			(value) => this.configure({ genre: value as Genre })
		)
		const emotion = gadgetSelect(
			"Feeling",
			FAMILIES.map((family) => ({ value: family, name: titleCase(family) })),
			this.#settings.emotion,
			(value) => this.configure({ emotion: value as EmotionFamily })
		)
		void loadSliderGadget()
		const intensity = document.createElement("ag-slider") as HTMLElement & { value: number }
		intensity.setAttribute("label", "Intensity")
		intensity.setAttribute("min", "0")
		intensity.setAttribute("max", "1")
		intensity.setAttribute("step", "0.05")
		intensity.setAttribute("value", String(this.#settings.intensity))
		intensity.addEventListener(EVENT_CHANGE, (event) => {
			event.stopPropagation()
			const value = Number(intensity.value)
			if (Number.isFinite(value) && value !== this.#settings.intensity) {
				this.configure({ intensity: value })
			}
		})
		feeling.append(genre.host, emotion.host, intensity)

		const feed = gadgetSwitch(
			"Voices in this chain sing these words",
			this.#settings.feedVoices,
			(on) => this.configure({ feedVoices: on })
		)
		panel.append(words, feeling, feed.host)

		const refresh = () => {
			const state = this.#state
			const following = this.#follower.mode
			const tier = state.current?.line.section ?? state.next?.section
			const feelingText = tier ? ` · ${tier.label}` : ""
			status.textContent = this.#error
				? `Lyrics stopped: ${this.#error}`
				: following === "composer"
					? `Following the composer${feelingText}`
					: following === "song"
						? `Singing ${state.title ? `the lyrics of ${state.title}` : "the song's lyrics"}`
						: following === "notes"
							? "Each note sings the next syllable"
							: "Waiting for music"
			title.textContent = state.title
			title.hidden = !state.title
			panel.dataset.mode = following
		}
		// settings changed elsewhere (restore, undo, command palette): keep the controls in step
		const sync = () => {
			voice.set(this.#settings.voice)
			genre.set(this.#settings.genre)
			emotion.set(this.#settings.emotion)
			if (Number(intensity.value) !== this.#settings.intensity) {
				intensity.value = this.#settings.intensity
			}
			if (document.activeElement !== hook.control) {
				hook.control.value = this.#settings.theme
			}
			if (feed.control.checked !== this.#settings.feedVoices) {
				feed.control.checked = this.#settings.feedVoices
			}
		}
		this.addEventListener(EVENT_CONFIGURATION_CHANGED, sync, { signal: this.#listeners.signal })
		this.#gui = { element: panel, karaoke, sheet, status, refresh }
		this.#render()
		return panel
	}

	async destroyGui(): Promise<void> {
		this.#gui?.element.remove()
		this.#gui = undefined
	}

	/** The ☰ menu's dialog: how the subtitles look on screen. */
	createSettingsGui(): HTMLElement {
		const panel = devicePanel()
		panel.classList.add("lyrics-settings")
		const show = gadgetSwitch("Show subtitles on screen", this.#settings.subtitles, (on) =>
			this.configure({ subtitles: on })
		)
		const position = gadgetSelect(
			"Position",
			[
				{ value: "bottom", name: "Bottom of the screen" },
				{ value: "top", name: "Top of the screen" }
			],
			this.#settings.position,
			(value) => this.configure({ position: value as SubtitlePosition })
		)
		const size = gadgetSelect(
			"Text size",
			[
				{ value: "small", name: "Small" },
				{ value: "medium", name: "Medium" },
				{ value: "large", name: "Large" }
			],
			this.#settings.size,
			(value) => this.configure({ size: value as SubtitleSize })
		)
		const echoes = gadgetSwitch("Show backing vocals", this.#settings.echoes, (on) =>
			this.configure({ echoes: on })
		)
		panel.append(show.host, position.host, size.host, echoes.host)
		return panel
	}

	destroy(): void {
		if (this.#destroyed) {
			return
		}
		this.#release()
		this.#destroyed = true
		this.#connected = false
		clearTimeout(this.#idleTimer)
		clearTimeout(this.#planTimer)
		this.#listeners.abort()
		this.#follower.destroy()
		if (this.#strip) {
			removeStrip(this.#strip.element)
		}
		void this.destroyGui()
	}
}