import type { IAudioOutput } from "audiobus/io/outputs/output-interface"

/** A lyrics output has words for the voices in its chains to sing next. */
export const EVENT_LYRICS_LINE = "lyricsLine"
/** A lyrics output stopped feeding voices: they go back to their own words. */
export const EVENT_LYRICS_RELEASE = "lyricsRelease"

/** One syllable of a line as it is sung. */
export interface LyricsSyllableDetail {
	text: string
	/** Last syllable of its word. */
	wordEnd: boolean
	/** Melody notes it is sung on: more than one is a melisma, none a rapped or spoken syllable. */
	notes: number
	/** How long it is sung for, all its notes together. */
	seconds: number
}

export interface LyricsLineDetail {
	source: IAudioOutput
	/** The line as a voice reads lyrics: words, with a lone "-" for each extra melisma note. */
	text: string
	/** The feeling of the line's section (one of Plutchik's families) and how strongly, 0 to 1. */
	emotion?: string
	intensity?: number
	/** The line's syllables, for a voice that sings them one note at a time. */
	syllables?: LyricsSyllableDetail[]
}

export interface LyricsReleaseDetail {
	source: IAudioOutput
}

/** Lyrics outputs announce here; the host hands their words to voice outputs. Loads no lyrics code. */
export const lyricsBus = new EventTarget()