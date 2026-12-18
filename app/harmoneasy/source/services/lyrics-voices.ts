import type IOChainManager from "audiobus/io/IO-chain-manager"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import {
	EVENT_LYRICS_LINE,
	EVENT_LYRICS_RELEASE,
	lyricsBus,
	type LyricsLineDetail,
	type LyricsReleaseDetail
} from "../libs/lyrics/lyrics-bus"

/**
 * A voice that can sing words handed to it by a lyric input without saving them as its own
 * (Chimera, for one), in the mood of their feeling. Undefined gives it its own words back.
 */
export interface LyricsSink {
	singLyrics(text: string | undefined, feeling?: { emotion?: string; intensity?: number }): void
}

export const singsLyrics = (output: unknown): output is IAudioOutput & LyricsSink =>
	typeof (output as Partial<LyricsSink> | undefined)?.singLyrics === "function"

/**
 * A lyrics output is the lyric input of the voices it shares a chain with: they hear the same
 * notes, so each line it writes is handed to them just before it is sung, with its section's
 * feeling (Chimera sings it in the matching mood). When the lyrics output
 * leaves, stops feeding, or the voice leaves its chains, the voice sings its own words again.
 * Nothing is saved: the voices' settings never change.
 */
export function linkLyricsToVoices(manager: IOChainManager): () => void {
	/** Each voice being fed, and the lyrics output feeding it. */
	const fed = new Map<IAudioOutput & LyricsSink, IAudioOutput>()
	const listeners = new AbortController()

	const restore = (voice: IAudioOutput & LyricsSink) => {
		fed.delete(voice)
		voice.singLyrics(undefined)
	}

	const voicesWith = (source: IAudioOutput) => {
		const voices = new Set<IAudioOutput & LyricsSink>()
		for (const [, chain] of manager.entries) {
			if (chain.outputs.includes(source)) {
				for (const output of chain.outputs) {
					if (output !== source && singsLyrics(output)) {
						voices.add(output)
					}
				}
			}
		}
		return voices
	}

	lyricsBus.addEventListener(
		EVENT_LYRICS_LINE,
		(event) => {
			const { source, text, emotion, intensity } = (event as CustomEvent<LyricsLineDetail>)
				.detail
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
				voice.singLyrics(text, { emotion, intensity })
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