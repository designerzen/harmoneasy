import type { ControlDescriptor, ControlValue, UiDescriptor } from "control-surface/types"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import type { AudioClockTick } from "audiobus/timing/audio-clock-tick"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import { NOTE_ON } from "audiobus/commands/commands"
import {
	EVENT_CONTEXT_MENU,
	EVENT_KEY_DOWN,
	EVENT_LOST_POINTER_CAPTURE,
	EVENT_POINTER_CANCEL,
	EVENT_POINTER_DOWN,
	EVENT_POINTER_LEAVE,
	EVENT_POINTER_MOVE,
	EVENT_POINTER_UP,
	EVENT_RESIZE
} from "audiobus/events/event-constants"
import { subscribeControls } from "audiobus/io/component-ui"
import {
	action,
	bounded,
	changed,
	devicePanel,
	gadgetSelect,
	numberControl
} from "audiobus/io/device-controls"
import {
	COMMERCIAL_MODES,
	DEFAULT_PHYSICS_PARAMS,
	FerrofluidSimulation,
	type CommercialMode,
	type FerrofluidPhysicsParams,
	type PointerContact,
	type PointerTool,
	type SpectrumFeatures
} from "./ferrofluid-physics"
import {
	createFerrofluidRenderer,
	unprojectCanvasToVessel,
	type FerrofluidRenderer
} from "./ferrofluid-renderer"
import "./output-ferrofluid.css"

export interface FerrofluidSettings extends FerrofluidPhysicsParams {
	tool: PointerTool
	cameraTilt: number
	backlight: number
	iridescence: number
}

export interface FerrofluidOptions extends Partial<FerrofluidSettings> {
	mixer?: GainNode
	audioContext?: AudioContext
	gridSize?: number
	preferCanvas2D?: boolean
	now?: () => number
}

export const DEFAULT_FERROFLUID_SETTINGS: FerrofluidSettings = {
	...DEFAULT_PHYSICS_PARAMS,
	tool: "poke",
	cameraTilt: 0.44,
	backlight: 1.0,
	iridescence: 0.35
}

const VALID_MODES = new Set<string>(COMMERCIAL_MODES.map((entry) => entry.id))
const VALID_TOOLS = new Set<string>(["poke", "magnet", "repel"])

// 8 logarithmic frequency band edges in Hz (Sub-bass through Air).
const BAND_EDGES_HZ = [20, 60, 150, 350, 800, 1800, 4000, 9000, 18000]

const POINTER_TOOLS: ReadonlyArray<{ value: PointerTool; name: string }> = [
	{ value: "poke", name: "Finger Poke" },
	{ value: "magnet", name: "Magnet Wand" },
	{ value: "repel", name: "Repel Field" }
]

interface TrackedPointer {
	id: number
	x: number
	y: number
	vx: number
	vy: number
	pressure: number
	tool: PointerTool
	active: boolean
	lastTime: number
}

/**
 * Extract 8 logarithmic spectrum bands, RMS energy, onset transient flux, and
 * normalized spectral centroid from a Web Audio AnalyserNode FFT byte buffer.
 */
export function extractSpectrumFeatures(
	frequencyBins: Uint8Array,
	sampleRate: number,
	previousBassEnergy: number
): { features: SpectrumFeatures; nextBassEnergy: number } {
	const binCount = frequencyBins.length
	if (binCount === 0 || sampleRate <= 0) {
		return {
			features: { bands: [0, 0, 0, 0, 0, 0, 0, 0], energy: 0, transient: 0, centroid: 0.35 },
			nextBassEnergy: previousBassEnergy * 0.9
		}
	}
	const nyquist = sampleRate * 0.5
	const binHz = nyquist / binCount
	const bands = new Array<number>(8).fill(0)

	for (let b = 0; b < 8; b++) {
		const loBin = Math.max(0, Math.floor(BAND_EDGES_HZ[b] / binHz))
		const hiBin = Math.min(
			binCount - 1,
			Math.max(loBin, Math.ceil(BAND_EDGES_HZ[b + 1] / binHz))
		)
		let sum = 0
		let peak = 0
		let count = 0
		for (let i = loBin; i <= hiBin; i++) {
			const v = frequencyBins[i] / 255
			sum += v
			if (v > peak) {
				peak = v
			}
			count++
		}
		const avg = count > 0 ? sum / count : 0
		// Blend mean and peak so narrow harmonic notes still excite their band vividly.
		bands[b] = Math.min(1, avg * 0.55 + peak * 0.45)
	}

	let sumSq = 0
	let weightedSum = 0
	let weightTotal = 0
	for (let b = 0; b < 8; b++) {
		const val = bands[b]
		sumSq += val * val
		weightedSum += val * (b / 7)
		weightTotal += val
	}
	const energy = Math.min(1, Math.sqrt(sumSq / 8))
	const centroid = weightTotal > 0.02 ? weightedSum / weightTotal : 0.35

	// Half-wave rectified bass flux detects kick & snare transients crisply.
	const bassEnergy = bands[0] * 0.55 + bands[1] * 0.45
	const flux = Math.max(0, bassEnergy - previousBassEnergy)
	const transient = Math.min(1, flux * 3.2)
	const nextBassEnergy = previousBassEnergy * 0.84 + bassEnergy * 0.16

	return {
		features: { bands, energy, transient, centroid },
		nextBassEnergy
	}
}

export default class OutputFerrofluid extends EventTarget implements IAudioOutput {
	static ID = 0

	readonly uuid = `Output-Ferrofluid-${OutputFerrofluid.ID++}`
	readonly requiresConnectionControl = false
	readonly configurationAffectsNoteRouting = false
	readonly settingsMenuLabel = "Ferrofluid physics…"
	readonly simulation: FerrofluidSimulation

	#settings: FerrofluidSettings
	#mixer?: GainNode
	#audioContext?: AudioContext
	#analyser: AnalyserNode | null = null
	#frequencyData: Uint8Array<ArrayBuffer> = new Uint8Array(0)
	#previousBassEnergy = 0
	#preferCanvas2D: boolean
	#nowFn: () => number
	#connected = true

	#gui: HTMLElement | null = null
	#canvas: HTMLCanvasElement | null = null
	#statusEl: HTMLElement | null = null
	#modeSelect: ReturnType<typeof gadgetSelect> | null = null
	#toolSelect: ReturnType<typeof gadgetSelect> | null = null
	#renderer: FerrofluidRenderer | null = null
	#resizeObserver: ResizeObserver | null = null
	#interactionEvents: AbortController | null = null
	#animationFrameId: number | null = null
	#lastFrameTime = 0

	#pointers = new Map<number, TrackedPointer>()
	#hoverPointer: TrackedPointer | null = null
	#keyboardCursor = { x: 0, y: 0, activeUntil: 0 }
	#lastSpectrum: SpectrumFeatures = {
		bands: [0, 0, 0, 0, 0, 0, 0, 0],
		energy: 0,
		transient: 0,
		centroid: 0.35
	}

	get name(): string {
		return "Ferrofluid"
	}

	get description(): string {
		return "Interactive ferrofluid physics visualiser driven by audio spectrum and touch"
	}

	get isConnected(): boolean {
		return this.#connected
	}

	get isHidden(): boolean {
		return false
	}

	get options(): FerrofluidSettings {
		return { ...this.#settings }
	}

	get activePointerCount(): number {
		return this.#pointers.size
	}

	constructor(options: FerrofluidOptions = {}) {
		super()
		this.#preferCanvas2D = Boolean(options.preferCanvas2D)
		this.#nowFn = options.now ?? (() => performance.now() / 1000)

		const initialMode = VALID_MODES.has(String(options.mode))
			? (options.mode as CommercialMode)
			: DEFAULT_FERROFLUID_SETTINGS.mode
		const modeDefaults = COMMERCIAL_MODES.find((m) => m.id === initialMode)?.defaults ?? {}

		this.#settings = {
			...DEFAULT_FERROFLUID_SETTINGS,
			...modeDefaults,
			mode: initialMode,
			tool: VALID_TOOLS.has(String(options.tool))
				? (options.tool as PointerTool)
				: DEFAULT_FERROFLUID_SETTINGS.tool,
			surfaceTension: bounded(
				options.surfaceTension,
				modeDefaults.surfaceTension ?? DEFAULT_FERROFLUID_SETTINGS.surfaceTension,
				0.008,
				0.06
			),
			susceptibility: bounded(
				options.susceptibility,
				modeDefaults.susceptibility ?? DEFAULT_FERROFLUID_SETTINGS.susceptibility,
				0.6,
				4.5
			),
			viscosity: bounded(
				options.viscosity,
				modeDefaults.viscosity ?? DEFAULT_FERROFLUID_SETTINGS.viscosity,
				0.01,
				0.25
			),
			gravity: bounded(
				options.gravity,
				modeDefaults.gravity ?? DEFAULT_FERROFLUID_SETTINGS.gravity,
				2.0,
				20.0
			),
			magneticDrive: bounded(
				options.magneticDrive,
				modeDefaults.magneticDrive ?? DEFAULT_FERROFLUID_SETTINGS.magneticDrive,
				0.2,
				2.5
			),
			audioSensitivity: bounded(
				options.audioSensitivity,
				DEFAULT_FERROFLUID_SETTINGS.audioSensitivity,
				0.0,
				3.0
			),
			idleActivity: bounded(
				options.idleActivity,
				modeDefaults.idleActivity ?? DEFAULT_FERROFLUID_SETTINGS.idleActivity,
				0.0,
				1.0
			),
			poolFill: bounded(
				options.poolFill,
				modeDefaults.poolFill ?? DEFAULT_FERROFLUID_SETTINGS.poolFill,
				0.25,
				0.85
			),
			cameraTilt: bounded(
				options.cameraTilt,
				DEFAULT_FERROFLUID_SETTINGS.cameraTilt,
				0.15,
				0.85
			),
			backlight: bounded(options.backlight, DEFAULT_FERROFLUID_SETTINGS.backlight, 0.2, 1.6),
			iridescence: bounded(
				options.iridescence,
				DEFAULT_FERROFLUID_SETTINGS.iridescence,
				0.0,
				1.0
			)
		}

		this.simulation = new FerrofluidSimulation(options.gridSize ?? 88, this.#settings)
		this.#mixer = options.mixer
		this.#audioContext = options.audioContext ?? (options.mixer as any)?.context
		this.#attachAnalyser()
	}

	hasMidiOutput(): boolean {
		return false
	}
	hasAudioOutput(): boolean {
		return false
	}
	hasAutomationOutput(): boolean {
		return false
	}
	hasMpeOutput(): boolean {
		return false
	}
	hasOscOutput(): boolean {
		return false
	}
	hasSysexOutput(): boolean {
		return false
	}

	getUiDescriptor(): UiDescriptor {
		const controls: ControlDescriptor[] = [
			{
				id: "mode",
				label: "Unit mode",
				group: "Commercial Unit",
				widget: "select",
				choices: COMMERCIAL_MODES.map((entry) => ({
					label: entry.name,
					value: entry.id
				}))
			},
			{
				id: "tool",
				label: "Touch tool",
				group: "Interaction",
				widget: "select",
				choices: POINTER_TOOLS.map((entry) => ({
					label: entry.name,
					value: entry.value
				}))
			},
			{
				id: "magneticDrive",
				label: "Magnetic drive",
				group: "Physics",
				widget: "slider",
				min: 0.2,
				max: 2.5,
				step: 0.05,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.magneticDrive
			},
			{
				id: "audioSensitivity",
				label: "Audio sensitivity",
				group: "Physics",
				widget: "slider",
				min: 0,
				max: 3,
				step: 0.05,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.audioSensitivity
			},
			{
				id: "surfaceTension",
				label: "Surface tension (N/m)",
				group: "Physics",
				widget: "slider",
				min: 0.008,
				max: 0.06,
				step: 0.001,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.surfaceTension
			},
			{
				id: "susceptibility",
				label: "Susceptibility (χ)",
				group: "Physics",
				widget: "slider",
				min: 0.6,
				max: 4.5,
				step: 0.1,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.susceptibility
			},
			{
				id: "viscosity",
				label: "Viscosity (Pa·s)",
				group: "Physics",
				widget: "slider",
				min: 0.01,
				max: 0.25,
				step: 0.005,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.viscosity
			},
			{
				id: "gravity",
				label: "Gravity (m/s²)",
				group: "Physics",
				widget: "slider",
				min: 2,
				max: 20,
				step: 0.2,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.gravity
			},
			{
				id: "idleActivity",
				label: "Idle motion",
				group: "Commercial Unit",
				widget: "slider",
				min: 0,
				max: 1,
				step: 0.05,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.idleActivity
			},
			{
				id: "poolFill",
				label: "Fluid volume",
				group: "Physics",
				widget: "slider",
				min: 0.25,
				max: 0.85,
				step: 0.02,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.poolFill
			},
			{
				id: "cameraTilt",
				label: "Camera angle",
				group: "Visual",
				widget: "slider",
				min: 0.15,
				max: 0.85,
				step: 0.02,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.cameraTilt
			},
			{
				id: "backlight",
				label: "Backlight",
				group: "Visual",
				widget: "slider",
				min: 0.2,
				max: 1.6,
				step: 0.05,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.backlight
			},
			{
				id: "iridescence",
				label: "Oil iridescence",
				group: "Visual",
				widget: "slider",
				min: 0,
				max: 1,
				step: 0.05,
				defaultValue: DEFAULT_FERROFLUID_SETTINGS.iridescence
			}
		]
		return { title: this.name, controls }
	}

	getControlValue(id: string): ControlValue | undefined {
		return this.#settings[id as keyof FerrofluidSettings]
	}

	setControlValue(id: string, value: ControlValue): void {
		if (id === "mode" && typeof value === "string" && VALID_MODES.has(value)) {
			this.setCommercialMode(value as CommercialMode)
			return
		}
		this.configure({ [id]: value } as Partial<FerrofluidSettings>)
	}

	subscribeControls(listener: () => void): () => void {
		return subscribeControls(this, listener)
	}

	setCommercialMode(mode: CommercialMode): void {
		if (!VALID_MODES.has(mode)) {
			return
		}
		this.simulation.applyCommercialMode(mode)
		Object.assign(this.#settings, this.simulation.params)
		this.#modeSelect?.set(mode)
		this.#updateStatusText()
		changed(this)
	}

	configure(patch: Partial<FerrofluidSettings>): void {
		if (patch.mode && VALID_MODES.has(patch.mode)) {
			this.#settings.mode = patch.mode
		}
		if (patch.tool && VALID_TOOLS.has(patch.tool)) {
			this.#settings.tool = patch.tool
		}
		if (patch.surfaceTension !== undefined) {
			this.#settings.surfaceTension = bounded(
				patch.surfaceTension,
				this.#settings.surfaceTension,
				0.008,
				0.06
			)
		}
		if (patch.susceptibility !== undefined) {
			this.#settings.susceptibility = bounded(
				patch.susceptibility,
				this.#settings.susceptibility,
				0.6,
				4.5
			)
		}
		if (patch.viscosity !== undefined) {
			this.#settings.viscosity = bounded(
				patch.viscosity,
				this.#settings.viscosity,
				0.01,
				0.25
			)
		}
		if (patch.gravity !== undefined) {
			this.#settings.gravity = bounded(patch.gravity, this.#settings.gravity, 2.0, 20.0)
		}
		if (patch.magneticDrive !== undefined) {
			this.#settings.magneticDrive = bounded(
				patch.magneticDrive,
				this.#settings.magneticDrive,
				0.2,
				2.5
			)
		}
		if (patch.audioSensitivity !== undefined) {
			this.#settings.audioSensitivity = bounded(
				patch.audioSensitivity,
				this.#settings.audioSensitivity,
				0.0,
				3.0
			)
		}
		if (patch.idleActivity !== undefined) {
			this.#settings.idleActivity = bounded(
				patch.idleActivity,
				this.#settings.idleActivity,
				0.0,
				1.0
			)
		}
		if (patch.poolFill !== undefined) {
			this.#settings.poolFill = bounded(patch.poolFill, this.#settings.poolFill, 0.25, 0.85)
		}
		if (patch.cameraTilt !== undefined) {
			this.#settings.cameraTilt = bounded(
				patch.cameraTilt,
				this.#settings.cameraTilt,
				0.15,
				0.85
			)
		}
		if (patch.backlight !== undefined) {
			this.#settings.backlight = bounded(patch.backlight, this.#settings.backlight, 0.2, 1.6)
		}
		if (patch.iridescence !== undefined) {
			this.#settings.iridescence = bounded(
				patch.iridescence,
				this.#settings.iridescence,
				0.0,
				1.0
			)
		}

		this.simulation.configure(this.#settings)
		this.#modeSelect?.set(this.#settings.mode)
		this.#toolSelect?.set(this.#settings.tool)
		if (this.#canvas) {
			this.#canvas.dataset.tool = this.#settings.tool
		}
		this.#updateStatusText()
		changed(this)
	}

	#attachAnalyser(): void {
		if (!this.#mixer || !this.#audioContext?.createAnalyser || this.#analyser) {
			return
		}
		const analyser = this.#audioContext.createAnalyser()
		analyser.fftSize = 1024
		analyser.smoothingTimeConstant = 0.72
		this.#mixer.connect(analyser)
		this.#analyser = analyser
		this.#frequencyData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
	}

	#detachAnalyser(): void {
		if (!this.#analyser) {
			return
		}
		try {
			this.#mixer?.disconnect(this.#analyser)
		} catch {
			// Already disconnected.
		}
		try {
			this.#analyser.disconnect()
		} catch {
			// Already disconnected.
		}
		this.#analyser = null
	}

	/** Step physics and render one frame (also directly callable in headless tests). */
	stepAndRender(dtSeconds = 1 / 60): void {
		if (this.#analyser && this.#frequencyData.length > 0) {
			this.#analyser.getByteFrequencyData(this.#frequencyData)
			const { features, nextBassEnergy } = extractSpectrumFeatures(
				this.#frequencyData,
				this.#audioContext?.sampleRate || 48000,
				this.#previousBassEnergy
			)
			this.#previousBassEnergy = nextBassEnergy
			this.#lastSpectrum = features
		} else {
			// Decay residual spectrum when running in MIDI-only or silent mode.
			this.#lastSpectrum = {
				bands: this.#lastSpectrum.bands.map((v) => v * 0.88),
				energy: this.#lastSpectrum.energy * 0.88,
				transient: this.#lastSpectrum.transient * 0.75,
				centroid: this.#lastSpectrum.centroid
			}
		}

		const contacts = this.#collectPointerContacts()
		this.simulation.step(dtSeconds, this.#lastSpectrum, contacts)

		if (this.#renderer) {
			this.#renderer.render({
				size: this.simulation.size,
				packedTexture: this.simulation.packedTexture,
				surface: this.simulation.surface,
				mode: this.#settings.mode,
				time: this.simulation.elapsedTime,
				energy: this.simulation.currentEnergy,
				transient: this.simulation.currentTransient,
				centroid: this.simulation.currentCentroid,
				bands: this.#lastSpectrum.bands,
				cameraTilt: this.#settings.cameraTilt,
				backlight: this.#settings.backlight,
				iridescence: this.#settings.iridescence,
				pointers: contacts
			})
		}
	}

	#collectPointerContacts(): PointerContact[] {
		const list: PointerContact[] = []
		for (const ptr of this.#pointers.values()) {
			list.push({
				id: ptr.id,
				x: ptr.x,
				y: ptr.y,
				vx: ptr.vx,
				vy: ptr.vy,
				pressure: ptr.pressure,
				tool: ptr.tool,
				active: ptr.active
			})
			// Gently decay pointer velocity between move events so holding still settles.
			ptr.vx *= 0.82
			ptr.vy *= 0.82
		}
		if (this.#hoverPointer && !this.#pointers.has(this.#hoverPointer.id)) {
			list.push({
				id: this.#hoverPointer.id,
				x: this.#hoverPointer.x,
				y: this.#hoverPointer.y,
				vx: this.#hoverPointer.vx,
				vy: this.#hoverPointer.vy,
				pressure: 0.35,
				tool: this.#settings.tool,
				active: false
			})
			this.#hoverPointer.vx *= 0.8
			this.#hoverPointer.vy *= 0.8
		}
		if (this.#keyboardCursor.activeUntil > this.#nowFn()) {
			list.push({
				id: -1,
				x: this.#keyboardCursor.x,
				y: this.#keyboardCursor.y,
				vx: 0,
				vy: 0,
				pressure: 0.85,
				tool: this.#settings.tool,
				active: true
			})
		}
		return list
	}

	#canvasToVessel(clientX: number, clientY: number): { x: number; y: number } {
		const canvas = this.#canvas
		if (!canvas) {
			return { x: 0, y: 0 }
		}
		const rect = canvas.getBoundingClientRect()
		const width = Math.max(1, rect.width || canvas.width || 400)
		const height = Math.max(1, rect.height || canvas.height || 300)
		const u = (clientX - rect.left) / width
		const v = (clientY - rect.top) / height
		return unprojectCanvasToVessel(u, v, width, height, this.#settings.cameraTilt)
	}

	#resolveToolForEvent(event: PointerEvent): PointerTool {
		// Right-click or Alt/Shift drag acts as an instant handheld neodymium magnet wand.
		if (event.button === 2 || (event.buttons & 2) !== 0 || event.altKey || event.shiftKey) {
			return "magnet"
		}
		return this.#settings.tool
	}

	#bindInteractions(canvas: HTMLCanvasElement): void {
		this.#interactionEvents?.abort()
		this.#interactionEvents = new AbortController()
		const options = { signal: this.#interactionEvents.signal }

		canvas.addEventListener(
			EVENT_CONTEXT_MENU,
			(event) => {
				event.preventDefault()
			},
			options
		)

		canvas.addEventListener(
			EVENT_POINTER_DOWN,
			(event) => {
				if (event.button !== 0 && event.button !== 2) {
					return
				}
				event.stopPropagation()
				canvas.focus()
				try {
					canvas.setPointerCapture(event.pointerId)
				} catch {
					// Synthetic events in tests may not register pointer capture.
				}
				const pos = this.#canvasToVessel(event.clientX, event.clientY)
				const tool = this.#resolveToolForEvent(event)
				const pressure = event.pressure > 0 ? Math.min(1, event.pressure) : 0.78
				const now = this.#nowFn()
				this.#pointers.set(event.pointerId, {
					id: event.pointerId,
					x: pos.x,
					y: pos.y,
					vx: 0,
					vy: 0,
					pressure,
					tool,
					active: true,
					lastTime: now
				})
				if (tool === "poke") {
					this.simulation.poke(pos.x, pos.y, 0.7 + pressure * 0.7)
				} else if (tool === "repel") {
					this.simulation.poke(pos.x, pos.y, 0.9 + pressure * 0.6, 0.28)
				}
			},
			options
		)

		canvas.addEventListener(
			EVENT_POINTER_MOVE,
			(event) => {
				const pos = this.#canvasToVessel(event.clientX, event.clientY)
				const now = this.#nowFn()
				const tracked = this.#pointers.get(event.pointerId)
				if (tracked) {
					event.stopPropagation()
					const dt = Math.max(0.004, now - tracked.lastTime)
					tracked.vx = Math.max(-8, Math.min(8, (pos.x - tracked.x) / dt))
					tracked.vy = Math.max(-8, Math.min(8, (pos.y - tracked.y) / dt))
					tracked.x = pos.x
					tracked.y = pos.y
					tracked.pressure =
						event.pressure > 0 ? Math.min(1, event.pressure) : tracked.pressure
					tracked.lastTime = now
					return
				}
				if (event.pointerType === "mouse") {
					const prev = this.#hoverPointer
					const dt = prev ? Math.max(0.004, now - prev.lastTime) : 0.016
					this.#hoverPointer = {
						id: event.pointerId,
						x: pos.x,
						y: pos.y,
						vx: prev ? Math.max(-6, Math.min(6, (pos.x - prev.x) / dt)) : 0,
						vy: prev ? Math.max(-6, Math.min(6, (pos.y - prev.y) / dt)) : 0,
						pressure: 0.35,
						tool: this.#settings.tool,
						active: false,
						lastTime: now
					}
				}
			},
			options
		)

		const release = (event: PointerEvent) => {
			this.#pointers.delete(event.pointerId)
			try {
				if (canvas.hasPointerCapture(event.pointerId)) {
					canvas.releasePointerCapture(event.pointerId)
				}
			} catch {
				// Ignore synthetic release errors.
			}
			if (event.pointerType !== "mouse") {
				this.#hoverPointer = null
			}
		}

		canvas.addEventListener(EVENT_POINTER_UP, release, options)
		canvas.addEventListener(EVENT_POINTER_CANCEL, release, options)
		canvas.addEventListener(EVENT_LOST_POINTER_CAPTURE, release, options)
		canvas.addEventListener(
			EVENT_POINTER_LEAVE,
			(event) => {
				if (!this.#pointers.has(event.pointerId)) {
					this.#hoverPointer = null
				}
			},
			options
		)

		canvas.addEventListener(
			EVENT_KEY_DOWN,
			(event) => {
				const step = 0.14
				if (event.key === "ArrowLeft") {
					event.preventDefault()
					this.#keyboardCursor.x = Math.max(-0.85, this.#keyboardCursor.x - step)
					this.#keyboardCursor.activeUntil = this.#nowFn() + 0.6
				} else if (event.key === "ArrowRight") {
					event.preventDefault()
					this.#keyboardCursor.x = Math.min(0.85, this.#keyboardCursor.x + step)
					this.#keyboardCursor.activeUntil = this.#nowFn() + 0.6
				} else if (event.key === "ArrowUp") {
					event.preventDefault()
					this.#keyboardCursor.y = Math.min(0.85, this.#keyboardCursor.y + step)
					this.#keyboardCursor.activeUntil = this.#nowFn() + 0.6
				} else if (event.key === "ArrowDown") {
					event.preventDefault()
					this.#keyboardCursor.y = Math.max(-0.85, this.#keyboardCursor.y - step)
					this.#keyboardCursor.activeUntil = this.#nowFn() + 0.6
				} else if (event.key === " " || event.key === "Enter") {
					event.preventDefault()
					this.#keyboardCursor.activeUntil = this.#nowFn() + 0.45
					this.simulation.poke(this.#keyboardCursor.x, this.#keyboardCursor.y, 1.1)
				} else if (event.key === "1") {
					this.setCommercialMode("venom")
				} else if (event.key === "2") {
					this.setCommercialMode("vanderwaals")
				} else if (event.key === "3") {
					this.setCommercialMode("ferroflow")
				} else if (event.key === "4") {
					this.setCommercialMode("spectral-ring")
				} else if (event.key === "p" || event.key === "P") {
					this.configure({ tool: "poke" })
				} else if (event.key === "m" || event.key === "M") {
					this.configure({ tool: "magnet" })
				} else if (event.key === "r" || event.key === "R") {
					this.configure({ tool: "repel" })
				}
			},
			options
		)
	}

	#updateStatusText(): void {
		if (!this.#statusEl) {
			return
		}
		const preset = COMMERCIAL_MODES.find((entry) => entry.id === this.#settings.mode)
		const thresholds = this.simulation.getThresholds()
		const lambdaMm = (thresholds.criticalWavelength * 1000).toFixed(1)
		const bcMt = (thresholds.criticalFluxB * 1000).toFixed(2)
		const backend = this.#renderer?.backend ?? "initializing"
		this.#statusEl.textContent = `${preset?.name ?? "Ferrofluid"} · λc ${lambdaMm} mm · Bc ${bcMt} mT · Poke/drag (multi-touch) · Right-click for Magnet Wand · ${backend}`
	}

	#handleResize = (): void => {
		const canvas = this.#canvas
		if (!canvas) {
			return
		}
		const rect = canvas.getBoundingClientRect()
		const width = Math.max(240, rect.width || 480)
		const height = Math.max(180, rect.height || 360)
		const ratio = Math.min(2, globalThis.devicePixelRatio || 1)
		const pixelW = Math.round(width * ratio)
		const pixelH = Math.round(height * ratio)
		if (canvas.width !== pixelW || canvas.height !== pixelH) {
			canvas.width = pixelW
			canvas.height = pixelH
			this.#renderer?.resize(pixelW, pixelH)
		}
	}

	#startLoop(): void {
		if (this.#animationFrameId !== null || !this.#connected) {
			return
		}
		this.#lastFrameTime = this.#nowFn()
		const tick = () => {
			this.#animationFrameId = null
			if (!this.#gui || !this.#connected) {
				return
			}
			const now = this.#nowFn()
			const dt = Math.max(1 / 120, Math.min(1 / 20, now - this.#lastFrameTime || 1 / 60))
			this.#lastFrameTime = now
			if (!document.hidden && this.#canvas?.isConnected) {
				this.stepAndRender(dt)
			}
			this.#animationFrameId = requestAnimationFrame(tick)
		}
		this.#animationFrameId = requestAnimationFrame(tick)
	}

	#stopLoop(): void {
		if (this.#animationFrameId !== null) {
			cancelAnimationFrame(this.#animationFrameId)
			this.#animationFrameId = null
		}
	}

	async createGui(): Promise<HTMLElement> {
		if (this.#gui) {
			return this.#gui
		}
		const panel = devicePanel()
		panel.classList.add("audiobus-ferrofluid")
		this.#gui = panel

		const stage = document.createElement("div")
		stage.className = "audiobus-ferrofluid-stage"

		const canvas = document.createElement("canvas")
		canvas.className = "audiobus-ferrofluid-canvas"
		canvas.width = 480
		canvas.height = 360
		canvas.tabIndex = 0
		canvas.dataset.tool = this.#settings.tool
		canvas.setAttribute("role", "application")
		canvas.setAttribute(
			"aria-label",
			"Interactive ferrofluid visualiser. Poke or drag with pointers or multiple fingers to ripple and shape the fluid; hold right-click or switch to Magnet Wand to pull Rosensweig spikes."
		)
		this.#canvas = canvas
		stage.append(canvas)

		const bar = document.createElement("div")
		bar.className = "audiobus-ferrofluid-bar"
		const modeSelect = gadgetSelect(
			"Commercial unit",
			COMMERCIAL_MODES.map((entry) => ({ value: entry.id, name: entry.name })),
			this.#settings.mode,
			(value) => this.setCommercialMode(value as CommercialMode)
		)
		const toolSelect = gadgetSelect("Touch tool", POINTER_TOOLS, this.#settings.tool, (value) =>
			this.configure({ tool: value as PointerTool })
		)
		this.#modeSelect = modeSelect
		this.#toolSelect = toolSelect

		const actions = document.createElement("div")
		actions.className = "audiobus-ferrofluid-actions"
		action(actions, "Pulse", () => {
			this.simulation.poke(0, 0, 1.35, 0.28)
			this.simulation.triggerNote(36, 127)
		})
		action(actions, "Settle", () => {
			this.simulation.reset()
		})
		bar.append(modeSelect.host, toolSelect.host, actions)

		const status = document.createElement("small")
		status.className = "audiobus-ferrofluid-status"
		status.setAttribute("role", "status")
		this.#statusEl = status

		panel.append(stage, bar, status)

		this.#bindInteractions(canvas)
		try {
			this.#renderer = createFerrofluidRenderer(canvas, this.#preferCanvas2D)
		} catch {
			this.#renderer = null
		}
		this.#updateStatusText()

		window.addEventListener(EVENT_RESIZE, this.#handleResize)
		if (typeof ResizeObserver !== "undefined") {
			this.#resizeObserver = new ResizeObserver(this.#handleResize)
			this.#resizeObserver.observe(stage)
		}
		this.#handleResize()
		this.stepAndRender(1 / 60)
		this.#startLoop()

		return panel
	}

	/** Opened from the node header's ☰ menu: real physical constants & studio rendering controls. */
	createSettingsGui(): HTMLElement {
		const panel = devicePanel()
		const physicsGroup = document.createElement("fieldset")
		const physicsLegend = document.createElement("legend")
		physicsLegend.textContent = "Ferrohydrodynamics (Cowley-Rosensweig)"
		physicsGroup.append(physicsLegend)

		numberControl(
			physicsGroup,
			"Magnetic drive",
			this.#settings.magneticDrive,
			0.2,
			2.5,
			(value) => this.configure({ magneticDrive: value }),
			0.05
		)
		numberControl(
			physicsGroup,
			"Audio sensitivity",
			this.#settings.audioSensitivity,
			0,
			3,
			(value) => this.configure({ audioSensitivity: value }),
			0.05
		)
		numberControl(
			physicsGroup,
			"Surface tension σ (N/m)",
			this.#settings.surfaceTension,
			0.008,
			0.06,
			(value) => this.configure({ surfaceTension: value }),
			0.001
		)
		numberControl(
			physicsGroup,
			"Susceptibility χ",
			this.#settings.susceptibility,
			0.6,
			4.5,
			(value) => this.configure({ susceptibility: value }),
			0.1
		)
		numberControl(
			physicsGroup,
			"Viscosity η (Pa·s)",
			this.#settings.viscosity,
			0.01,
			0.25,
			(value) => this.configure({ viscosity: value }),
			0.005
		)
		numberControl(
			physicsGroup,
			"Gravity g (m/s²)",
			this.#settings.gravity,
			2,
			20,
			(value) => this.configure({ gravity: value }),
			0.2
		)
		numberControl(
			physicsGroup,
			"Fluid volume",
			this.#settings.poolFill,
			0.25,
			0.85,
			(value) => this.configure({ poolFill: value }),
			0.02
		)
		numberControl(
			physicsGroup,
			"Idle coil motion",
			this.#settings.idleActivity,
			0,
			1,
			(value) => this.configure({ idleActivity: value }),
			0.05
		)

		const visualGroup = document.createElement("fieldset")
		const visualLegend = document.createElement("legend")
		visualLegend.textContent = "Glass Vessel & Lighting"
		visualGroup.append(visualLegend)

		numberControl(
			visualGroup,
			"Camera tilt",
			this.#settings.cameraTilt,
			0.15,
			0.85,
			(value) => this.configure({ cameraTilt: value }),
			0.02
		)
		numberControl(
			visualGroup,
			"Backlight",
			this.#settings.backlight,
			0.2,
			1.6,
			(value) => this.configure({ backlight: value }),
			0.05
		)
		numberControl(
			visualGroup,
			"Oil iridescence",
			this.#settings.iridescence,
			0,
			1,
			(value) => this.configure({ iridescence: value }),
			0.05
		)

		panel.append(physicsGroup, visualGroup)
		return panel
	}

	async destroyGui(): Promise<void> {
		this.#stopLoop()
		this.#interactionEvents?.abort()
		this.#interactionEvents = null
		this.#pointers.clear()
		this.#hoverPointer = null
		window.removeEventListener(EVENT_RESIZE, this.#handleResize)
		this.#resizeObserver?.disconnect()
		this.#resizeObserver = null
		this.#renderer?.destroy()
		this.#renderer = null
		this.#gui?.remove()
		this.#gui = null
		this.#canvas = null
		this.#statusEl = null
		this.#modeSelect = null
		this.#toolSelect = null
	}

	sendCommand(command: IAudioCommand): void {
		if (!this.#connected) {
			return
		}
		if (command.type === NOTE_ON) {
			this.noteOn(command.number, command.velocity ?? 100)
		}
	}

	noteOn(note: number, velocity: number): void {
		if (!this.#connected) {
			return
		}
		this.simulation.triggerNote(note, velocity)
	}

	noteOff(_note: number): void {
		// Ferrofluid note pulses decay physically via viscosity and surface tension.
	}

	allNotesOff(): void {
		// Existing waves relax naturally.
	}

	onClockTick(tick: Readonly<AudioClockTick>): void {
		if (!this.#connected || tick.step % 4 !== 0) {
			return
		}
		// Subtle beat-locked axial flux pulse when a transport clock runs (16th-note step grid).
		const beatStrength = tick.step % 16 === 0 ? 0.55 : 0.25
		this.simulation.poke(0, 0, -beatStrength * 0.2, 0.35)
	}

	async connect(): Promise<void> {
		this.#connected = true
		this.#attachAnalyser()
		if (this.#gui) {
			this.#startLoop()
		}
	}

	async disconnect(): Promise<void> {
		this.#connected = false
		this.#stopLoop()
		this.#detachAnalyser()
	}

	destroy(): void {
		void this.disconnect()
		void this.destroyGui()
	}
}