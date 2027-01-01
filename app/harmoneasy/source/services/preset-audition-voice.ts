import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import { noteNumberToName } from "audiobus/conversion/note-to-name"

/** Reads notes, or the words it is given, in the system's own voice. */
export class AuditionVoice extends EventTarget implements IAudioOutput {
	readonly uuid = `audition-voice-${crypto.randomUUID()}`
	readonly name = "Voice"
	readonly description = "The system voice"
	readonly isConnected = true
	readonly isHidden = true
	readonly requiresConnectionControl = false
	#volume = 1
	/** Set once words are supplied; each line is read at its first note. */
	#words = false
	#line?: string

	setVolume(volume: number): void {
		this.#volume = volume
	}
	/** Takes a lyrics output's lines, like the app's own voices do. */
	singLyrics(line?: string): void {
		this.#words = line !== undefined
		this.#line = line
	}
	noteOn(number: number): void {
		const text = this.#words ? this.#line : noteNumberToName(number)
		this.#line = undefined
		if (!text || !globalThis.speechSynthesis) {
			return
		}
		const speech = new SpeechSynthesisUtterance(text)
		speech.volume = this.#volume
		speechSynthesis.cancel()
		speechSynthesis.speak(speech)
	}
	noteOff(): void {}
	allNotesOff(): void {
		globalThis.speechSynthesis?.cancel()
	}
	destroy(): void {
		this.allNotesOff()
	}
}