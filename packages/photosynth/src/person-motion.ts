const AXES = ["x", "y", "scale", "yaw", "pitch", "roll"] as const
type MotionAxisName = (typeof AXES)[number]

const blend = (elapsed: number, windowMs: number): number =>
	windowMs > 0 ? -Math.expm1(-elapsed / windowMs) : 1

export interface MotionAxis {
	value: number
	extension: number
	delta: number
	velocity: number
	speed: number
	acceleration: number
	inertia: number
	direction: number
	reversed: boolean
	travel: number
	peakSpeed: number
	previousValue: number
	previousVelocity: number
	previousDirection: number
	origin: number
}

const createAxis = (): MotionAxis => ({
	value: 0,
	extension: 0,
	delta: 0,
	velocity: 0,
	speed: 0,
	acceleration: 0,
	inertia: 0,
	direction: 0,
	reversed: false,
	travel: 0,
	peakSpeed: 0,
	previousValue: 0,
	previousVelocity: 0,
	previousDirection: 0,
	origin: 0
})

export interface PersonMotionOptions {
	motionMaxGapMs?: number
	motionSmoothingMs?: number
	motionAccelerationSmoothingMs?: number
	motionInertiaMs?: number
	motionDirectionThreshold?: number
}

export interface PersonMotionPrediction {
	time?: number
	flipped?: boolean
	yaw: number
	pitch: number
	roll: number
	box?: { xMin: number; xMax: number; yMin: number; yMax: number } | null
}

/**
 * Live control signals, updated in place with constant memory and no frame history.
 */
export class PersonMotion {
	x: MotionAxis = createAxis()
	y: MotionAxis = createAxis()
	scale: MotionAxis = createAxis()
	yaw: MotionAxis = createAxis()
	pitch: MotionAxis = createAxis()
	roll: MotionAxis = createAxis()
	tracked = false
	sampleCount = 0
	deltaTime = 0
	translationSpeed = 0
	rotationSpeed = 0
	translationExtension = 0
	rotationExtension = 0
	#options: PersonMotionOptions
	#lastTime: number | null = null
	#lastFrame: number | null = null
	#hasVelocity = false
	#neutral: { x: number; y: number; size: number } | null = null
	#centerX = 0
	#centerY = 0
	#size = 0
	#flipped: boolean | undefined

	constructor(options: PersonMotionOptions = {}) {
		this.#options = options
	}

	reset(): this {
		for (const key of AXES) {
			Object.assign(this[key], createAxis())
		}
		this.sampleCount = 0
		this.translationExtension = 0
		this.rotationExtension = 0
		this.#neutral = null
		this.#lastFrame = null
		return this.invalidate()
	}

	invalidate(): this {
		this.tracked = false
		this.deltaTime = 0
		this.#lastTime = null
		this.#hasVelocity = false
		this.translationSpeed = 0
		this.rotationSpeed = 0
		for (const key of AXES) {
			const axis = this[key]
			axis.delta = 0
			axis.velocity = 0
			axis.speed = 0
			axis.acceleration = 0
			axis.inertia = 0
			axis.direction = 0
			axis.previousDirection = 0
			axis.reversed = false
		}
		return this
	}

	calibrate(): boolean {
		if (!this.tracked) {
			return false
		}
		this.#neutral = { x: this.#centerX, y: this.#centerY, size: this.#size }
		for (const key of AXES) {
			const axis = this[key]
			if (key === "x" || key === "y" || key === "scale") {
				axis.value = 0
			}
			axis.origin = axis.value
			axis.extension = 0
		}
		this.translationExtension = 0
		this.rotationExtension = 0
		this.invalidate()
		return true
	}

	update(prediction: PersonMotionPrediction | null | undefined, timeNow: number): this {
		const box = prediction?.box
		if (
			!prediction ||
			!Number.isFinite(timeNow) ||
			!box ||
			!Number.isFinite(box.xMin) ||
			!Number.isFinite(box.xMax) ||
			!Number.isFinite(box.yMin) ||
			!Number.isFinite(box.yMax) ||
			!Number.isFinite(prediction.yaw) ||
			!Number.isFinite(prediction.pitch) ||
			!Number.isFinite(prediction.roll)
		) {
			return this.invalidate()
		}

		const size = (Math.abs(box.xMax - box.xMin) + Math.abs(box.yMax - box.yMin)) * 0.5
		if (size < 0.000001) {
			return this.invalidate()
		}

		const elapsed = this.#lastTime === null ? 0 : timeNow - this.#lastTime
		const frame =
			typeof prediction.time === "number" && Number.isFinite(prediction.time)
				? prediction.time
				: null
		if (frame !== null && frame === this.#lastFrame && this.#lastTime === null) {
			return this
		}
		if (
			this.#lastTime !== null &&
			(elapsed < 1 || (frame !== null && frame === this.#lastFrame))
		) {
			if (elapsed > (this.#options.motionMaxGapMs ?? 250)) {
				this.invalidate()
			}
			return this
		}

		const flipped = prediction.flipped
		if (this.#neutral && flipped !== this.#flipped) {
			this.#neutral = null
			this.invalidate()
		}
		this.#flipped = flipped
		this.#centerX = (box.xMin + box.xMax) * 0.5
		this.#centerY = (box.yMin + box.yMax) * 0.5
		this.#size = size
		const seed =
			this.#lastTime === null || elapsed > (this.#options.motionMaxGapMs ?? 250)
		if (seed) {
			this.invalidate()
		}
		const first = !this.#neutral
		if (first) {
			this.#neutral = { x: this.#centerX, y: this.#centerY, size }
		}
		this.x.value = (this.#centerX - this.#neutral!.x) / this.#neutral!.size
		this.y.value = (this.#centerY - this.#neutral!.y) / this.#neutral!.size
		this.scale.value = Math.log(size / this.#neutral!.size)
		this.yaw.value = prediction.yaw
		this.pitch.value = prediction.pitch
		this.roll.value = prediction.roll

		const seconds = elapsed / 1000
		const smoothing = blend(elapsed, this.#options.motionSmoothingMs ?? 35)
		const accelerationSmoothing = blend(
			elapsed,
			this.#options.motionAccelerationSmoothingMs ?? 70
		)
		const inertiaSmoothing = blend(elapsed, this.#options.motionInertiaMs ?? 220)
		const deadzone = this.#options.motionDirectionThreshold ?? 0.02

		for (const key of AXES as readonly MotionAxisName[]) {
			const axis = this[key]
			if (first) {
				axis.origin = axis.value
			}
			axis.extension = axis.value - axis.origin
			if (!seed) {
				axis.delta = axis.value - axis.previousValue
				const rawVelocity = axis.delta / seconds
				axis.velocity += (rawVelocity - axis.velocity) * smoothing
				const acceleration = this.#hasVelocity
					? (axis.velocity - axis.previousVelocity) / seconds
					: 0
				axis.acceleration += (acceleration - axis.acceleration) * accelerationSmoothing
				axis.inertia += (axis.velocity - axis.inertia) * inertiaSmoothing
				axis.speed = Math.abs(axis.velocity)
				axis.direction = axis.speed > deadzone ? Math.sign(axis.velocity) : 0
				axis.reversed =
					axis.direction !== 0 &&
					axis.previousDirection !== 0 &&
					axis.direction !== axis.previousDirection
				if (axis.direction) {
					axis.previousDirection = axis.direction
				}
				axis.travel += Math.abs(axis.delta)
				axis.peakSpeed = Math.max(axis.peakSpeed, axis.speed)
			}
			axis.previousValue = axis.value
			axis.previousVelocity = axis.velocity
		}

		this.translationSpeed = Math.hypot(this.x.velocity, this.y.velocity)
		this.rotationSpeed = Math.hypot(
			this.yaw.velocity,
			this.pitch.velocity,
			this.roll.velocity
		)
		this.translationExtension = Math.hypot(this.x.extension, this.y.extension)
		this.rotationExtension = Math.hypot(
			this.yaw.extension,
			this.pitch.extension,
			this.roll.extension
		)
		this.deltaTime = seed ? 0 : seconds
		this.#hasVelocity = !seed
		this.#lastTime = timeNow
		this.#lastFrame = frame
		this.sampleCount++
		this.tracked = true
		return this
	}
}
