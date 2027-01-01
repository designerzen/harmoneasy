export const EYEBROW_AUDIO_EFFECTS = Object.freeze([
	["eyebrowPitchBend", "Pitch bend"],
	["eyebrowReverb", "Reverb"],
	["eyebrowLowPass", "Low-pass filter"],
	["eyebrowDelay", "Delay"],
	["eyebrowCompression", "Compression"]
] as const)

export interface EyeInstrumentGestureOptions {
	holdBars?: number
	minHoldMs?: number
	openMs?: number
	maxHoldMs?: number
	fallbackBarMs?: number
	maxTrackingGapMs?: number
}

export const DEFAULT_EYE_INSTRUMENT_GESTURE_OPTIONS: Required<EyeInstrumentGestureOptions> =
	Object.freeze({
		holdBars: 1.25,
		minHoldMs: 1000,
		openMs: 250,
		maxHoldMs: 2000,
		fallbackBarMs: 2000,
		maxTrackingGapMs: 500
	})

export type EyeInstrumentGestureResult = "random" | "previous" | "next" | null

export interface EyeGesturePrediction {
	time?: number
	timestamp?: number
	leftEyeClosed?: boolean
	rightEyeClosed?: boolean
	leftEyeClosedBy?: number
	rightEyeClosedBy?: number
}

const positive = (value: number | undefined, fallback: number): number =>
	typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback

const resolveOptions = (
	options?: EyeInstrumentGestureOptions
): Required<EyeInstrumentGestureOptions> => {
	const d = DEFAULT_EYE_INSTRUMENT_GESTURE_OPTIONS
	const minHoldMs = positive(options?.minHoldMs, d.minHoldMs)
	const maxHoldMs = Math.max(minHoldMs, positive(options?.maxHoldMs, d.maxHoldMs))
	return {
		holdBars: positive(options?.holdBars, d.holdBars),
		minHoldMs,
		openMs: positive(options?.openMs, d.openMs),
		maxHoldMs,
		fallbackBarMs: positive(options?.fallbackBarMs, d.fallbackBarMs),
		maxTrackingGapMs: positive(options?.maxTrackingGapMs, d.maxTrackingGapMs)
	}
}

export const eyeInstrumentHoldMs = (
	barMs?: number,
	options?: EyeInstrumentGestureOptions
): number => {
	const { holdBars, minHoldMs, maxHoldMs, fallbackBarMs } = resolveOptions(options)
	return Math.max(minHoldMs, Math.min(maxHoldMs, positive(barMs, fallbackBarMs) * holdBars))
}

const clearEyeState = (closed: boolean, score: number | undefined): boolean =>
	typeof score === "number" &&
	Number.isFinite(score) &&
	(closed ? score >= 0.8 && score <= 1 : score >= 0 && score <= 0.4)

export class EyeInstrumentGesture {
	readonly options: Required<EyeInstrumentGestureOptions>
	pose: "random" | "previous" | "next" | null = null
	startedAt: number | null = null
	openSince: number | null = null
	armedUntil = -Infinity
	frameTime: number | null = null
	lastSeenAt: number | null = null
	duration = 0

	constructor(options: EyeInstrumentGestureOptions = {}) {
		this.options = resolveOptions(options)
		this.reset()
	}

	reset(): void {
		this.pose = null
		this.startedAt = null
		this.openSince = null
		this.armedUntil = -Infinity
		this.frameTime = null
		this.lastSeenAt = null
	}

	update(
		prediction: EyeGesturePrediction | null | undefined,
		now: number,
		barMs?: number,
		blocked = false
	): EyeInstrumentGestureResult {
		const frameTime = prediction?.time ?? prediction?.timestamp
		if (
			!prediction ||
			!Number.isFinite(now) ||
			blocked ||
			typeof prediction.leftEyeClosed !== "boolean" ||
			typeof prediction.rightEyeClosed !== "boolean" ||
			(frameTime != null &&
				(!Number.isFinite(frameTime) ||
					(this.frameTime != null && frameTime <= this.frameTime)))
		) {
			this.reset()
			return null
		}
		if (
			this.lastSeenAt != null &&
			(now - this.lastSeenAt > this.options.maxTrackingGapMs || now < this.lastSeenAt)
		) {
			this.reset()
		}
		this.lastSeenAt = now
		this.frameTime = frameTime ?? null

		const {
			leftEyeClosed: left,
			rightEyeClosed: right,
			leftEyeClosedBy,
			rightEyeClosedBy
		} = prediction
		const clear =
			(leftEyeClosedBy === undefined && rightEyeClosedBy === undefined) ||
			(clearEyeState(left, leftEyeClosedBy) && clearEyeState(right, rightEyeClosedBy))

		if (clear && !left && !right) {
			this.pose = null
			this.openSince ??= now
			if (now - this.openSince >= this.options.openMs) {
				this.armedUntil = now + this.options.maxTrackingGapMs
			}
			return null
		}
		this.openSince = null
		if (!clear) {
			this.pose = null
			return null
		}

		const pose: "random" | "previous" | "next" =
			left && right ? "random" : left ? "previous" : "next"
		if (pose !== this.pose) {
			this.pose = null
			if (now > this.armedUntil) {
				return null
			}
			this.pose = pose
			this.startedAt = now
			this.duration = eyeInstrumentHoldMs(barMs, this.options)
			return null
		}
		if (this.startedAt === null || now - this.startedAt < this.duration) {
			return null
		}
		this.reset()
		return pose
	}
}
