/** MIDI clocks per Song Position Pointer beat (a sixteenth note) */
const CLOCKS_PER_SONG_BEAT = 6
/** Seconds without a pulse after which a clock counts as gone; 20 BPM pulses every 0.125s */
const CLOCK_TIMEOUT = 0.5
/** Pulses averaged for the tempo, four beats, so port jitter does not show as a tempo change */
const TEMPO_WINDOW = 96
/** The latest pulses are compared with the window, so a real tempo change is followed at once */
const TEMPO_RECENT = 24
const TEMPO_CHANGE = 0.025
const TEMPO_MIN_PULSES = 6
/** Pulses of an unannounced clock heard before it is trusted: half a beat */
const STEADY_PULSES = 12
const MIN_BPM = 20
const MAX_BPM = 400

/** Seconds per pulse, as the least-squares slope through the pulse times */
function pulseInterval(times: number[]): number {
	const middle = (times.length - 1) / 2
	const mean = times.reduce((sum, time) => sum + time, 0) / times.length
	let covariance = 0,
		variance = 0
	times.forEach((time, index) => {
		covariance += (index - middle) * (time - mean)
		variance += (index - middle) ** 2
	})
	return covariance / variance
}

/**
 * What one MIDI port says about time: its tempo, whether it is playing and where in the
 * song it is. Every port is tracked, followed or not, so a clock can be joined mid-song.
 */
export class MidiClockTracker {
	/** Undefined until the port sends a transport message */
	playing: boolean | undefined
	/** Song clock (24 per quarter note) the next pulse lands on; undefined when unknown */
	position: number | undefined
	#times: number[] = []
	#arrived = -Infinity

	/**
	 * @param time seconds on any steady clock, used for the tempo
	 * @param arrived seconds on the clock given to isFlowing
	 * @returns the song clock this pulse lands on, when the port is playing and it is known
	 */
	pulse(time: number, arrived: number): number | undefined {
		const interval = time - (this.#times.at(-1) ?? time)
		if (interval < 0 || interval > CLOCK_TIMEOUT) {
			this.#times = []
			if (this.playing) {
				// Pulses went missing, so the port has moved on by an unknown amount
				this.position = undefined
			}
		}
		this.#times.push(time)
		if (this.#times.length > TEMPO_WINDOW) {
			this.#times.shift()
		}
		if (this.#times.length > TEMPO_RECENT) {
			const recent = this.#times.slice(-TEMPO_RECENT)
			const ratio = pulseInterval(recent) / pulseInterval(this.#times)
			if (Math.abs(ratio - 1) > TEMPO_CHANGE) {
				this.#times = recent
			}
		}
		this.#arrived = arrived
		if (this.playing && this.position !== undefined) {
			return this.position++
		}
	}
	start(): void {
		this.playing = true
		this.position = 0
		// The pulse after Start may follow an idle clock with a different phase
		this.#times = []
	}
	continue(): void {
		this.playing = true
		this.#times = []
	}
	stop(): void {
		this.playing = false
	}
	/** @param beats Song Position Pointer value, in sixteenth notes */
	locate(beats: number): void {
		this.position = beats * CLOCKS_PER_SONG_BEAT
	}
	isFlowing(now: number): boolean {
		return now - this.#arrived < CLOCK_TIMEOUT
	}
	get bpm(): number | undefined {
		if (this.#times.length < TEMPO_MIN_PULSES) {
			return
		}
		const bpm = 60 / (pulseInterval(this.#times) * 24)
		return bpm >= MIN_BPM && bpm <= MAX_BPM ? bpm : undefined
	}
	/** Whether enough regular pulses arrived to follow this port without a Start */
	get isSteady(): boolean {
		return this.#times.length >= STEADY_PULSES && this.bpm !== undefined
	}
}