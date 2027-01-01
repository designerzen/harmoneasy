import { clamp } from "./prediction.js"
import {
	extractEulerFromRotationMatrix3,
	extractRotationMatrix3,
	multiplyTransposeRotation3
} from "./head-pose.js"
import type { MatrixInput } from "./head-pose.js"

const ONE_DEGREE_IN_RADIANS = Math.PI / 180
const NORMALISED_ANGLE_RANGE_RADIANS = 45 * ONE_DEGREE_IN_RADIANS
const INV_NORMALISED_ANGLE_RANGE = 1 / NORMALISED_ANGLE_RANGE_RADIANS
const TWO_PI = Math.PI * 2
const DEFAULT_MAX_GAP_MS = 250
const DEFAULT_POSE_MIN_CUTOFF = 1.4
const DEFAULT_POSE_BETA = 2.5
const DEFAULT_GAZE_MIN_CUTOFF = 1.6
const DEFAULT_GAZE_BETA = 2.0
const DEFAULT_DERIVATIVE_CUTOFF = 1.0

const smoothingAlpha = (cutoffHz: number, dtSeconds: number): number => {
	const c = cutoffHz > 0.001 ? cutoffHz : 0.001
	return 1 / (1 + 1 / (TWO_PI * c * dtSeconds))
}

export interface OneEuroFilterOptions {
	minCutoff?: number
	beta?: number
	dCutoff?: number
	maxGapMs?: number
}

/**
 * Adaptive One-Euro low-pass filter (Casiez et al., CHI 2012).
 */
export class OneEuroFilter {
	minCutoff: number
	beta: number
	dCutoff: number
	maxGapMs: number
	#x: number | null = null
	#dx = 0
	#lastTime: number | null = null

	constructor({
		minCutoff = DEFAULT_POSE_MIN_CUTOFF,
		beta = DEFAULT_POSE_BETA,
		dCutoff = DEFAULT_DERIVATIVE_CUTOFF,
		maxGapMs = DEFAULT_MAX_GAP_MS
	}: OneEuroFilterOptions = {}) {
		this.minCutoff = minCutoff
		this.beta = beta
		this.dCutoff = dCutoff
		this.maxGapMs = maxGapMs
	}

	reset(): this {
		this.#x = null
		this.#dx = 0
		this.#lastTime = null
		return this
	}

	filter(value: number, timeMs: number): number {
		if (!Number.isFinite(value)) {
			return this.#x ?? 0
		}
		if (this.#x === null || !Number.isFinite(timeMs) || this.#lastTime === null) {
			this.#x = value
			this.#dx = 0
			this.#lastTime = Number.isFinite(timeMs) ? timeMs : null
			return value
		}

		const elapsedMs = timeMs - this.#lastTime
		if (elapsedMs <= 0) {
			return this.#x
		}
		if (elapsedMs > this.maxGapMs) {
			this.#x = value
			this.#dx = 0
			this.#lastTime = timeMs
			return value
		}

		const dt = elapsedMs * 0.001
		const rawDx = (value - this.#x) / dt
		this.#dx += smoothingAlpha(this.dCutoff, dt) * (rawDx - this.#dx)
		const cutoff = this.minCutoff + this.beta * Math.abs(this.#dx)
		this.#x += smoothingAlpha(cutoff, dt) * (value - this.#x)
		this.#lastTime = timeMs
		return this.#x
	}
}

const isNineElementMatrix = (value: unknown): value is ArrayLike<number> =>
	Boolean(
		value &&
			typeof value === "object" &&
			"length" in value &&
			(value as ArrayLike<unknown>).length === 9 &&
			typeof (value as ArrayLike<unknown>)[0] === "number"
	)

export interface HeadPoseInput {
	time?: number
	yaw?: number
	pitch?: number
	roll?: number
	headYawRadians?: number
	headPitchRadians?: number
	headRollRadians?: number
	eyesHorizontal?: number
	eyeDirection?: number
	eyesVertical?: number
	eyeVertical?: number
	headPoseMatrix?: MatrixInput
	facialTransformationMatrixes?: MatrixInput
	flipped?: boolean
	rawPose?: HeadPoseInput | null
	isFacingRight?: boolean
	headPoseCalibrated?: boolean
	gazeHorizontal?: number
	gazeVertical?: number
	isLookingRight?: boolean
	lookingRight?: boolean
}

export interface HeadPoseTrackerOptions {
	headPoseMinCutoff?: number
	headPoseBeta?: number
	headPoseDerivativeCutoff?: number
	eyeGazeMinCutoff?: number
	eyeGazeBeta?: number
	motionMaxGapMs?: number
}

export class HeadPoseTracker {
	#yawFilter: OneEuroFilter
	#pitchFilter: OneEuroFilter
	#rollFilter: OneEuroFilter
	#gazeXFilter: OneEuroFilter
	#gazeYFilter: OneEuroFilter
	#neutralMatrix: Float32Array | number[] | null = null
	#neutralEuler: { yaw: number; pitch: number; roll: number } | null = null
	#lastInput: HeadPoseInput | null = null
	#lastOutput: HeadPoseInput | null = null
	#lastFrameTime: number | null = null
	#matrixScratch = new Float32Array(9)
	#relativeMatrixScratch = new Float32Array(9)
	#eulerScratch = {
		headYawRadians: 0,
		headPitchRadians: 0,
		headRollRadians: 0,
		yaw: 0,
		pitch: 0,
		roll: 0
	}
	#rawPoseScratch: HeadPoseInput = {
		headYawRadians: 0,
		headPitchRadians: 0,
		headRollRadians: 0,
		yaw: 0,
		pitch: 0,
		roll: 0,
		eyesHorizontal: Number.NaN,
		eyesVertical: Number.NaN,
		headPoseMatrix: null,
		flipped: true
	}
	#poseScratch: HeadPoseInput = {
		headYawRadians: 0,
		headPitchRadians: 0,
		headRollRadians: 0,
		yaw: 0,
		pitch: 0,
		roll: 0,
		isFacingRight: false,
		headPoseCalibrated: false,
		eyesHorizontal: 0,
		eyeDirection: 0,
		gazeHorizontal: 0.5,
		eyesVertical: 0,
		eyeVertical: 0,
		gazeVertical: 0.5,
		isLookingRight: false,
		lookingRight: false,
		rawPose: null
	}

	constructor(options: HeadPoseTrackerOptions = {}) {
		const poseConfig: OneEuroFilterOptions = {
			minCutoff: options.headPoseMinCutoff ?? DEFAULT_POSE_MIN_CUTOFF,
			beta: options.headPoseBeta ?? DEFAULT_POSE_BETA,
			dCutoff: options.headPoseDerivativeCutoff ?? DEFAULT_DERIVATIVE_CUTOFF,
			maxGapMs: options.motionMaxGapMs ?? DEFAULT_MAX_GAP_MS
		}
		const gazeConfig: OneEuroFilterOptions = {
			minCutoff: options.eyeGazeMinCutoff ?? DEFAULT_GAZE_MIN_CUTOFF,
			beta: options.eyeGazeBeta ?? DEFAULT_GAZE_BETA,
			dCutoff: options.headPoseDerivativeCutoff ?? DEFAULT_DERIVATIVE_CUTOFF,
			maxGapMs: options.motionMaxGapMs ?? DEFAULT_MAX_GAP_MS
		}
		this.#yawFilter = new OneEuroFilter(poseConfig)
		this.#pitchFilter = new OneEuroFilter(poseConfig)
		this.#rollFilter = new OneEuroFilter(poseConfig)
		this.#gazeXFilter = new OneEuroFilter(gazeConfig)
		this.#gazeYFilter = new OneEuroFilter(gazeConfig)
	}

	get isCalibrated(): boolean {
		return Boolean(this.#neutralMatrix || this.#neutralEuler)
	}

	get neutralOffsetDegrees(): { yaw: number; pitch: number; roll: number } {
		if (!this.#neutralEuler) {
			return { yaw: 0, pitch: 0, roll: 0 }
		}
		return {
			yaw: Math.round(this.#neutralEuler.yaw / ONE_DEGREE_IN_RADIANS),
			pitch: Math.round(this.#neutralEuler.pitch / ONE_DEGREE_IN_RADIANS),
			roll: Math.round(this.#neutralEuler.roll / ONE_DEGREE_IN_RADIANS)
		}
	}

	resetFilters(): this {
		this.#yawFilter.reset()
		this.#pitchFilter.reset()
		this.#rollFilter.reset()
		this.#gazeXFilter.reset()
		this.#gazeYFilter.reset()
		this.#lastInput = null
		this.#lastOutput = null
		this.#lastFrameTime = null
		return this
	}

	invalidate(): this {
		return this.resetFilters()
	}

	clearCalibration(): this {
		this.#neutralMatrix = null
		this.#neutralEuler = null
		return this.resetFilters()
	}

	reset(): this {
		return this.clearCalibration()
	}

	calibrate(prediction: HeadPoseInput | null | undefined): boolean {
		if (!prediction) {
			return false
		}
		const raw = prediction.rawPose ?? prediction
		const sourceMatrix = raw.headPoseMatrix ?? raw.facialTransformationMatrixes
		const matrix = isNineElementMatrix(sourceMatrix)
			? new Float32Array(sourceMatrix)
			: extractRotationMatrix3(sourceMatrix)

		const yawNorm = Number(raw.yaw)
		const pitchNorm = Number(raw.pitch)
		const rollNorm = Number(raw.roll)
		const rawYaw = Number.isFinite(Number(raw.headYawRadians))
			? Number(raw.headYawRadians)
			: Number.isFinite(yawNorm)
				? yawNorm * NORMALISED_ANGLE_RANGE_RADIANS
				: 0
		const rawPitch = Number.isFinite(Number(raw.headPitchRadians))
			? Number(raw.headPitchRadians)
			: Number.isFinite(pitchNorm)
				? pitchNorm * NORMALISED_ANGLE_RANGE_RADIANS
				: 0
		const rawRoll = Number.isFinite(Number(raw.headRollRadians))
			? Number(raw.headRollRadians)
			: Number.isFinite(rollNorm)
				? rollNorm * NORMALISED_ANGLE_RANGE_RADIANS
				: 0

		this.#neutralMatrix = matrix
		this.#neutralEuler = { yaw: rawYaw, pitch: rawPitch, roll: rawRoll }
		this.resetFilters()
		return true
	}

	update<T extends HeadPoseInput>(
		prediction: T | null | undefined,
		timeMs: number,
		{ filter = true, inPlace = false }: { filter?: boolean; inPlace?: boolean } = {}
	): T | HeadPoseInput | null | undefined {
		if (!prediction) {
			this.invalidate()
			return prediction
		}

		const frameTime =
			typeof prediction.time === "number" && Number.isFinite(prediction.time)
				? prediction.time
				: null
		if (
			prediction === this.#lastInput &&
			frameTime !== null &&
			frameTime === this.#lastFrameTime &&
			this.#lastOutput
		) {
			return this.#lastOutput
		}

		const raw = prediction.rawPose ?? prediction
		const flipHorizontally = raw.flipped !== false

		const existingMatrix = raw.headPoseMatrix
		const rawMatrix = isNineElementMatrix(existingMatrix)
			? existingMatrix
			: extractRotationMatrix3(
					existingMatrix ?? raw.facialTransformationMatrixes,
					this.#matrixScratch
				)

		const hasYawRad = typeof raw.headYawRadians === "number" && Number.isFinite(raw.headYawRadians)
		const hasPitchRad =
			typeof raw.headPitchRadians === "number" && Number.isFinite(raw.headPitchRadians)
		const hasRollRad =
			typeof raw.headRollRadians === "number" && Number.isFinite(raw.headRollRadians)
		const yawNorm = typeof raw.yaw === "number" && Number.isFinite(raw.yaw) ? raw.yaw : 0
		const pitchNorm = typeof raw.pitch === "number" && Number.isFinite(raw.pitch) ? raw.pitch : 0
		const rollNorm = typeof raw.roll === "number" && Number.isFinite(raw.roll) ? raw.roll : 0

		const rawYawRad = hasYawRad ? raw.headYawRadians! : yawNorm * NORMALISED_ANGLE_RANGE_RADIANS
		const rawPitchRad = hasPitchRad
			? raw.headPitchRadians!
			: pitchNorm * NORMALISED_ANGLE_RANGE_RADIANS
		const rawRollRad = hasRollRad
			? raw.headRollRadians!
			: rollNorm * NORMALISED_ANGLE_RANGE_RADIANS

		const rawGazeX = raw.eyesHorizontal ?? raw.eyeDirection
		const hasGazeX = typeof rawGazeX === "number" && Number.isFinite(rawGazeX)
		const rawGazeY = raw.eyesVertical ?? raw.eyeVertical
		const hasGazeY = typeof rawGazeY === "number" && Number.isFinite(rawGazeY)

		const rawPose = this.#rawPoseScratch
		rawPose.headYawRadians = rawYawRad
		rawPose.headPitchRadians = rawPitchRad
		rawPose.headRollRadians = rawRollRad
		rawPose.yaw = yawNorm
		rawPose.pitch = pitchNorm
		rawPose.roll = rollNorm
		rawPose.eyesHorizontal = hasGazeX ? rawGazeX : Number.NaN
		rawPose.eyesVertical = hasGazeY ? rawGazeY : Number.NaN
		rawPose.headPoseMatrix = rawMatrix
		rawPose.flipped = flipHorizontally

		let headYawRadians = rawYawRad
		let headPitchRadians = rawPitchRad
		let headRollRadians = rawRollRad
		let yaw = yawNorm
		let pitch = pitchNorm
		let roll = rollNorm

		if (this.#neutralMatrix && rawMatrix) {
			const relative = multiplyTransposeRotation3(
				this.#neutralMatrix,
				rawMatrix,
				this.#relativeMatrixScratch
			)
			const cal = extractEulerFromRotationMatrix3(
				relative,
				flipHorizontally,
				this.#eulerScratch
			)
			headYawRadians = cal.headYawRadians
			headPitchRadians = cal.headPitchRadians
			headRollRadians = cal.headRollRadians
			yaw = cal.yaw
			pitch = cal.pitch
			roll = cal.roll
		} else if (this.#neutralEuler) {
			headYawRadians -= this.#neutralEuler.yaw
			headPitchRadians -= this.#neutralEuler.pitch
			headRollRadians -= this.#neutralEuler.roll
			yaw = clamp(headYawRadians * INV_NORMALISED_ANGLE_RANGE, -1, 1)
			pitch = clamp(headPitchRadians * INV_NORMALISED_ANGLE_RANGE, -1, 1)
			roll = clamp(headRollRadians * INV_NORMALISED_ANGLE_RANGE, -1, 1)
		}

		if (filter) {
			headYawRadians = this.#yawFilter.filter(headYawRadians, timeMs)
			headPitchRadians = this.#pitchFilter.filter(headPitchRadians, timeMs)
			headRollRadians = this.#rollFilter.filter(headRollRadians, timeMs)
			yaw = clamp(headYawRadians * INV_NORMALISED_ANGLE_RANGE, -1, 1)
			pitch = clamp(headPitchRadians * INV_NORMALISED_ANGLE_RANGE, -1, 1)
			roll = clamp(headRollRadians * INV_NORMALISED_ANGLE_RANGE, -1, 1)
		}

		const calibrated = this.isCalibrated
		const output: HeadPoseInput = inPlace ? prediction : this.#poseScratch
		output.rawPose = rawPose

		if (inPlace) {
			if (hasYawRad || calibrated || rawMatrix) {
				output.headYawRadians = headYawRadians
			}
			if (hasPitchRad || calibrated || rawMatrix) {
				output.headPitchRadians = headPitchRadians
			}
			if (hasRollRad || calibrated || rawMatrix) {
				output.headRollRadians = headRollRadians
			}
		} else {
			output.headYawRadians = headYawRadians
			output.headPitchRadians = headPitchRadians
			output.headRollRadians = headRollRadians
		}

		output.yaw = yaw
		output.pitch = pitch
		output.roll = roll
		output.isFacingRight = yaw > 0
		output.headPoseCalibrated = calibrated

		if (hasGazeX) {
			const gazeX = clamp(
				filter ? this.#gazeXFilter.filter(rawGazeX, timeMs) : rawGazeX,
				-1,
				1
			)
			output.eyesHorizontal = gazeX
			output.eyeDirection = gazeX
			output.gazeHorizontal = 0.5 * gazeX + 0.5
			output.isLookingRight = gazeX > 0
			output.lookingRight = output.isLookingRight
		} else if (!inPlace) {
			output.eyesHorizontal = 0
			output.eyeDirection = 0
			output.gazeHorizontal = 0.5
			output.isLookingRight = false
			output.lookingRight = false
		}

		if (hasGazeY) {
			const gazeY = clamp(
				filter ? this.#gazeYFilter.filter(rawGazeY, timeMs) : rawGazeY,
				-1,
				1
			)
			output.eyesVertical = gazeY
			output.eyeVertical = gazeY
			output.gazeVertical = 0.5 * gazeY + 0.5
		} else if (!inPlace) {
			output.eyesVertical = 0
			output.eyeVertical = 0
			output.gazeVertical = 0.5
		}

		this.#lastInput = prediction
		this.#lastOutput = output
		this.#lastFrameTime = frameTime
		return output
	}
}
