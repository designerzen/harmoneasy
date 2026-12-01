import type { IAudioInput } from "audiobus/io/inputs/input-interface"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import { NOTE_ON, NOTE_OFF, PLAYBACK_STOP, MIDI_STOP } from "audiobus/commands/commands"
import { INPUT_FACTORIES } from "audiobus/io/input-factory"
import { INPUT_DEFINITIONS } from "audiobus/io/input-definitions"
import { registerOutput } from "audiobus/io/output-factory"
import { requiring } from "audiobus/io/device-requirements"

export const XR_DAW_ID = "xr-daw"

interface Note {
	id: string
	trackId: string
	pitch: number
	velocity: number
	start: number
	duration: number
}
interface Project {
	version: 1
	name: string
	ppq: number
	tempos: { tick: number; bpm: number }[]
	tracks: {
		id: string
		name: string
		gain: number
		muted: boolean
		channel: number
		drums: boolean
	}[]
	notes: Note[]
}
export interface XrDawElement extends HTMLElement {
	ready: Promise<unknown>
	input: IAudioInput
	output: IAudioOutput
	project: Project | undefined
	audioContext?: AudioContext
	destination?: AudioNode
	monitor: boolean
	stop(): void
}
interface Options {
	audioContext?: AudioContext
	destination?: AudioNode
	mixer?: GainNode
	project?: Project
	getBpm?: () => number
}

async function createElement(options: Options): Promise<XrDawElement> {
	// Upstream is a standalone distribution with its own relative worker/asset URLs.
	const base = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/"
	const url = new URL(`${base}xr-daw/xr-daw.js`, document.baseURI).href
	await import(/* @vite-ignore */ url)
	const element = document.createElement(XR_DAW_ID) as XrDawElement
	element.audioContext = options.audioContext
	element.destination = options.mixer ?? options.destination
	element.monitor = false
	element.style.cssText = "display:block;width:100%;min-width:320px;height:640px"
	if (options.project) {
		element.project = options.project
	}
	return element
}

/** Use the component's native EventTarget so command origin and channels survive. */
export function createXrDawInput(element: XrDawElement): IAudioInput {
	const input = element.input
	Object.defineProperty(input, "options", { get: () => ({ project: element.project }) })
	input.destroyGui = async () => {
		element.stop()
		element.remove()
	}
	input.stopClock = () => element.stop()
	return input
}

/** A bounded, silent note history rendered by the upstream spatial sequencer. */
export class XrDawOutput implements IAudioOutput {
	readonly uuid = `Output-XrDaw-${crypto.randomUUID()}`
	readonly name = "XR DAW"
	readonly description = "Visualise incoming notes in a spatial timeline"
	readonly isHidden = false
	readonly requiresConnectionControl = false
	readonly configurationAffectsNoteRouting = false
	private connected = true
	private epoch?: number
	private active = new Map<string, Note>()
	private frame = 0
	private project: Project

	constructor(
		private element: XrDawElement,
		private settings: Options = {}
	) {
		const tempo = settings.getBpm?.() ?? 120
		this.project = {
			version: 1,
			name: "Harmoneasy live notes",
			ppq: 480,
			tempos: [{ tick: 0, bpm: Number.isFinite(tempo) && tempo > 0 ? tempo : 120 }],
			tracks: [],
			notes: []
		}
		element.project = this.project
	}
	get isConnected() {
		return this.connected
	}
	hasMidiOutput() {
		return true
	}
	hasAudioOutput() {
		return false
	}
	getNoteKey(command: IAudioCommand) {
		return `${command.channel}:${command.number}`
	}
	private now(command?: IAudioCommand) {
		return (
			command?.audioTime ??
			this.settings.audioContext?.currentTime ??
			(command?.startAt ?? performance.now()) / 1000
		)
	}
	private tick(time: number) {
		this.epoch ??= time
		return Math.max(
			0,
			((time - this.epoch) * this.project.ppq * this.project.tempos[0].bpm) / 60
		)
	}
	private flush() {
		if (this.frame) {
			return
		}
		this.frame = requestAnimationFrame(() => {
			this.frame = 0
			this.element.project = this.project
		})
	}
	sendCommand(command: IAudioCommand) {
		if (!this.connected) {
			return
		}
		if (command.type === PLAYBACK_STOP || command.type === MIDI_STOP) {
			this.allNotesOff()
			return
		}
		if (command.type !== NOTE_ON && command.type !== NOTE_OFF) {
			return
		}
		const { channel, number, velocity } = command
		if (
			!Number.isInteger(channel) ||
			channel < 1 ||
			channel > 16 ||
			!Number.isInteger(number) ||
			number < 0 ||
			number > 127
		) {
			return
		}
		const key = this.getNoteKey(command)
		const tick = this.tick(this.now(command))
		const previous = this.active.get(key)
		if (previous) {
			previous.duration = Math.max(1, tick - previous.start)
			this.active.delete(key)
		}
		if (command.type === NOTE_ON && Number.isFinite(velocity) && velocity > 0) {
			const trackId = `channel-${channel}`
			if (!this.project.tracks.some((track) => track.id === trackId)) {
				this.project.tracks.push({
					id: trackId,
					name: `Channel ${channel}`,
					gain: 1,
					muted: false,
					channel: channel - 1,
					drums: channel === 10
				})
			}
			const note = {
				id: crypto.randomUUID(),
				trackId,
				pitch: number,
				velocity: Math.min(127, velocity) / 127,
				start: tick,
				duration: 120
			}
			this.project.notes.push(note)
			this.active.set(key, note)
			if (this.project.notes.length > 2048) {
				const removed = this.project.notes.shift()!
				for (const [held, value] of this.active) {
					if (value === removed) {
						this.active.delete(held)
					}
				}
			}
		}
		this.flush()
	}
	noteOn(number: number, velocity: number) {
		this.sendCommand({ type: NOTE_ON, channel: 1, number, velocity } as IAudioCommand)
	}
	noteOff(number: number) {
		this.sendCommand({ type: NOTE_OFF, channel: 1, number, velocity: 0 } as IAudioCommand)
	}
	allNotesOff() {
		const tick = this.tick(this.now())
		for (const note of this.active.values()) {
			note.duration = Math.max(1, tick - note.start)
		}
		this.active.clear()
		this.flush()
	}
	async connect() {
		this.connected = true
	}
	async disconnect() {
		this.allNotesOff()
		this.connected = false
		await this.destroyGui()
	}
	async createGui() {
		return this.element
	}
	async destroyGui() {
		cancelAnimationFrame(this.frame)
		this.frame = 0
		this.element.project = this.project
		this.element.stop()
		this.element.remove()
	}
}

export function registerXrDaw() {
	const common = {
		id: XR_DAW_ID,
		name: "XR DAW",
		icon: "/icons/device-visualizer.svg",
		attribution: {
			author: "designerzen",
			sourceUrl: "https://github.com/designerzen/xr-daw",
			license: "MIT",
			licenseUrls: ["https://github.com/designerzen/xr-daw/blob/main/LICENSE"]
		}
	}
	const definition = {
		...common,
		type: "generator" as const,
		subtype: "sequencer" as const,
		category: "Generator",
		description: "Compose in a spatial sequencer and dispatch its notes into the chain"
	}
	INPUT_DEFINITIONS[XR_DAW_ID] = definition
	const factory = {
		...definition,
		...requiring("page", "webAudio", "webgl2"),
		create: async (options: Options = {}) => createXrDawInput(await createElement(options))
	}
	const index = INPUT_FACTORIES.findIndex((entry) => entry.id === XR_DAW_ID)
	if (index < 0) {
		INPUT_FACTORIES.push(factory)
	} else {
		INPUT_FACTORIES[index] = factory
	}
	registerOutput({
		definition: {
			...common,
			type: "visual",
			subtype: "visualiser",
			category: "Visualiser",
			description: "Visualise incoming notes in an interactive spatial timeline"
		},
		requires: ["page", "webAudio", "webgl2"],
		create: async (options = {}) => new XrDawOutput(await createElement(options), options)
	})
}