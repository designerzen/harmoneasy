import { expandMusicEvent } from "../performance.js"
import type { PerformanceEvent } from "../performance.js"
import { PHOTOSYNTH_CONFIGURATION, PHOTOSYNTH_STATE } from "../events.js"

export interface InputCommandFields {
	type: string
	number: number
	channel: number
	velocity: number
	value: number
	pitchBend: number
	startAt: number
	time: number
	from: string
	inputId: string
	text: string
}

/** Translate SDK units to the command fields used by audiobus inputs. */
export const toInputCommandFields = (
	event: PerformanceEvent,
	inputId: string
): InputCommandFields => {
	const time = event.time / 1000
	const rawValue = event.value ?? 0
	const bend = Math.round(
		8192 + Math.max(-1, Math.min(1, rawValue)) * (rawValue < 0 ? 8192 : 8191)
	)
	return {
		type: event.type === "retrigger" ? "noteOn" : event.type,
		number: event.note ?? event.controller ?? 0,
		channel: event.channel,
		velocity: Math.round(Math.max(0, Math.min(1, event.velocity ?? 0)) * 127),
		value:
			event.type === "pitchBend"
				? bend
				: Math.round(Math.max(0, Math.min(1, rawValue)) * 127),
		pitchBend: event.type === "pitchBend" ? bend : 0,
		startAt: time,
		time,
		from: event.source,
		inputId,
		text: `PhotoSYNTH performer ${(event.performer ?? 0) + 1}`
	}
}

export interface PhotosynthRuntimeLike extends EventTarget {
	state: string
	options: { externalClock?: boolean; bpm?: number; [key: string]: unknown }
	now(): number
	onMusic(listener: (event: PerformanceEvent) => void): () => void
	start(camera?: unknown): Promise<void>
	stop(): void
	release(): void
	tick(timeMs: number): void
	dispose(): void
	exportConfiguration(): unknown
	restoreConfiguration(config: unknown): void
}

export interface AbstractInputBase {
	uuid: string
	now: number
	isConnected: boolean
	options: Record<string, unknown>
	dispatch(command: unknown, metadata?: Record<string, unknown>): void
	dispatchEvent(event: Event): boolean
	setAsConnected(): void
	setAsDisconnected(): void
}

export interface AbstractInputConstructor {
	new (options?: Record<string, unknown>): AbstractInputBase
}

export interface CreatePhotosynthInputClassDeps<TCommand = unknown> {
	AbstractInput: AbstractInputConstructor
	musicalCommand: (fields: InputCommandFields) => TCommand
	createRuntime?: (options?: Record<string, unknown>) => PhotosynthRuntimeLike
}

/**
 * Inject AbstractInput and musicalCommand from audiobus. Neither becomes a hard SDK dependency.
 * The returned class implements audiobus's connect/disconnect/updateTime/destroy lifecycle.
 */
export const createPhotosynthInputClass = <TCommand = unknown>({
	AbstractInput,
	musicalCommand,
	createRuntime
}: CreatePhotosynthInputClassDeps<TCommand>) => {
	return class InputPhotosynth extends AbstractInput {
		requiresConnectionControl = true
		runtime: PhotosynthRuntimeLike
		ownsRuntime: boolean
		held = new Map<string, PerformanceEvent>()
		controls = new Map<string, PerformanceEvent>()
		clockPlaying = false
		destroyed = false
		unlisten: () => void
		onState: (event: Event) => void
		onConfiguration: () => void

		constructor(
			options: {
				runtime?: PhotosynthRuntimeLike
				photosynth?: Record<string, unknown>
				configuration?: unknown
				camera?: unknown
				getBpm?: () => number
				now?: () => number
				[key: string]: unknown
			} = {}
		) {
			super({ now: () => performance.now() / 1000, ...options })
			const runtime =
				options.runtime ??
				createRuntime?.({ now: () => this.now * 1000, ...options.photosynth })
			if (!runtime) {
				throw new Error("InputPhotosynth requires options.runtime or createRuntime")
			}
			this.runtime = runtime
			this.ownsRuntime = !options.runtime

			this.unlisten = this.runtime.onMusic((event) => this.receive(event))
			this.onState = (event: Event) => {
				const detail = (event as CustomEvent<string>).detail
				if (detail === "running") {
					this.setAsConnected()
				} else if (detail !== "loading") {
					this.release()
					this.setAsDisconnected()
				}
			}
			this.onConfiguration = () => {
				this.options.configuration = this.runtime.exportConfiguration()
				this.dispatchEvent(new Event("configurationChanged"))
			}

			this.runtime.addEventListener(PHOTOSYNTH_STATE, this.onState)
			this.runtime.addEventListener(PHOTOSYNTH_CONFIGURATION, this.onConfiguration)
			if (options.configuration) {
				this.runtime.restoreConfiguration(options.configuration)
			}
			if (this.runtime.state === "running") {
				this.setAsConnected()
			}
		}

		get name(): string {
			return "PhotoSYNTH"
		}

		get description(): string {
			return "Camera, face and hand motion as musical input"
		}

		hasMidiInput(): boolean {
			return true
		}

		startClock(): void {
			this.clockPlaying = true
		}

		updateTime(now: number): void {
			if (
				!this.runtime.options.externalClock ||
				!this.clockPlaying ||
				!this.isConnected ||
				!Number.isFinite(now)
			) {
				return
			}
			const getBpm = this.options.getBpm as (() => number) | undefined
			const bpm = getBpm?.()
			if (typeof bpm === "number" && Number.isFinite(bpm) && bpm > 0) {
				this.runtime.options.bpm = bpm
			}
			this.runtime.tick(now * 1000)
		}

		stopClock(): void {
			this.clockPlaying = false
			this.runtime.release()
		}

		send(event: PerformanceEvent): void {
			this.dispatch(musicalCommand(toInputCommandFields(event, this.uuid)), {
				performer: event.performer,
				source: event.source
			})
		}

		receive(event: PerformanceEvent): void {
			if (event.type === "instrumentRequest" || event.type === "parameterChange") {
				this.dispatchEvent(new CustomEvent(event.type, { detail: event }))
				return
			}
			if (event.type === "allNotesOff") {
				this.release(event.source, false, event.time)
				return
			}
			for (const value of expandMusicEvent(event)) {
				const key = `${value.source}:${value.channel}:${value.note}`
				if (value.type === "noteOff") {
					if (!this.held.delete(key)) {
						continue
					}
				} else if (value.type === "noteOn" || value.type === "retrigger") {
					if (this.held.has(key)) {
						this.send({
							...this.held.get(key)!,
							type: "noteOff",
							time: value.time,
							velocity: 0
						})
					}
					this.held.set(key, value)
				} else if (value.type === "pitchBend" || value.type === "controlChange") {
					this.controls.set(
						`${value.source}:${value.channel}:${value.type}:${value.controller ?? ""}`,
						value
					)
				} else {
					continue
				}
				this.send(value)
			}
		}

		release(
			source?: string,
			resetControls = true,
			time = this.runtime.now()
		): void {
			for (const [key, event] of this.held) {
				if (source && event.source !== source) {
					continue
				}
				this.send({ ...event, type: "noteOff", velocity: 0, time })
				this.held.delete(key)
			}
			if (!resetControls) {
				return
			}
			for (const [key, event] of this.controls) {
				if (source && event.source !== source) {
					continue
				}
				const value = event.type === "controlChange" && event.controller === 10 ? 0.5 : 0
				this.send({ ...event, value, time })
				this.controls.delete(key)
			}
		}

		async connect(): Promise<void> {
			if (this.destroyed) {
				throw new Error("PhotoSYNTH input was destroyed")
			}
			await this.runtime.start(this.options.camera)
			if (this.runtime.state === "running") {
				this.setAsConnected()
			}
		}

		async disconnect(): Promise<void> {
			this.runtime.stop()
			this.release()
			this.setAsDisconnected()
		}

		destroy(): void {
			if (this.destroyed) {
				return
			}
			this.destroyed = true
			this.runtime.stop()
			this.release()
			this.unlisten()
			this.runtime.removeEventListener(PHOTOSYNTH_STATE, this.onState)
			this.runtime.removeEventListener(PHOTOSYNTH_CONFIGURATION, this.onConfiguration)
			if (this.ownsRuntime) {
				this.runtime.dispose()
			}
			this.setAsDisconnected()
		}
	}
}
