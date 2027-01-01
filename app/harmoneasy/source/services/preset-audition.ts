import { AudioTimer } from "netronome"
import IOChainManager from "audiobus/io/IO-chain-manager"
import type IOChain from "audiobus/io/IO-chain"
import type { PresetSetup } from "audiobus/io/preset-library"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import { NOTE_OFF, NOTE_ON } from "audiobus/commands/commands"
import { musicalCommand } from "audiobus/io/event-clip"
import { loadMidi, midiSong } from "audiobus/io/midi-song"
import type { TransformerMIDIFilePlayer } from "audiobus/io/transformers/transformer-midi-file-player"
import {
	EVENT_CONTROL_SURFACE_NOTES,
	EVENT_VISIBILITY_CHANGE
} from "audiobus/events/event-constants"
import AudioBus from "../audio"
import { setupWorkspace } from "../components/graph/saved-presets"
import { linkLyricsToVoices } from "./lyrics-voices"
import { AuditionVoice } from "./preset-audition-voice"
import {
	audibleSetup,
	auditionPhrase,
	auditionSong,
	silentReason,
	speaks,
	withoutSpeech
} from "./preset-audition-phrase"

/**
 * `loading`: fetching instruments. `playing`: the phrase is sounding. `keys`: the person is
 * playing it themselves. `error`: it could not be heard; `message` says why.
 */
export type AuditionPhase = "idle" | "loading" | "playing" | "keys" | "error"

export interface AuditionState {
	/** The preset or setup being heard, or that failed */
	id: string
	phase: AuditionPhase
	message: string
	/** Length of the phrase in seconds, once it is known */
	duration: number
}
export interface AuditionNoteEvent {
	number: number
	on: boolean
	/** Seconds since the phrase began */
	at: number
}
interface AuditionOptions {
	/** The app's own volume, 0 to 1 */
	getVolume(): number
	/** The playing workspace, muted while an audition sounds */
	session?: IOChainManager
	onChange(state: AuditionState): void
	onNote?(note: AuditionNoteEvent): void
}
/** A command to send through a chain, a number of seconds after the phrase begins */
interface Cue {
	at: number
	command: IAudioCommand
	chain: IOChain
	/** Song parts are already the finished notes, so they skip the chain's transformers */
	finished: boolean
}

const LOAD_TIMEOUT_MS = 20_000
const FADE_SECONDS = 0.12
/** Time for the last notes to ring before the fade */
const TAIL_SECONDS = 1.5
/** A song or a composer needs longer than a phrase to get going. */
const SONG_SECONDS = 12
/** Keys stay ready this long after the last one is let go. */
const KEYS_IDLE_MS = 6000
/** Loudness every preset is brought towards (RMS), and how far it may be turned down or up */
const TARGET_LEVEL = 0.11
const LEVEL_RANGE = [0.4, 6] as const
/**
 * Instruments do not say when their samples have arrived, so a phrase that has made no sound by now
 * is taken to be waiting for them, and begins again. Each wait is twice the last.
 */
const SILENCE_SECONDS = 1.5
const AUDITION_SOURCE = "preset-audition"

class AuditionError extends Error {}

const noteCommand = (number: number, on: boolean, velocity: number) =>
	musicalCommand({
		type: on ? NOTE_ON : NOTE_OFF,
		number,
		value: number,
		velocity: on ? velocity : 0,
		channel: 1,
		from: AUDITION_SOURCE
	})

/**
 * One preset, loaded into an engine of its own: a separate audio context, clock and chain manager.
 * Nothing it does can reach the playing workspace, and closing the context ends every sound.
 */
class AuditionEngine {
	#bus: AudioBus
	#meter: AnalyserNode
	#level: GainNode
	#master: GainNode
	#loudest = 0
	#samples = new Float32Array(1024)
	#timer: AudioTimer
	#manager: IOChainManager
	#cues: Cue[] = []
	#next = 0
	#startedAt = Infinity
	#finished?: (heard: boolean) => void
	#patience = SILENCE_SECONDS
	#waiting = false
	#volume = 0
	#voice?: AuditionVoice
	#closed = false
	#unlink = () => {}
	#onNote: (note: AuditionNoteEvent) => void
	#onWaiting: (waiting: boolean) => void
	duration = 0

	/** Call from a click, tap or key press, so that the browser allows the sound to start. */
	constructor(onNote: (note: AuditionNoteEvent) => void, onWaiting: (waiting: boolean) => void) {
		this.#onNote = onNote
		this.#onWaiting = onWaiting
		this.#bus = new AudioBus(1)
		const context = this.#bus.audioContext
		// Presets differ by as much as 30 dB. Matching them makes comparing easier, and kinder.
		this.#meter = context.createAnalyser()
		this.#level = context.createGain()
		const limiter = context.createDynamicsCompressor()
		limiter.threshold.value = -9
		limiter.knee.value = 6
		limiter.ratio.value = 12
		limiter.attack.value = 0.003
		limiter.release.value = 0.2
		this.#master = context.createGain()
		this.#master.gain.value = 0
		this.#bus.output.disconnect()
		this.#bus.output.connect(this.#meter)
		this.#bus.output.connect(this.#level)
		this.#level.connect(limiter)
		limiter.connect(this.#master)
		this.#master.connect(context.destination)
		this.#timer = new AudioTimer(context, this.#bus.hasAudioWorklets)
		this.#manager = new IOChainManager({
			timer: this.#timer,
			outputMixer: this.#bus.mixer,
			audioContext: context,
			autoConnect: false
		})
	}

	async load(setup: PresetSetup): Promise<void> {
		const silence = silentReason(setup)
		if (silence) {
			throw new AuditionError(silence)
		}
		const heard = audibleSetup(setup)!
		await Promise.all([this.#bus.loaded, this.#timer.loaded])
		await this.#clockRunning()
		const bpm = heard.clock?.bpm ?? 110
		this.#timer.BPM = bpm
		this.#timer.swing = heard.clock?.swing ?? 0
		// The app's own voice is a large download. The system's is ready, and close enough to judge.
		const spoken = new Set(
			heard.chains.filter((chain) => speaks(chain, heard.devices)).map(({ id }) => id)
		)
		await this.#manager.restoreWorkspace(setupWorkspace(withoutSpeech(heard)))
		if (this.#closed) {
			return
		}
		const warnings = this.#manager.restoreWarnings
		if (warnings.length && warnings.length >= heard.devices.length) {
			throw new AuditionError("This preset’s instrument is not available in this browser.")
		}
		for (const id of spoken) {
			this.#voice ??= new AuditionVoice()
			this.#manager.getChain(id)!.addOutput(this.#voice)
		}
		this.#unlink = linkLyricsToVoices(this.#manager)
		for (const chain of this.#manager.chains) {
			chain.addEventListener(EVENT_CONTROL_SURFACE_NOTES, this.#played)
		}
		await Promise.all([
			this.#manager.whenDevicesStarted(),
			...heard.chains.map(async (config) => {
				const chain = this.#manager.getChain(config.id)!
				const song = auditionSong(config.steps)
				if (song) {
					await this.#cueSong(chain, song)
				} else if (config.inputs.length) {
					// Its own input writes the music.
					this.duration = Math.max(this.duration, SONG_SECONDS)
				} else {
					const phrase = auditionPhrase(config, heard.devices, bpm)
					this.duration = Math.max(this.duration, phrase.duration)
					for (const { at, length, number, velocity } of phrase.notes) {
						this.#cue(chain, at, noteCommand(number, true, velocity))
						this.#cue(chain, at + length, noteCommand(number, false, 0))
					}
				}
			})
		])
		this.#cues.sort((a, b) => a.at - b.at)
	}

	/**
	 * Pink Trombone's first cycle is not a number when it starts with the audio clock at zero, and that
	 * silences every effect after it for good. A clock that is already running avoids it.
	 */
	async #clockRunning() {
		while (!this.#closed && this.#bus.audioContext.currentTime < 0.05) {
			await new Promise((resolve) => setTimeout(resolve, 10))
		}
	}

	#cue(chain: IOChain, at: number, command: IAudioCommand, finished = false) {
		this.#cues.push({ chain, at, command, finished })
	}

	async #cueSong(chain: IOChain, song: NonNullable<ReturnType<typeof auditionSong>>) {
		this.duration = SONG_SECONDS
		const midi = await loadMidi(song.url).catch(() => {
			throw new AuditionError(
				"The music for this preset could not be loaded. Check your connection."
			)
		})
		// The chain's own copy has to be ready too, or it would ignore the first keys.
		await Promise.all(
			chain.transformers
				.filter(
					(transformer): transformer is TransformerMIDIFilePlayer =>
						"loadMIDIFile" in transformer
				)
				.map((player) => player.loadMIDIFile(song.url))
		)
		if (song.whole) {
			const { events } = midiSong(midi)
			const start = events.find(({ command }) => command.type === NOTE_ON)?.at ?? 0
			for (const { at, command } of events) {
				if (at - start < SONG_SECONDS) {
					this.#cue(chain, Math.max(0, at - start), command, true)
				}
			}
			return
		}
		if (song.oneKey) {
			this.#cue(chain, 0, noteCommand(60, true, 100))
			return
		}
		// Press a key wherever the tune has a note, as someone who knows it would.
		const melodic = midi.tracks.filter(({ channel, notes }) => channel !== 9 && notes.length)
		const track =
			(song.track >= 0 ? midi.tracks[song.track] : undefined) ??
			melodic.find(({ name }) => /melody|vocal|lead/i.test(name)) ??
			melodic[0]
		const notes = [...(track?.notes ?? [])].sort((a, b) => a.time - b.time)
		const start = notes[0]?.time ?? 0
		notes.forEach((note, index) => {
			const at = note.time - start
			if (at < SONG_SECONDS) {
				const key = 60 + (index % 12)
				this.#cue(chain, at, noteCommand(key, true, 96))
				this.#cue(chain, at + Math.max(0.05, note.duration), noteCommand(key, false, 0))
			}
		})
		this.duration = Math.min(
			SONG_SECONDS,
			Math.max(2, ...notes.map((note) => note.time + note.duration - start))
		)
	}

	get isWaiting(): boolean {
		return this.#waiting
	}

	/** Seconds since the phrase began. */
	get elapsed(): number {
		return Math.max(0, this.#timer.now - this.#startedAt)
	}

	async start(volume: number, finished?: (heard: boolean) => void): Promise<void> {
		this.#volume = volume
		this.#finished = finished
		if (!finished) {
			this.#cues = []
		}
		this.#timer.setCallback((values) => this.#tick(values as Record<string, any>))
		this.#voice?.setVolume(volume)
		await this.#manager.transport("start")
		if (this.#closed) {
			return
		}
		this.#startedAt = this.#timer.now
		this.#fade(volume)
	}

	/** Stop the phrase and hand over to the person's own keys. */
	handOver(): void {
		this.#cues = []
		this.#finished = undefined
		this.#silence()
		if (this.#waiting) {
			this.#waiting = false
			this.#fade(this.#volume)
		}
	}

	#silence() {
		for (const chain of this.#manager.chains) {
			chain.clearNoteCommands()
		}
	}

	/** Hold the phrase back, unheard, until the instruments have something to play it with. */
	#awaitSound() {
		const heard = this.#loudest > 0
		if (!this.#finished || this.#voice || (heard && !this.#waiting)) {
			return
		}
		if (!heard && this.elapsed < this.#patience) {
			return
		}
		this.#silence()
		this.#next = 0
		this.#startedAt = this.#timer.now
		this.#patience *= 2
		if (this.#waiting === heard) {
			this.#waiting = !heard
			this.#fade(heard ? this.#volume : 0)
			this.#onWaiting(this.#waiting)
		}
	}

	key(number: number, on: boolean): void {
		for (const chain of this.#manager.chains) {
			void this.#send({ at: 0, chain, command: noteCommand(number, on, 96), finished: false })
		}
	}

	async #send({ chain, command, finished }: Cue) {
		const now = this.#timer.now
		await chain.addCommandToQueue(
			musicalCommand({ ...command, startAt: now, time: now }),
			finished ? false : undefined
		)
	}

	#tick(values: Record<string, any>) {
		if (this.#closed) {
			return
		}
		this.#match()
		this.#awaitSound()
		const { elapsed } = this
		while (this.#next < this.#cues.length && this.#cues[this.#next].at <= elapsed) {
			void this.#send(this.#cues[this.#next++])
		}
		const { divisionsElapsed, barsElapsed, bar, bars } = values
		this.#manager.updateTime(this.#timer.now, divisionsElapsed, { grid: false })
		const ticksPerStep = this.#timer.divisions / 4
		if (divisionsElapsed % ticksPerStep === 0) {
			this.#manager.updateClock({
				step: (barsElapsed * bars + bar) * 4 + divisionsElapsed / ticksPerStep,
				bpm: this.#timer.BPM,
				triggerAt: values.scheduledContextTimeSeconds ?? this.#timer.now,
				stepDuration: 60 / this.#timer.BPM / 4
			})
		}
		if (this.#finished && elapsed > this.duration + TAIL_SECONDS) {
			const finished = this.#finished
			this.#finished = undefined
			finished(this.#loudest > 0 || !!this.#voice)
		}
	}

	#played = (event: Event) => {
		for (const command of (event as CustomEvent<IAudioCommand[]>).detail) {
			if (command.type === NOTE_ON || command.type === NOTE_OFF) {
				this.#onNote({
					number: command.number,
					on: command.type === NOTE_ON && command.velocity > 0,
					at: this.elapsed
				})
			}
		}
	}

	/** Turn a quiet preset up and a loud one down, following the loudest moment so far. */
	#match() {
		this.#meter.getFloatTimeDomainData(this.#samples)
		const power = this.#samples.reduce((sum, sample) => sum + sample * sample, 0)
		const level = Math.sqrt(power / this.#samples.length)
		if (level > this.#loudest && level > 0.002) {
			this.#loudest = level
			const [least, most] = LEVEL_RANGE
			this.#level.gain.setTargetAtTime(
				Math.max(least, Math.min(most, TARGET_LEVEL / level)),
				this.#bus.audioContext.currentTime,
				0.05
			)
		}
	}

	#fade(level: number) {
		const { gain } = this.#master
		const now = this.#bus.audioContext.currentTime
		gain.cancelScheduledValues(now)
		gain.setValueAtTime(gain.value, now)
		gain.linearRampToValueAtTime(level, now + (level ? 0.02 : FADE_SECONDS))
	}

	/** Fade out, then release every device, worker and audio node. */
	async close(): Promise<void> {
		if (this.#closed) {
			return
		}
		this.#closed = true
		this.#voice?.allNotesOff()
		this.#fade(0)
		await new Promise((resolve) => setTimeout(resolve, FADE_SECONDS * 1000 + 30))
		this.#unlink()
		try {
			this.#manager.destroy()
			await this.#timer.destroy()
		} catch (error) {
			console.warn("Audition cleanup failed", error)
		}
		await this.#bus.audioContext.close().catch(() => {})
	}
}

/**
 * Hear a preset without applying it. One audition sounds at a time, in an engine separate from the
 * workspace; whatever the workspace is playing is muted meanwhile and comes straight back.
 */
export function createPresetAudition({ getVolume, session, onChange, onNote }: AuditionOptions) {
	let state: AuditionState = { id: "", phase: "idle", message: "", duration: 0 }
	let engine: AuditionEngine | undefined
	let muted: IOChain[] = []
	let idle: ReturnType<typeof setTimeout> | undefined
	const held = new Set<number>()

	const update = (next: Partial<AuditionState>) => {
		state = { ...state, ...next }
		onChange(state)
	}
	const muteSession = () => {
		const sounding = (session?.chains ?? []).filter((chain) => !chain.isSuspended)
		sounding.forEach((chain) => chain.setSuspended(true))
		muted.push(...sounding)
	}
	const unmuteSession = () => {
		for (const chain of muted) {
			if (!chain.isDestroyed) {
				chain.setSuspended(false)
			}
		}
		muted = []
	}
	const release = () => {
		clearTimeout(idle)
		held.clear()
		const closing = engine
		engine = undefined
		return closing?.close() ?? Promise.resolve()
	}
	const stop = () => {
		const closed = release()
		unmuteSession()
		if (state.phase !== "idle") {
			update({ phase: "idle", message: "" })
		}
		return closed
	}
	const fail = (message: string) => {
		void release()
		unmuteSession()
		update({ phase: "error", message })
	}
	/** Load into a fresh engine; undefined when something else was asked for meanwhile. */
	const load = async (id: string, getSetup: () => PresetSetup | undefined) => {
		// The workspace stays muted from one preset to the next, rather than bursting in between.
		void release()
		update({ id, phase: "loading", message: "", duration: 0 })
		let timeout: ReturnType<typeof setTimeout> | undefined
		let next: AuditionEngine | undefined
		try {
			next = engine = new AuditionEngine(
				(note) => engine === next && onNote?.(note),
				(waiting) => engine === next && update({ phase: waiting ? "loading" : "playing" })
			)
			const setup = getSetup()
			if (!setup) {
				throw new AuditionError("This preset could not be opened.")
			}
			await Promise.race([
				next.load(setup),
				new Promise((_, reject) => {
					timeout = setTimeout(
						() => reject(new AuditionError("This preset is taking too long to load.")),
						LOAD_TIMEOUT_MS
					)
				})
			])
			return engine === next ? next : undefined
		} catch (error) {
			if (engine === next) {
				console.warn("Could not audition the preset", error)
				fail(
					error instanceof AuditionError
						? error.message
						: "This preset could not be played here."
				)
			}
			return undefined
		} finally {
			clearTimeout(timeout)
		}
	}
	const restIdle = () => {
		clearTimeout(idle)
		if (!held.size) {
			idle = setTimeout(() => void stop(), KEYS_IDLE_MS)
		}
	}
	const onVisibility = () => {
		if (document.hidden) {
			void stop()
		}
	}
	document.addEventListener(EVENT_VISIBILITY_CHANGE, onVisibility)

	return {
		get state() {
			return state
		},
		/** How far through the phrase it is, 0 to 1. */
		get progress() {
			return engine?.duration ? Math.min(1, engine.elapsed / engine.duration) : 0
		},
		get elapsed() {
			return engine?.elapsed ?? 0
		},
		/** Play the preset's phrase. Call from a click or key press. */
		async listen(id: string, getSetup: () => PresetSetup | undefined) {
			const ready = await load(id, getSetup)
			if (!ready) {
				return
			}
			muteSession()
			update({ phase: "playing", duration: ready.duration })
			await ready.start(getVolume(), (heard) => {
				if (heard) {
					void stop()
				} else {
					fail("This preset made no sound here, so its instrument may not have loaded.")
				}
			})
		},
		/** Hold a key of the preset. The first one loads it, and ends any phrase in progress. */
		async press(id: string, getSetup: () => PresetSetup | undefined, number: number) {
			if (state.id === id && engine && state.phase !== "error") {
				held.add(number)
				// "loading" also covers a phrase that is waiting for its instrument's samples.
				if (state.phase === "playing" || engine.isWaiting) {
					engine.handOver()
					update({ phase: "keys", duration: 0 })
				}
				if (state.phase === "keys") {
					clearTimeout(idle)
					engine.key(number, true)
				}
				return
			}
			const loading = load(id, getSetup)
			held.add(number)
			const ready = await loading
			if (!ready) {
				return
			}
			muteSession()
			update({ phase: "keys", duration: 0 })
			await ready.start(getVolume())
			// Sound the key that was asked for, even if it was let go while loading.
			const waiting = held.size ? [...held] : [number]
			waiting.forEach((key) => ready.key(key, true))
			if (!held.size) {
				setTimeout(() => ready.key(number, false), 400)
			}
			restIdle()
		},
		let(number: number) {
			if (!held.delete(number)) {
				return
			}
			if (engine && state.phase === "keys") {
				engine.key(number, false)
				restIdle()
			}
		},
		stop,
		destroy() {
			document.removeEventListener(EVENT_VISIBILITY_CHANGE, onVisibility)
			state = { ...state, phase: "idle" }
			unmuteSession()
			return release()
		}
	}
}
export type PresetAudition = ReturnType<typeof createPresetAudition>