import type { IAudioOutput } from "audiobus/io/outputs/output-interface"

/** A lyrics output has words for the voices in its chains to sing next. */
export const EVENT_LYRICS_LINE = "lyricsLine"
/** A lyrics output stopped feeding voices: they go back to their own words. */
export const EVENT_LYRICS_RELEASE = "lyricsRelease"

export interface LyricsLineDetail {
	source: IAudioOutput
	/** The line as a voice reads lyrics: words, with a lone "-" for each extra melisma note. */
	text: string
	/** The feeling of the line's section (one of Plutchik's families) and how strongly, 0 to 1. */
	emotion?: string
	intensity?: number
}

export interface LyricsReleaseDetail {
	source: IAudioOutput
}

/** Lyrics outputs announce here; the host hands their words to voice outputs. Loads no lyrics code. */
export const lyricsBus = new EventTarget()