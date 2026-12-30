import { sharedWebMidi } from "audiobus/midi/shared-webmidi"

/** MIDI clock always runs at this rate, whatever resolution the timer uses */
const CLOCKS_PER_QUARTER = 24
/** Song position counts sixteenth notes */
const CLOCKS_PER_POSITION = 6
const MAX_POSITION = 0x3fff
/** A gap longer than this is a jump in the song, not late ticks to catch up on */
const MAX_CATCH_UP = CLOCKS_PER_QUARTER
/** How long after the last message a port may still be returning our own clock */
const ECHO_TIME = 1000
const STOP_WATCH_INTERVAL = 250

const SONG_POSITION = 0xf2
const CLOCK = 0xf8
const START = 0xfa
const CONTINUE = 0xfb
const STOP = 0xfc

export const CLOCK_OUTPUT_OFF = ""
export const CLOCK_OUTPUT_ALL = "all"

export interface ClockOutputTick {
	/** Timer divisions since the start of the song */
	position: number
	/** Timer divisions in a quarter note */
	divisions: number
	/** performance.now() time at which the tick sounds */
	time: number
}

interface PortClock {
	/** The last clock sent, counted from the start of the song */
	clock: number
	/** The clock on which to send Continue; unset once the device is playing */
	resumeAt?: number
	time: number
}

/** A device's two ports often differ only by direction, e.g. "MIDIIN2 (Pad)" and "MIDIOUT2 (Pad)" */
const deviceKey = (name: string): string =>
	name
		.toLowerCase()
		.replace(/midi(in|out)/g, "midi")
		.replace(/\b(in|out|input|output)\b/g, "")
		.replace(/\s+/g, " ")
		.trim()

/** Sends the transport and tempo to other MIDI devices so they play in time. */
export class ClockOutput {
	/** A port ID, CLOCK_OUTPUT_ALL or CLOCK_OUTPUT_OFF */
	device = CLOCK_OUTPUT_OFF
	/** Port IDs can change between sessions, so the chosen port is also known by name */
	deviceName = ""
	private ports = new Map<string, PortClock>()
	private sent = new Map<string, number>()
	/** Devices that have led since playback started, which never get their own clock back */
	private leaders = new Set<string>()
	private watch?: ReturnType<typeof setInterval>

	/**
	 * @param isRunning whether the transport is running
	 * @param followed names of the devices whose clock is, or may be, followed
	 */
	constructor(
		private isRunning: () => boolean,
		private followed: () => string[]
	) {}

	get isOn(): boolean {
		return this.device !== CLOCK_OUTPUT_OFF
	}

	setDevice(id: string, name = ""): void {
		this.device = id
		this.deviceName = name
		this.stopUnless(new Set(this.targets().map((port) => port.id)))
	}

	/** Whether a message from this port may be our own clock coming back. */
	isEcho(name: string): boolean {
		return performance.now() - (this.sent.get(deviceKey(name)) ?? -Infinity) < ECHO_TIME
	}

	tick({ position, divisions, time }: ClockOutputTick): void {
		if (!this.isOn) {
			return
		}
		for (const name of this.followed()) {
			this.leaders.add(deviceKey(name))
		}
		const targets = this.targets()
		this.stopUnless(new Set(targets.map((port) => port.id)))
		const clock = Math.floor((position * CLOCKS_PER_QUARTER) / divisions + 1e-6)
		for (const { id } of targets) {
			let port = this.ports.get(id)
			const step = port ? clock - port.clock : 0
			if (port && (step < 0 || step > MAX_CATCH_UP)) {
				this.send(id, port, [STOP], time)
				this.ports.delete(id)
				port = undefined
			}
			if (!port) {
				this.ports.set(id, (port = this.begin(id, clock, time)))
			}
			while (port.clock < clock) {
				port.clock++
				if (port.clock === port.resumeAt) {
					port.resumeAt = undefined
					this.send(id, port, [CONTINUE], time)
				}
				this.send(id, port, [CLOCK], time)
			}
		}
		// Someone else's transport can stop without an event
		this.watch ??= setInterval(() => {
			if (!this.isRunning()) {
				this.stop()
			}
		}, STOP_WATCH_INTERVAL)
	}

	/** Stop every device that is playing along. */
	stop(): void {
		this.stopUnless(new Set())
		this.leaders.clear()
		clearInterval(this.watch)
		this.watch = undefined
	}

	private begin(id: string, clock: number, time: number): PortClock {
		const port: PortClock = { clock: clock - 1, time }
		// The first tick can arrive a clock into the song
		if (clock <= 1) {
			port.clock = -1
			this.send(id, port, [START], time)
			return port
		}
		// Devices can only join on a sixteenth note, so get the next one ready
		const position = Math.min(MAX_POSITION, Math.ceil(clock / CLOCKS_PER_POSITION))
		port.resumeAt = Math.max(clock, position * CLOCKS_PER_POSITION)
		this.send(id, port, [SONG_POSITION, position & 0x7f, position >> 7], time)
		return port
	}

	private targets() {
		if (!this.isOn) {
			return []
		}
		const outputs = sharedWebMidi.outputs
		const chosen =
			this.device === CLOCK_OUTPUT_ALL
				? outputs
				: outputs.filter((port) => port.id === this.device)
		return (
			chosen.length ? chosen : outputs.filter((port) => port.name === this.deviceName)
		).filter((port) => !this.leaders.has(deviceKey(port.name)))
	}

	private stopUnless(kept: Set<string>): void {
		for (const [id, port] of this.ports) {
			if (!kept.has(id)) {
				this.send(id, port, [STOP], performance.now())
				this.ports.delete(id)
			}
		}
	}

	private send(id: string, port: PortClock, bytes: number[], time: number): void {
		const output = sharedWebMidi.outputs.find((output) => output.id === id)
		if (!output) {
			return
		}
		// Ticks are scheduled slightly ahead, and nothing may overtake them
		port.time = Math.max(port.time, time)
		output.send(bytes, { time: port.time })
		this.sent.set(deviceKey(output.name), performance.now())
	}
}