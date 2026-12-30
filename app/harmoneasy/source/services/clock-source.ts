import * as Commands from "audiobus/commands/commands"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import {
	EVENT_CHAINS_UPDATED,
	EVENT_CONFIGURATION_CHANGED,
	EVENT_CONNECTION_CHANGED,
	EVENT_DEVICE_LIST_CHANGED,
	EVENT_MIDIMESSAGE,
	EVENT_TRANSPORT_CHANGED
} from "audiobus/events/event-constants"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import { acceptsMidiInput } from "audiobus/io/inputs/midi-input-controls"
import { DVS_CONTROL_VINYL_INPUT_ID } from "audiobus/io/inputs/input-dvs-control-vinyl"
import { midiToCommand } from "audiobus/midi/midi-command-conversion"
import { sharedWebMidi } from "audiobus/midi/shared-webmidi"
import { DEFAULT_PPQ } from "netronome"
import { MidiClockTracker } from "./midi-clock-tracker"

export type ClockSource = "internal" | "shared" | "midi" | "dvs" | "manual"
export const isClockSource = (value: unknown): value is ClockSource =>
	["internal", "shared", "midi", "dvs", "manual"].includes(value as string)
/** "auto" plays on the internal clock until a MIDI clock or transport arrives, then follows it */
export type ClockPreference = ClockSource | "auto"
export const isClockPreference = (value: unknown): value is ClockPreference =>
	value === "auto" || isClockSource(value)
/** How often a followed clock is checked for having stopped */
const CLOCK_WATCH_INTERVAL = 250
/** Seconds after which a delayed pulse is dropped rather than played in a burst */
const STALE_PULSE = 1
/** Tempo changes smaller than this are measurement noise */
const TEMPO_TOLERANCE = 0.08

type MidiClockMessage = "clock" | "start" | "continue" | "stop" | "rewind" | "locate"

const MIDI_TRANSPORT: Record<string, MidiClockMessage> = {
	[Commands.MIDI_CLOCK]: "clock",
	[Commands.MIDI_START]: "start",
	[Commands.MIDI_CONTINUE]: "continue",
	[Commands.MIDI_STOP]: "stop"
}
const MACKIE_BUTTONS: Record<number, MidiClockMessage> = {
	91: "rewind",
	93: "stop",
	94: "continue",
	95: "continue"
}
const MACHINE_CONTROL: Record<number, MidiClockMessage> = {
	1: "stop",
	2: "continue",
	3: "continue",
	6: "continue"
}

/** The timing meaning of a MIDI message, if it has one */
function clockMessage(command: IAudioCommand): MidiClockMessage | undefined {
	if (MIDI_TRANSPORT[command.type]) {
		return MIDI_TRANSPORT[command.type]
	}
	const raw = command.raw
	if (raw?.[0] === 0xf2 && raw.length >= 3) {
		return "locate"
	}
	// MIDI Machine Control: F0 7F <device> 06 <command> F7
	if (raw?.length === 6 && raw[0] === 0xf0 && raw[1] === 0x7f && raw[3] === 6) {
		return MACHINE_CONTROL[raw[4]]
	}
}

interface ClockTimer {
	now: number
	BPM: number
	isRunning: boolean
	lastRecordedExternalTime: number
	divisions?: number
	bars?: number
	divisionsElapsed?: number
	totalBarsElapsed?: number
	currentBar?: number
	setPPQ?(ppq: number): number
	start(): Promise<unknown>
	stop(): Promise<unknown>
	bypass(external: boolean): unknown
	externalTrigger(
		advance?: boolean,
		timestamp?: number,
		audioTiming?: { scheduledContextTimeSeconds?: number }
	): void
	resetTimer(): void
}
interface ClockLink {
	setSource(source: ClockSource): Promise<void>
	/** A shared room owns the clock, so automatic following waits */
	readonly inRoom?: boolean
}
interface MidiPort {
	id: string
	name: string
}

/** Every port that can send a clock, whether or not its notes play into a chain. */
export function clockMidiPorts(manager: IOChainManager): MidiPort[] {
	const ports = new Map<string, MidiPort>(
		sharedWebMidi.inputs.map((port) => [port.id, { id: port.id, name: port.name || port.id }])
	)
	for (const { device, direction } of manager.devices) {
		if (direction !== "input" || !device.isConnected || !device.hasMidiInput?.()) {
			continue
		}
		const devices =
			device.inputDevices ?? device.clockPorts ?? (device.device ? [device.device] : [])
		for (const port of devices) {
			// Native inputs label commands with the port index unless a profile owns the port
			const id = String(
				device.options?.deviceId == null ? (port.index ?? port.id) : (port.id ?? port.index)
			)
			if (acceptsMidiInput({ ...device.options, selectedChannel: 0 }, id, 0)) {
				ports.set(id, { id, name: port.name ?? id })
			}
		}
	}
	return [...ports.values()]
}

/** Connected DVS control vinyl inputs; each drives the clock from the platter. */
export function clockDvsInputs(manager: IOChainManager) {
	return manager.devices.filter(
		({ device, direction }) =>
			direction === "input" &&
			device.isConnected &&
			device.name === DVS_CONTROL_VINYL_INPUT_ID
	)
}

export class ClockSourceController {
	/** What drives the timer now */
	source: ClockSource = "internal"
	/** What the person chose; "auto" moves source between internal and midi */
	preference: ClockPreference = "internal"
	/** The MIDI port being followed, empty while none is */
	midiDevice = ""
	/** Only follow this MIDI port; empty follows whichever plays */
	pinnedDevice = ""
	/** Port IDs can change between sessions, so the pinned port is also known by name */
	pinnedDeviceName = ""
	/** Obey Start, Stop, Continue and song position, rather than the tempo alone */
	followTransport = true
	/** Automatic only: carry on at the last tempo when a playing clock disappears */
	keepPlaying = true
	/** Recognises a port returning the clock this app sent it, which must not be followed */
	isEcho: (name: string) => boolean = () => false
	private queue: Promise<void> = Promise.resolve()
	private lastPulse: number | undefined
	private intervals: number[] = []
	private switching = false
	private initialized = false
	private firstMidiPulse = false
	private trackers = new Map<string, MidiClockTracker>()
	private ports: MidiPort[] = []
	/** The next pulse should land on the followed port's song position */
	private relocate = false
	/** Pulses have driven the transport since it started */
	private clocked = false
	private missed = 0
	/** Transport changes made here, as opposed to by the person */
	private ownTransport = 0
	private savedPPQ: number | undefined
	private localPreference: ClockPreference = "auto"
	private watch: ReturnType<typeof setInterval>
	private dvsAvailable = false
	private subscriptions = new Map<EventTarget, AbortController>()
	private abort = new AbortController()
	/** Track tempo at platter speed 1.0, pushed to every connected DVS input */
	dvsReferenceBPM = 120
	/** Rewind to bar 1 on every platter start; otherwise only the first start rewinds and a resume continues */
	dvsRestartOnStart = false
	private dvsStarted = false
	constructor(
		private timer: ClockTimer,
		private manager: IOChainManager,
		private link: ClockLink,
		private changed: (clock: ClockSourceController) => void,
		private error: (error: unknown) => void
	) {
		manager.clockCommandHandler = this.handle
		const { signal } = this.abort
		manager.addEventListener(EVENT_CHAINS_UPDATED, this.refresh, { signal })
		manager.addEventListener(EVENT_TRANSPORT_CHANGED, this.transportChanged, { signal })
		// Listen to the ports themselves, so a clock works without adding its device to a chain
		sharedWebMidi.addEventListener(EVENT_MIDIMESSAGE, this.portMessage as EventListener, {
			signal
		})
		sharedWebMidi.addEventListener(EVENT_DEVICE_LIST_CHANGED, this.refresh, { signal })
		this.watch = setInterval(this.checkClock, CLOCK_WATCH_INTERVAL)
		this.refresh()
	}
	get automatic(): boolean {
		return this.preference === "auto"
	}
	/** The name of the port being followed */
	get midiDeviceName(): string {
		return this.ports.find((port) => port.id === this.midiDevice)?.name ?? this.midiDevice
	}
	/** Names of the devices whose clock is, or will be, followed */
	get followedNames(): string[] {
		const pinned = this.automatic || this.source === "midi" ? this.pinnedDeviceName : ""
		return [this.midiDeviceName, pinned].filter(Boolean)
	}
	/** Whether pulses are arriving from the port being followed */
	get isClockFlowing(): boolean {
		return this.trackers.get(this.midiDevice)?.isFlowing(this.seconds()) ?? false
	}
	private seconds(): number {
		return performance.now() / 1000
	}
	private notify(): void {
		this.changed(this)
	}
	private enqueue(operation: () => Promise<void> | void): Promise<void> {
		const next = this.queue.then(operation)
		this.queue = next.catch(this.error)
		return next
	}
	settled(): Promise<void> {
		return this.queue
	}
	adoptRoomRole(conductor: boolean): void {
		this.source = conductor ? "internal" : "shared"
		this.midiDevice = ""
		this.initialized = true
		this.manager.externallyControlledTransport = true
		this.timer.bypass(true)
		this.notify()
	}
	/** Return to the clock in use before joining a shared room */
	leaveRoom(): Promise<void> {
		return this.setSource(this.localPreference)
	}
	setSource(preference: ClockPreference, notifyLink = true): Promise<void> {
		const source = preference === "auto" ? "internal" : preference
		if (source === "dvs" && !clockDvsInputs(this.manager).length) {
			return Promise.reject(
				new Error("Connect a DVS control vinyl input before selecting DVS clock.")
			)
		}
		if (preference !== "shared") {
			this.localPreference = preference
		}
		if (this.initialized && !this.switching) {
			const following = this.source === "midi" && preference === "auto"
			if (source === this.source || following) {
				// The clock already in use stays, so nothing playing is interrupted
				this.preference = preference
				this.notify()
				return Promise.resolve()
			}
		}
		this.switching = true
		return this.enqueue(async () => {
			try {
				const wasRunning = this.manager.transportRunning
				await this.transport("stop")
				this.manager.externallyControlledTransport = false
				this.useClockResolution(
					source === "midi" || source === "dvs" || source === "manual"
				)
				if (notifyLink) {
					await this.link.setSource(source)
				}
				this.timer.bypass(source !== "internal")
				this.source = source
				this.preference = preference
				this.midiDevice = ""
				this.dvsAvailable = clockDvsInputs(this.manager).length > 0
				this.initialized = true
				this.resetPulseTiming()
				this.firstMidiPulse = false
				this.dvsStarted = false
				this.manager.externallyControlledTransport = source === "shared"
				if (source === "internal" || source === "manual") {
					await this.transport("start")
				} else if (source === "midi") {
					await this.joinClock(wasRunning)
				}
				this.notify()
			} finally {
				this.switching = false
			}
		})
	}
	/** Follow only this MIDI port, or any port when the ID is empty. */
	pinMidiDevice(id: string): Promise<void> {
		return this.enqueue(async () => {
			const port = clockMidiPorts(this.manager).find((port) => port.id === id)
			if (id && !port) {
				throw new Error("MIDI clock device is unavailable.")
			}
			this.pinnedDevice = id
			this.pinnedDeviceName = port?.name ?? ""
			if (this.source === "midi" && !this.isEligible(this.midiDevice)) {
				if (this.automatic) {
					await this.release()
				} else {
					const wasRunning = this.manager.transportRunning
					await this.transport("stop")
					this.midiDevice = ""
					this.resetPulseTiming()
					await this.joinClock(wasRunning)
				}
			}
			this.notify()
		})
	}
	private isEligible(id: string): boolean {
		if (!this.pinnedDevice || id === this.pinnedDevice) {
			return true
		}
		return (
			!!this.pinnedDeviceName &&
			!this.ports.some((port) => port.id === this.pinnedDevice) &&
			this.ports.some((port) => port.id === id && port.name === this.pinnedDeviceName)
		)
	}
	private async transport(action: "start" | "stop" | "reset"): Promise<void> {
		this.ownTransport++
		try {
			await this.manager.transport(action)
		} finally {
			this.ownTransport--
		}
	}
	/** External pulses come 24 to the quarter note, whatever resolution the timer was using. */
	private useClockResolution(external: boolean): void {
		if (external && this.savedPPQ === undefined) {
			this.savedPPQ = this.timer.divisions
			this.timer.setPPQ?.(DEFAULT_PPQ)
		} else if (!external && this.savedPPQ !== undefined) {
			this.timer.setPPQ?.(this.savedPPQ)
			this.savedPPQ = undefined
		}
	}
	/** Pick up a clock that was already running when MIDI was chosen. */
	private async joinClock(wasRunning: boolean): Promise<void> {
		const now = this.seconds()
		const flowing = [...this.trackers].filter(
			([id, tracker]) => this.isEligible(id) && tracker.isFlowing(now) && tracker.isSteady
		)
		const [id, tracker] = flowing.find(([, tracker]) => tracker.playing) ?? flowing[0] ?? []
		if (!id) {
			return
		}
		this.midiDevice = id
		this.relocate = true
		if (
			this.followTransport && tracker?.playing !== undefined ? tracker?.playing : wasRunning
		) {
			await this.transport("start")
		}
	}
	/** Swap the timer's engine without stopping playback or moving the song position. */
	private async swapClock(source: "internal" | "midi"): Promise<void> {
		await this.link.setSource(source)
		const running = this.manager.transportRunning
		if (this.manager.externallyControlledTransport) {
			// A room that has closed started the timer itself, so bring the manager into step
			this.manager.externallyControlledTransport = false
			await this.transport(running ? "start" : "stop")
		}
		if (running) {
			await this.timer.stop()
		}
		this.useClockResolution(source === "midi")
		this.timer.bypass(source === "midi")
		if (running && this.manager.transportRunning) {
			await this.timer.start()
			if (!this.manager.transportRunning) {
				await this.timer.stop()
			}
		}
		this.source = source
		this.resetPulseTiming()
	}
	private async engage(id: string): Promise<void> {
		await this.swapClock("midi")
		this.midiDevice = id
		this.relocate = true
		this.notify()
	}
	/** Hand the timer back to the internal clock at the tempo last heard. */
	private async release(): Promise<void> {
		await this.swapClock("internal")
		this.midiDevice = ""
		this.notify()
	}
	private transportChanged = (): void => {
		this.clocked = false
		this.missed = 0
		if (this.source !== "midi") {
			return
		}
		if (
			this.automatic &&
			!this.ownTransport &&
			!this.switching &&
			this.manager.transportRunning &&
			!this.isClockFlowing
		) {
			// Play was pressed here while the followed device sends no clock
			void this.enqueue(() => {
				if (this.source === "midi" && this.automatic && !this.isClockFlowing) {
					return this.release()
				}
			})
		}
		this.notify()
	}
	/** Notice a clock that went silent without a Stop. */
	private checkClock = (): void => {
		if (this.source !== "midi" || this.switching || this.isClockFlowing) {
			this.missed = 0
			return
		}
		// Two checks in a row, so pulses held up by a busy page are not mistaken for a lost clock
		if ((this.clocked || this.automatic) && ++this.missed >= 2) {
			this.missed = 0
			void this.enqueue(() => (this.isClockFlowing ? undefined : this.loseClock()))
		}
	}
	private async loseClock(unplugged = false): Promise<void> {
		if (this.source !== "midi") {
			return
		}
		if (
			(this.clocked || unplugged) &&
			this.manager.transportRunning &&
			!(this.automatic && this.keepPlaying)
		) {
			await this.transport("stop")
		}
		if (this.automatic) {
			await this.release()
		} else {
			this.midiDevice = ""
			this.resetPulseTiming()
			this.notify()
		}
	}
	setDvsReferenceBPM(bpm: number): void {
		if (!Number.isFinite(bpm) || bpm <= 0) {
			throw new RangeError("Reference BPM must be positive and finite.")
		}
		this.dvsReferenceBPM = bpm
		this.applyDvsReferenceBPM()
	}
	private applyDvsReferenceBPM(): void {
		for (const { device } of clockDvsInputs(this.manager)) {
			if (device.referenceBPM !== this.dvsReferenceBPM) {
				device.setReferenceBPM?.(this.dvsReferenceBPM)
			}
		}
	}
	private resetPulseTiming(): void {
		this.lastPulse = undefined
		this.intervals = []
		this.clocked = false
		this.missed = 0
		this.timer.lastRecordedExternalTime = 0
	}
	private refresh = (): void => {
		const inputs = this.manager.devices
			.filter((entry) => entry.direction === "input")
			.map((entry) => entry.device as EventTarget)
		for (const [input, subscription] of this.subscriptions) {
			if (!inputs.includes(input)) {
				subscription.abort()
				this.subscriptions.delete(input)
			}
		}
		for (const input of inputs) {
			if (this.subscriptions.has(input)) {
				continue
			}
			const subscription = new AbortController()
			this.subscriptions.set(input, subscription)
			for (const event of [
				EVENT_DEVICE_LIST_CHANGED,
				EVENT_CONFIGURATION_CHANGED,
				EVENT_CONNECTION_CHANGED
			]) {
				input.addEventListener(event, this.refresh, { signal: subscription.signal })
			}
		}
		const ports = clockMidiPorts(this.manager)
		for (const { id } of this.ports) {
			if (!ports.some((port) => port.id === id)) {
				this.trackers.delete(id)
				if (id === this.midiDevice) {
					void this.enqueue(() => {
						if (!this.trackers.has(id) && this.midiDevice === id) {
							return this.loseClock(true)
						}
					})
				}
			}
		}
		this.ports = ports
		const dvsAvailable = clockDvsInputs(this.manager).length > 0
		this.applyDvsReferenceBPM()
		if (this.source === "dvs" && this.dvsAvailable && !dvsAvailable) {
			this.resetPulseTiming()
			void this.enqueue(() => this.transport("stop"))
		}
		this.dvsAvailable = dvsAvailable
		this.notify()
	}
	private async restart(): Promise<void> {
		this.resetPulseTiming()
		await this.transport("reset")
		this.firstMidiPulse = true
		await this.transport("start")
	}
	private portMessage = (event: CustomEvent<{ device: MidiPort; event: any }>): void => {
		const { device, event: message } = event.detail
		const data = message.message?.data ?? message.data
		if (!(data?.[0] >= 0xf0)) {
			return
		}
		const command = midiToCommand(data, this.timer.now, device.id)
		const type = command && clockMessage(command)
		if (command && type) {
			// The browser's timestamp is when the message arrived, before any wait for this page
			const time = message.timestamp > 0 ? message.timestamp / 1000 : this.seconds()
			this.receive(device.id, type, command, time)
		}
	}
	/** @param time seconds on a steady clock at which the message arrived */
	private receive(
		id: string,
		type: MidiClockMessage,
		command: IAudioCommand,
		time: number
	): void {
		if (this.isEcho(this.ports.find((port) => port.id === id)?.name ?? id)) {
			return
		}
		let tracker = this.trackers.get(id)
		if (!tracker) {
			this.trackers.set(id, (tracker = new MidiClockTracker()))
		}
		const received = this.seconds()
		let position: number | undefined
		switch (type) {
			case "clock":
				position = tracker.pulse(time, received)
				break
			case "start":
				tracker.start()
				break
			case "continue":
				tracker.continue()
				break
			case "stop":
				tracker.stop()
				break
			case "rewind":
				tracker.stop()
				tracker.locate(0)
				break
			case "locate":
				tracker.locate(command.raw[1] | (command.raw[2] << 7))
				break
		}
		if (this.switching || !(this.automatic || this.source === "midi")) {
			return
		}
		void this.enqueue(() => this.follow(id, tracker, type, position, received))
	}
	private async follow(
		id: string,
		tracker: MidiClockTracker,
		type: MidiClockMessage,
		position: number | undefined,
		received: number
	): Promise<void> {
		// The port may have gone, or another been chosen, while this waited its turn
		if (this.trackers.get(id) !== tracker || !this.isEligible(id)) {
			return
		}
		if (type !== "clock" && !this.followTransport) {
			return
		}
		if (this.source === "internal") {
			if (!this.automatic || this.link.inRoom || type === "locate") {
				return
			}
			if (type === "stop" || type === "rewind") {
				await this.transport(type === "stop" ? "stop" : "reset")
				return
			}
			if (type === "clock" && !tracker.isSteady) {
				return
			}
			await this.engage(id)
		} else if (this.source !== "midi") {
			return
		}
		if (id !== this.midiDevice) {
			if (!this.mayLead(tracker, type)) {
				return
			}
			this.midiDevice = id
			this.resetPulseTiming()
			this.relocate = true
			this.notify()
		}
		switch (type) {
			case "clock":
				this.midiPulse(tracker, position, received)
				break
			case "start":
				await this.restart()
				break
			case "continue":
				this.relocate = true
				await this.transport("start")
				break
			case "stop":
				await this.transport("stop")
				break
			case "rewind":
				await this.transport("reset")
				break
			case "locate":
				this.relocate = true
				break
		}
	}
	/** Whether a port may take over from the one being followed */
	private mayLead(tracker: MidiClockTracker, type: MidiClockMessage): boolean {
		const leader = this.trackers.get(this.midiDevice)
		const leading = !!leader?.isFlowing(this.seconds())
		if (type === "clock") {
			return !leading && tracker.isSteady
		}
		if (type === "start" || type === "continue") {
			return !(leading && leader?.playing)
		}
		return !leader
	}
	private midiPulse(
		tracker: MidiClockTracker,
		position: number | undefined,
		received: number
	): void {
		const bpm = tracker.bpm
		if (bpm !== undefined && Math.abs(bpm - this.timer.BPM) > TEMPO_TOLERANCE) {
			this.timer.BPM = Math.round(bpm * 10) / 10
			this.manager.notifyTempoChanged()
		}
		if (!this.manager.transportRunning || this.seconds() - received > STALE_PULSE) {
			this.relocate = true
			return
		}
		let advance = !this.firstMidiPulse
		if (advance && this.relocate && position !== undefined) {
			this.locate(position)
			advance = false
		}
		this.relocate = this.firstMidiPulse = false
		this.clocked = true
		this.timer.externalTrigger(advance)
	}
	/** Move the timer to a song clock, which the next pulse plays without advancing. */
	private locate(position: number): void {
		const { divisions, bars } = this.timer
		if (divisions && bars) {
			this.timer.divisionsElapsed = position % divisions
			this.timer.totalBarsElapsed = Math.floor(position / divisions)
			this.timer.currentBar = this.timer.totalBarsElapsed % bars
		}
	}
	/** @param audioTime AudioContext seconds of the pulse, on the timer's own clock */
	private pulse(timestamp: number, audioTime?: number): void {
		if (!this.manager.transportRunning) {
			return
		}
		if (this.lastPulse !== undefined) {
			const interval = timestamp - this.lastPulse
			if (interval > 0 && interval < 2) {
				this.intervals.push(interval)
				if (this.intervals.length > 24) {
					this.intervals.shift()
				}
				const mean =
					this.intervals.reduce((sum, value) => sum + value, 0) / this.intervals.length
				this.timer.BPM = 60 / (mean * 24)
			} else {
				this.intervals = []
			}
		}
		this.lastPulse = timestamp
		if (audioTime === undefined) {
			this.timer.externalTrigger(!this.firstMidiPulse)
		} else {
			this.timer.externalTrigger(!this.firstMidiPulse, audioTime, {
				scheduledContextTimeSeconds: audioTime
			})
		}
		this.firstMidiPulse = false
	}
	manualTick(): Promise<void> {
		if (this.source === "dvs" && !this.switching) {
			// Re-align the downbeat: the next platter tick lands on bar 1
			return this.enqueue(() => {
				this.timer.resetTimer()
				this.firstMidiPulse = true
			})
		}
		if (this.source !== "manual" || this.switching) {
			return Promise.resolve()
		}
		const timestamp = this.timer.now
		return this.enqueue(() => this.pulse(timestamp))
	}
	handle = (command: IAudioCommand): boolean => {
		const localTransport = [
			Commands.PLAYBACK_START,
			Commands.PLAYBACK_STOP,
			Commands.PLAYBACK_TOGGLE
		].includes(command.type)
		const tempoControl = [
			Commands.TEMPO_TAP,
			Commands.TEMPO_INCREASE,
			Commands.TEMPO_DECREASE
		].includes(command.type)
		const dvs = [Commands.DVS_CLOCK, Commands.DVS_START, Commands.DVS_STOP].includes(
			command.type
		)
		if (tempoControl && this.source !== "internal") {
			return true
		}
		if (dvs) {
			if (this.source === "internal" && command.type === Commands.DVS_CLOCK) {
				// Internal tempo follow happens in the chain
				return false
			}
			if (this.source !== "dvs" || this.switching || !this.dvsAvailable) {
				return true
			}
			const audioTime = command.audioTime
			void this.enqueue(async () => {
				if (this.source !== "dvs" || command.from !== DVS_CONTROL_VINYL_INPUT_ID) {
					return
				}
				if (command.type === Commands.DVS_STOP) {
					this.resetPulseTiming()
					await this.transport("stop")
					return
				}
				// A platter already spinning when DVS was selected has no start to wait for
				if (command.type === Commands.DVS_START || !this.manager.transportRunning) {
					if (this.dvsRestartOnStart || !this.dvsStarted) {
						await this.restart()
					} else {
						// Resume after a pause keeps the musical position
						this.resetPulseTiming()
						await this.transport("start")
					}
					this.dvsStarted = true
				}
				if (command.type === Commands.DVS_CLOCK) {
					// Only trust the worklet time when it shares the timer's AudioContext clock
					const now = this.timer.now
					const sameClock =
						audioTime !== undefined && audioTime <= now && now - audioTime < 1
					const timestamp = sameClock ? audioTime : now
					// A held (reversed) platter leaves a gap that is not tempo
					if (this.lastPulse !== undefined && timestamp - this.lastPulse > 0.5) {
						this.resetPulseTiming()
					}
					this.pulse(timestamp, sameClock ? audioTime : undefined)
				}
			})
			return true
		}
		if (localTransport && (this.source === "shared" || this.source === "dvs")) {
			return true
		}
		// Those buttons are notes, so they only control transport when MIDI was asked for by name
		const mackie =
			this.source === "midi" &&
			!this.automatic &&
			(command.from === this.midiDevice ||
				(!this.midiDevice && this.isEligible(command.from))) &&
			command.channel === 1 &&
			[Commands.NOTE_ON, Commands.NOTE_OFF].includes(command.type) &&
			MACKIE_BUTTONS[command.number]
		if (mackie) {
			if (command.type === Commands.NOTE_ON && command.velocity > 0) {
				this.receive(command.from, mackie, command, this.timer.now)
			}
			return true
		}
		const message = clockMessage(command)
		if (!message) {
			return false
		}
		// WebMIDI ports are heard directly by portMessage
		if (!sharedWebMidi.inputs.some((port) => port.id === command.from)) {
			this.receive(command.from, message, command, this.timer.now)
		}
		return (
			MIDI_TRANSPORT[command.type] !== undefined || this.automatic || this.source === "midi"
		)
	}
	destroy(): void {
		this.abort.abort()
		clearInterval(this.watch)
		this.subscriptions.forEach((subscription) => subscription.abort())
		this.subscriptions.clear()
		if (this.manager.clockCommandHandler === this.handle) {
			this.manager.clockCommandHandler = undefined
		}
	}
}