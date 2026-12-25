import type IOChainManager from "audiobus/io/IO-chain-manager"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import {
	EVENT_LYRICS_LINE,
	EVENT_LYRICS_RELEASE,
	lyricsBus,
	type LyricsLineDetail,
	type LyricsReleaseDetail,
	type LyricsSyllableDetail
} from "../libs/lyrics/lyrics-bus"
import { loadPronounce, lyricVowels, type Pronounce } from "../libs/klattsch-lyrics"

/** What comes with a line besides its words: its feeling, and its syllables as they are sung. */
export interface LyricsLine {
	emotion?: string
	intensity?: number
	syllables?: LyricsSyllableDetail[]
}

/**
 * A voice that can sing words handed to it by a lyric input without saving them as its own
 * (Chimera, Klattsch and Readout), in the mood of their feeling. Undefined gives it its own words
 * back.
 */
export interface LyricsSink {
	singLyrics(text: string | undefined, line?: LyricsLine): void
}

export const singsLyrics = (output: unknown): output is IAudioOutput & LyricsSink =>
	typeof (output as Partial<LyricsSink> | undefined)?.singLyrics === "function"

/** A voice that sings vowels, not words (Pink Trombone, Voice Workshop): one IPA vowel a note. */
export interface VowelSink {
	singVowels(vowels: readonly string[] | undefined): void
}

export const singsVowels = (output: unknown): output is VowelSink =>
	typeof (output as Partial<VowelSink> | undefined)?.singVowels === "function"

let pronounce: Pronounce | undefined
const vowelVoices = new WeakMap<VowelSink, LyricsSink>()

/**
 * A vowel voice as a lyric voice: each line's vowels, one a note, read from the CMU Pronouncing
 * Dictionary once it has loaded (the first line is read from its spelling).
 */
function vowelsOf(voice: VowelSink): LyricsSink {
	let sink = vowelVoices.get(voice)
	if (!sink) {
		sink = {
			singLyrics(text, line) {
				if (text === undefined) {
					voice.singVowels(undefined)
					return
				}
				voice.singVowels(lyricVowels(text, line?.syllables, pronounce))
				if (!pronounce) {
					loadPronounce().then(
						(loaded) => {
							pronounce = loaded
						},
						() => undefined
					)
				}
			}
		}
		vowelVoices.set(voice, sink)
	}
	return sink
}

/** How an output sings a lyric input's words, if it sings at all. */
const sinkOf = (output: unknown): LyricsSink | undefined =>
	singsLyrics(output) ? output : singsVowels(output) ? vowelsOf(output) : undefined

/**
 * A lyrics output is the lyric input of the voices it shares a chain with: they hear the same
 * notes, so each line it writes is handed to them just before it is sung, with its section's
 * feeling (Chimera sings it in the matching mood); voices that sing only vowels get each note's
 * vowel. When the lyrics output
 * leaves, stops feeding, or the voice leaves its chains, the voice sings its own words again.
 * Nothing is saved: the voices' settings never change.
 */
export function linkLyricsToVoices(manager: IOChainManager): () => void {
	/** Each voice being fed, and the lyrics output feeding it. */
	const fed = new Map<LyricsSink, IAudioOutput>()
	const listeners = new AbortController()

	const restore = (voice: LyricsSink) => {
		fed.delete(voice)
		voice.singLyrics(undefined)
	}

	const voicesWith = (source: IAudioOutput) => {
		const voices = new Set<LyricsSink>()
		for (const [, chain] of manager.entries) {
			if (chain.outputs.includes(source)) {
				for (const output of chain.outputs) {
					const sink = output === source ? undefined : sinkOf(output)
					if (sink) {
						voices.add(sink)
					}
				}
			}
		}
		return voices
	}

	lyricsBus.addEventListener(
		EVENT_LYRICS_LINE,
		(event) => {
			const { source, text, emotion, intensity, syllables } = (
				event as CustomEvent<LyricsLineDetail>
			).detail
			const voices = voicesWith(source)
			for (const [voice, feeder] of fed) {
				if (feeder === source && !voices.has(voice)) {
					restore(voice)
				}
			}
			for (const voice of voices) {
				const feeder = fed.get(voice)
				// two lyrics outputs on one voice: the first keeps it
				if (feeder && feeder !== source) {
					continue
				}
				fed.set(voice, source)
				voice.singLyrics(text, { emotion, intensity, syllables })
			}
		},
		{ signal: listeners.signal }
	)
	lyricsBus.addEventListener(
		EVENT_LYRICS_RELEASE,
		(event) => {
			const { source } = (event as CustomEvent<LyricsReleaseDetail>).detail
			for (const [voice, feeder] of fed) {
				if (feeder === source) {
					restore(voice)
				}
			}
		},
		{ signal: listeners.signal }
	)

	return () => {
		listeners.abort()
		for (const voice of [...fed.keys()]) {
			restore(voice)
		}
	}
}