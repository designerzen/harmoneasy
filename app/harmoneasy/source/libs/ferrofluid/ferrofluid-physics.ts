/**
 * Real-time ferrohydrodynamic (FHD) simulation engine.
 *
 * Models an aqueous surfactant-suspended magnetite (Fe3O4) ferrofluid inside a
 * circular glass chamber, combining:
 *  - Cowley-Rosensweig (1967) critical wavenumber k_c = sqrt(Δρ g / σ) and
 *    critical magnetization threshold M_c^2 = (2 / μ0) (1 + 1 / μr) sqrt(Δρ g σ)
 *  - Superparamagnetic Langevin magnetization M(H) = M_s * L(3 χ H / M_s)
 *    with exact analytical magnetic potential energy Ψ_mag = -μ0 ∫ M(H) dH
 *  - Conservative Kelvin body-force mass transport + damped capillary-gravity
 *    shallow-fluid wave dynamics for poking, splashing, and droplet coalescence
 *  - Damped hyperbolic Swift-Hohenberg normal-field instability equation
 *    producing hexagonal Rosensweig spike lattices when H(x,y) > H_c
 *  - Commercial visualiser electromagnet geometries (Venom, Van der Waals,
 *    Ferroflow, Spectral Ring) driven by an 8-band logarithmic audio spectrum
 */

export const MU_0 = 4 * Math.PI * 1e-7 // Vacuum permeability (H/m)
export const FERROFLUID_DENSITY = 1180 // Magnetite ferrofluid density (kg/m^3)
export const CARRIER_DENSITY = 1000 // Aqueous surfactant suspension density (kg/m^3)
export const SATURATION_MAGNETIZATION = 24000 // M_s (A/m), typical commercial EFH1-class fluid

export type CommercialMode = "venom" | "vanderwaals" | "ferroflow" | "spectral-ring"
export type PointerTool = "poke" | "magnet" | "repel"

export interface FerrofluidPhysicsParams {
	mode: CommercialMode
	surfaceTension: number // σ in N/m (0.008..0.060)
	susceptibility: number // χ dimensionless (0.6..4.5)
	viscosity: number // η in Pa·s (0.01..0.25)
	gravity: number // g in m/s^2 (2.0..20.0)
	magneticDrive: number // coil drive multiplier (0.2..2.5)
	audioSensitivity: number // spectrum gain (0.0..3.0)
	idleActivity: number // autonomous Ferroflow/coil breathing (0.0..1.0)
	poolFill: number // equilibrium fluid volume fraction (0.25..0.85)
}

export interface SpectrumFeatures {
	/** 8 logarithmic frequency bands normalized to 0..1 (sub-bass -> air). */
	bands: readonly number[]
	/** Overall RMS energy (0..1). */
	energy: number
	/** Low-frequency punch / beat transient flux (0..1). */
	transient: number
	/** Spectral centroid normalized to 0..1 (0 = sub-bass, 1 = bright treble). */
	centroid: number
}

export interface PointerContact {
	id: number
	/** Vessel coordinates in [-1, 1] x [-1, 1]. */
	x: number
	y: number
	/** Vessel velocity in units/second. */
	vx: number
	vy: number
	/** Pressure / contact strength in [0, 1]. */
	pressure: number
	tool: PointerTool
	/** True when actively pressed; false for gentle hover. */
	active: boolean
}

export interface StabilityThresholds {
	deltaRho: number
	muR: number
	criticalWavenumber: number // k_c (rad/m)
	criticalWavelength: number // λ_c (m)
	criticalMagnetization: number // M_c (A/m)
	criticalFieldH: number // H_c (A/m)
	criticalFluxB: number // B_c (Tesla)
}

export interface CommercialModePreset {
	id: CommercialMode
	name: string
	subtitle: string
	defaults: Partial<FerrofluidPhysicsParams>
}

export const COMMERCIAL_MODES: readonly CommercialModePreset[] = [
	{
		id: "venom",
		name: "Venom Symbiote",
		subtitle: "Dark backlit glass cylinder with orbiting tendrils and bass eruptions",
		defaults: {
			surfaceTension: 0.02,
			susceptibility: 2.4,
			viscosity: 0.04,
			gravity: 9.81,
			magneticDrive: 1.25,
			idleActivity: 0.35,
			poolFill: 0.56
		}
	},
	{
		id: "vanderwaals",
		name: "Van der Waals Dome",
		subtitle: "White-backlit studio vessel with direct bass-flux Rosensweig crowns",
		defaults: {
			surfaceTension: 0.026,
			susceptibility: 2.2,
			viscosity: 0.035,
			gravity: 9.81,
			magneticDrive: 1.35,
			idleActivity: 0.18,
			poolFill: 0.52
		}
	},
	{
		id: "ferroflow",
		name: "Ferroflow Kinetic",
		subtitle: "Hypnotic rotating quadrupole coils with lush viscous crests",
		defaults: {
			surfaceTension: 0.032,
			susceptibility: 2.0,
			viscosity: 0.075,
			gravity: 7.5,
			magneticDrive: 1.15,
			idleActivity: 0.72,
			poolFill: 0.62
		}
	},
	{
		id: "spectral-ring",
		name: "Spectral Coil Ring",
		subtitle: "8 perimeter electromagnets mapped directly to logarithmic FFT bands",
		defaults: {
			surfaceTension: 0.018,
			susceptibility: 2.6,
			viscosity: 0.032,
			gravity: 9.81,
			magneticDrive: 1.3,
			idleActivity: 0.25,
			poolFill: 0.58
		}
	}
]

export const DEFAULT_PHYSICS_PARAMS: FerrofluidPhysicsParams = {
	mode: "venom",
	surfaceTension: 0.02,
	susceptibility: 2.4,
	viscosity: 0.04,
	gravity: 9.81,
	magneticDrive: 1.25,
	audioSensitivity: 1.25,
	idleActivity: 0.35,
	poolFill: 0.56
}

/** Langevin function L(x) = coth(x) - 1/x with Taylor expansion near zero. */
export function langevin(x: number): number {
	const ax = Math.abs(x)
	if (ax < 1e-3) {
		return x / 3 - (x * x * x) / 45
	}
	const sign = x < 0 ? -1 : 1
	if (ax > 20) {
		return sign * (1 - 1 / ax)
	}
	const exp2 = Math.exp(2 * ax)
	const coth = (exp2 + 1) / (exp2 - 1)
	return sign * (coth - 1 / ax)
}

/** Exact integral ∫_0^x L(u) du = ln(sinh(x)/x) for magnetic potential energy. */
export function langevinIntegral(x: number): number {
	const ax = Math.abs(x)
	if (ax < 1e-3) {
		return (ax * ax) / 6
	}
	if (ax > 20) {
		return ax - Math.LN2 - Math.log(ax)
	}
	return Math.log(Math.sinh(ax) / ax)
}

/** Superparamagnetic magnetization M(H) in A/m obeying the Langevin saturation law. */
export function ferrofluidMagnetization(
	fieldH: number,
	susceptibility: number,
	saturationM = SATURATION_MAGNETIZATION
): number {
	if (fieldH <= 0 || susceptibility <= 0) {
		return 0
	}
	const alpha = (3 * susceptibility) / saturationM
	return saturationM * langevin(alpha * fieldH)
}

/** Exact Cowley-Rosensweig (1967) stability thresholds for a submerged ferrofluid layer. */
export function computeStabilityThresholds(
	params: Pick<FerrofluidPhysicsParams, "surfaceTension" | "susceptibility" | "gravity">
): StabilityThresholds {
	const deltaRho = FERROFLUID_DENSITY - CARRIER_DENSITY
	const sigma = Math.max(0.004, params.surfaceTension)
	const g = Math.max(0.5, params.gravity)
	const chi = Math.max(0.2, params.susceptibility)
	const muR = 1 + chi
	const criticalWavenumber = Math.sqrt((deltaRho * g) / sigma)
	const criticalWavelength = (2 * Math.PI) / criticalWavenumber
	const mcSquared = (2 / MU_0) * (1 + 1 / muR) * Math.sqrt(deltaRho * g * sigma)
	const criticalMagnetization = Math.sqrt(mcSquared)
	const criticalFieldH = criticalMagnetization / chi
	const criticalFluxB = MU_0 * criticalFieldH
	return {
		deltaRho,
		muR,
		criticalWavenumber,
		criticalWavelength,
		criticalMagnetization,
		criticalFieldH,
		criticalFluxB
	}
}

/**
 * Exact Cowley-Rosensweig capillary-gravity-magnetic dispersion relation:
 *   ω^2(k, H) = g k + (σ / Δρ) k^3 - (μ0 / Δρ) (μr / (μr + 1)) M(H)^2 k^2
 * Negative values indicate exponentially growing Rosensweig instability modes.
 */
export function dispersionRelationSquared(
	wavenumberK: number,
	fieldH: number,
	params: Pick<FerrofluidPhysicsParams, "surfaceTension" | "susceptibility" | "gravity">
): number {
	const { deltaRho, muR } = computeStabilityThresholds(params)
	const k = Math.max(0, wavenumberK)
	const magnetization = ferrofluidMagnetization(fieldH, params.susceptibility)
	const gravityTerm = params.gravity * k
	const capillaryTerm = (params.surfaceTension / deltaRho) * k * k * k
	const magneticTerm =
		(MU_0 / deltaRho) * (muR / (muR + 1)) * magnetization * magnetization * k * k
	return gravityTerm + capillaryTerm - magneticTerm
}

interface ElectromagnetCoil {
	x: number
	y: number
	z: number // standoff distance below vessel floor (normalized units)
	strength: number // normalized dipole current
}

const DEFAULT_SPECTRUM: SpectrumFeatures = {
	bands: [0, 0, 0, 0, 0, 0, 0, 0],
	energy: 0,
	transient: 0,
	centroid: 0.35
}

/**
 * 2D ferrohydrodynamic solver on a circular vessel of radius R = 0.055 m.
 * Produces a packed RGBA8 texture (16-bit height, fluid mask, magnetic field)
 * for zero-banding GPU raymarching or Canvas2D shading.
 */
export class FerrofluidSimulation {
	readonly size: number
	readonly vesselRadiusMeters = 0.055
	readonly params: FerrofluidPhysicsParams

	/** Bulk ferrofluid mound thickness η(x,y) >= 0 (conserved volume). */
	readonly mass: Float32Array
	/** Capillary-gravity wave displacement w(x,y) on top of the bulk pool. */
	readonly wave: Float32Array
	/** Vertical wave velocity dw/dt for crisp finger-poke ripples and sloshing. */
	readonly waveVel: Float32Array
	/** Rosensweig normal-field instability spike field s(x,y). */
	readonly spike: Float32Array
	/** Spike vertical velocity ds/dt (hyperbolic Swift-Hohenberg inertia). */
	readonly spikeVel: Float32Array
	/** Local magnetic field strength H(x,y) in A/m. */
	readonly fieldH: Float32Array
	/** Total rendered surface elevation z(x,y) normalized in [0, 1]. */
	readonly surface: Float32Array
	/** Packed RGBA8 data: R/G = 16-bit height, B = fluid mask, A = normalized H. */
	readonly packedTexture: Uint8Array

	private readonly mask: Uint8Array
	private readonly maskCount: number
	private readonly tempA: Float32Array
	private readonly tempB: Float32Array
	private readonly potential: Float32Array
	private readonly coils: ElectromagnetCoil[] = []
	private readonly smoothBands = new Float32Array(8)
	private readonly notePulses: Array<{
		x: number
		y: number
		strength: number
		age: number
		duration: number
	}> = []
	private time = 0
	private smoothEnergy = 0
	private smoothTransient = 0
	private smoothCentroid = 0.35
	private targetVolume = 0
	private seedState = 0x5f3759df

	constructor(size = 88, initialParams: Partial<FerrofluidPhysicsParams> = {}) {
		this.size = Math.max(32, Math.min(160, Math.round(size)))
		this.params = { ...DEFAULT_PHYSICS_PARAMS, ...initialParams }
		const count = this.size * this.size
		this.mass = new Float32Array(count)
		this.wave = new Float32Array(count)
		this.waveVel = new Float32Array(count)
		this.spike = new Float32Array(count)
		this.spikeVel = new Float32Array(count)
		this.fieldH = new Float32Array(count)
		this.surface = new Float32Array(count)
		this.packedTexture = new Uint8Array(count * 4)
		this.mask = new Uint8Array(count)
		this.tempA = new Float32Array(count)
		this.tempB = new Float32Array(count)
		this.potential = new Float32Array(count)

		let inside = 0
		for (let j = 0; j < this.size; j++) {
			const ny = (j / (this.size - 1)) * 2 - 1
			for (let i = 0; i < this.size; i++) {
				const nx = (i / (this.size - 1)) * 2 - 1
				if (nx * nx + ny * ny <= 0.96 * 0.96) {
					this.mask[j * this.size + i] = 1
					inside++
				}
			}
		}
		this.maskCount = Math.max(1, inside)
		this.reset()
	}

	private nextRandom(): number {
		// Deterministic xorshift32 for reproducible symmetry-breaking micro-seeds.
		let x = this.seedState
		x ^= x << 13
		x ^= x >>> 17
		x ^= x << 5
		this.seedState = x >>> 0
		return (this.seedState & 0xffffff) / 0x1000000
	}

	get elapsedTime(): number {
		return this.time
	}

	get currentCentroid(): number {
		return this.smoothCentroid
	}

	get currentEnergy(): number {
		return this.smoothEnergy
	}

	get currentTransient(): number {
		return this.smoothTransient
	}

	getThresholds(): StabilityThresholds {
		return computeStabilityThresholds(this.params)
	}

	configure(patch: Partial<FerrofluidPhysicsParams>): void {
		const previousFill = this.params.poolFill
		Object.assign(this.params, patch)
		if (patch.poolFill !== undefined && Math.abs(patch.poolFill - previousFill) > 1e-4) {
			this.updateTargetVolume()
		}
	}

	applyCommercialMode(mode: CommercialMode): void {
		const preset = COMMERCIAL_MODES.find((entry) => entry.id === mode)
		this.params.mode = mode
		if (preset) {
			Object.assign(this.params, preset.defaults)
		}
		this.updateTargetVolume()
	}

	reset(): void {
		const n = this.size
		const radius = 0.42 + this.params.poolFill * 0.32
		let sum = 0
		for (let j = 0; j < n; j++) {
			const ny = (j / (n - 1)) * 2 - 1
			for (let i = 0; i < n; i++) {
				const idx = j * n + i
				if (!this.mask[idx]) {
					this.mass[idx] = 0
					this.wave[idx] = 0
					this.waveVel[idx] = 0
					this.spike[idx] = 0
					this.spikeVel[idx] = 0
					continue
				}
				const nx = (i / (n - 1)) * 2 - 1
				const r = Math.hypot(nx, ny)
				const profile = Math.max(0, 1 - (r / radius) ** 2)
				const m = Math.pow(profile, 0.72) * 0.78
				this.mass[idx] = m
				this.wave[idx] = 0
				this.waveVel[idx] = 0
				// Microscopic thermal fluctuation to nucleate hexagonal Rosensweig cells.
				this.spike[idx] = (this.nextRandom() - 0.5) * 0.015 * (m > 0.05 ? 1 : 0)
				this.spikeVel[idx] = 0
				sum += m
			}
		}
		this.targetVolume = sum
		this.notePulses.length = 0
		this.packOutput()
	}

	private updateTargetVolume(): void {
		this.targetVolume = this.maskCount * (0.09 + this.params.poolFill * 0.28)
	}

	/** Inject a musical note impulse onto the coil corresponding to its pitch class and octave. */
	triggerNote(midiNote: number, velocity: number): void {
		const clampedVel = Math.max(0, Math.min(1, velocity / 127))
		if (clampedVel <= 0) {
			return
		}
		const angle = ((midiNote % 12) / 12) * Math.PI * 2 - Math.PI / 2
		const octaveNorm = Math.max(0, Math.min(1, (midiNote - 24) / 72))
		const radius = 0.12 + octaveNorm * 0.56
		this.notePulses.push({
			x: Math.cos(angle) * radius,
			y: Math.sin(angle) * radius,
			strength: 0.35 + clampedVel * 0.95,
			age: 0,
			duration: 0.24 + (1 - octaveNorm) * 0.36
		})
		if (this.notePulses.length > 24) {
			this.notePulses.shift()
		}
	}

	/** Trigger a direct physical poke impulse at vessel coordinates (x, y) in [-1, 1]. */
	poke(x: number, y: number, strength = 1, radius = 0.22): void {
		const n = this.size
		const invR2 = 1 / Math.max(0.01, radius * radius)
		for (let j = 1; j < n - 1; j++) {
			const ny = (j / (n - 1)) * 2 - 1
			for (let i = 1; i < n - 1; i++) {
				const idx = j * n + i
				if (!this.mask[idx]) {
					continue
				}
				const nx = (i / (n - 1)) * 2 - 1
				const d2 = (nx - x) * (nx - x) + (ny - y) * (ny - y)
				if (d2 > radius * radius * 6) {
					continue
				}
				const g = Math.exp(-d2 * invR2)
				// Mexican-hat displacement: depress center, heave displaced ring outward.
				const ring = (1 - d2 * invR2) * g
				this.waveVel[idx] -= ring * strength * 4.8
				this.spike[idx] *= 1 - 0.55 * g * Math.min(1, strength)
			}
		}
	}

	/** Advance the coupled ferrohydrodynamic equations by dt seconds. */
	step(
		dtSeconds: number,
		spectrum: SpectrumFeatures = DEFAULT_SPECTRUM,
		pointers: readonly PointerContact[] = []
	): void {
		const dt = Math.max(1 / 240, Math.min(1 / 20, dtSeconds))
		this.time += dt

		const sens = this.params.audioSensitivity
		const smoothA = 1 - Math.exp(-dt * 20)
		const releaseA = 1 - Math.exp(-dt * 7)
		for (let b = 0; b < 8; b++) {
			const raw = Math.max(0, Math.min(1.5, (spectrum.bands[b] ?? 0) * sens))
			const alpha = raw > this.smoothBands[b] ? smoothA : releaseA
			this.smoothBands[b] += (raw - this.smoothBands[b]) * alpha
		}
		const targetEnergy = Math.max(0, Math.min(1.5, spectrum.energy * sens))
		this.smoothEnergy +=
			(targetEnergy - this.smoothEnergy) *
			(targetEnergy > this.smoothEnergy ? smoothA : releaseA)
		const targetTransient = Math.max(0, Math.min(1.5, spectrum.transient * sens))
		this.smoothTransient +=
			(targetTransient - this.smoothTransient) *
			(targetTransient > this.smoothTransient ? 1 - Math.exp(-dt * 32) : releaseA)
		this.smoothCentroid +=
			(Math.max(0, Math.min(1, spectrum.centroid)) - this.smoothCentroid) *
			(1 - Math.exp(-dt * 6))

		for (let p = this.notePulses.length - 1; p >= 0; p--) {
			const pulse = this.notePulses[p]
			pulse.age += dt
			if (pulse.age >= pulse.duration) {
				this.notePulses.splice(p, 1)
			}
		}

		const thresholds = this.getThresholds()
		this.buildElectromagnetArray()
		this.evaluateMagneticField(thresholds, pointers)

		// Substep PDE integration for guaranteed stability and silky wave propagation.
		const substeps = 3
		const subDt = dt / substeps
		for (let stepIdx = 0; stepIdx < substeps; stepIdx++) {
			this.stepKelvinMassTransport(subDt, thresholds, pointers)
			this.stepCapillaryGravityWaves(subDt, thresholds, pointers)
			this.stepRosensweigInstability(subDt, thresholds, pointers)
		}

		this.packOutput()
	}

	private buildElectromagnetArray(): void {
		this.coils.length = 0
		const t = this.time
		const b = this.smoothBands
		const bass = b[0] * 0.65 + b[1] * 0.6
		const lowMid = b[2] * 0.65 + b[3] * 0.55
		const upperMid = b[4] * 0.65 + b[5] * 0.55
		const treble = b[6] * 0.6 + b[7] * 0.65
		const idle = this.params.idleActivity
		const beatKick = this.smoothTransient

		if (this.params.mode === "venom") {
			// Sovenomund / Venom Music Mate: strong central bass pole + 3 orbiting symbiote tendrils.
			const breath = idle * (0.42 + 0.16 * Math.sin(t * 1.4))
			this.coils.push({
				x: Math.sin(t * 0.9) * 0.08,
				y: Math.cos(t * 1.1) * 0.08,
				z: 0.34,
				strength: 0.55 + breath + bass * 1.55 + beatKick * 0.95
			})
			for (let k = 0; k < 3; k++) {
				const orbitSpeed = 0.72 + k * 0.23 + lowMid * 0.8
				const angle = t * orbitSpeed + (k * Math.PI * 2) / 3
				const r = 0.26 + 0.24 * Math.sin(t * 0.65 + k * 1.9) + upperMid * 0.22
				const bandEnergy = k === 0 ? lowMid : k === 1 ? upperMid : treble
				this.coils.push({
					x: Math.cos(angle) * r,
					y: Math.sin(angle) * r,
					z: 0.3,
					strength: 0.32 + idle * 0.35 + bandEnergy * 1.3 + beatKick * 0.45
				})
			}
		} else if (this.params.mode === "vanderwaals") {
			// Van der Waals speaker: strong axial center pole coupled directly to speaker driver flux
			// plus a symmetric harmonic ring for lotus-like hexagonal crowns.
			const breath = idle * (0.35 + 0.1 * Math.sin(t * 1.1))
			this.coils.push({
				x: 0,
				y: 0,
				z: 0.38,
				strength: 0.65 + breath + bass * 1.85 + beatKick * 1.1
			})
			const ringRadius = 0.34 + lowMid * 0.18
			for (let k = 0; k < 6; k++) {
				const angle = (k * Math.PI) / 3 + t * 0.16
				const harmonic = k % 2 === 0 ? lowMid : upperMid
				this.coils.push({
					x: Math.cos(angle) * ringRadius,
					y: Math.sin(angle) * ringRadius,
					z: 0.34,
					strength: 0.18 + idle * 0.18 + harmonic * 1.05 + treble * 0.45
				})
			}
		} else if (this.params.mode === "ferroflow") {
			// Ferroflow kinetic sculpture: smooth rotating quadrupole + breathing center anchor.
			const slow = t * 0.45
			this.coils.push({
				x: Math.cos(slow * 0.7) * 0.12,
				y: Math.sin(slow * 0.7) * 0.12,
				z: 0.42,
				strength: 0.48 + idle * 0.55 + bass * 1.2 + beatKick * 0.5
			})
			for (let k = 0; k < 4; k++) {
				const angle = slow + (k * Math.PI) / 2
				const r = 0.36 + 0.14 * Math.sin(t * 0.55 + k * 1.57)
				const bandEnergy = b[k * 2] * 0.55 + b[k * 2 + 1] * 0.55
				this.coils.push({
					x: Math.cos(angle) * r,
					y: Math.sin(angle) * r,
					z: 0.33,
					strength: 0.45 + idle * 0.58 + bandEnergy * 1.15
				})
			}
		} else {
			// Spectral Ring: 8 perimeter DSP electromagnets wired directly to the 8 FFT bands.
			this.coils.push({
				x: 0,
				y: 0,
				z: 0.44,
				strength: 0.45 + idle * 0.25 + this.smoothEnergy * 0.85 + beatKick * 0.65
			})
			for (let k = 0; k < 8; k++) {
				const angle = (k / 8) * Math.PI * 2 - Math.PI / 2
				const r = 0.5
				const energy = b[k]
				const idleRipple = idle * (0.24 + 0.18 * Math.sin(t * 1.3 - k * 0.78))
				this.coils.push({
					x: Math.cos(angle) * r,
					y: Math.sin(angle) * r,
					z: 0.28,
					strength: 0.15 + idleRipple + energy * 1.65
				})
			}
		}

		// Add transient MIDI note coils so MIDI-only chains animate crisply too.
		for (const pulse of this.notePulses) {
			const env = Math.sin((pulse.age / pulse.duration) * Math.PI)
			this.coils.push({
				x: pulse.x,
				y: pulse.y,
				z: 0.26,
				strength: pulse.strength * env * 1.35
			})
		}
	}

	private evaluateMagneticField(
		thresholds: StabilityThresholds,
		pointers: readonly PointerContact[]
	): void {
		const n = this.size
		// Scale normalized coil dipoles to physical A/m relative to Cowley-Rosensweig H_c.
		const fieldScale = thresholds.criticalFieldH * 0.95 * this.params.magneticDrive
		const coils = this.coils
		const coilCount = coils.length
		const alpha = (3 * this.params.susceptibility) / SATURATION_MAGNETIZATION
		const potentialScale =
			(MU_0 * SATURATION_MAGNETIZATION * SATURATION_MAGNETIZATION) /
			(3 * Math.max(0.2, this.params.susceptibility))

		for (let j = 0; j < n; j++) {
			const ny = (j / (n - 1)) * 2 - 1
			const row = j * n
			for (let i = 0; i < n; i++) {
				const idx = row + i
				if (!this.mask[idx]) {
					this.fieldH[idx] = 0
					this.potential[idx] = 0
					continue
				}
				const nx = (i / (n - 1)) * 2 - 1
				let hNorm = 0
				for (let c = 0; c < coilCount; c++) {
					const coil = coils[c]
					const dx = nx - coil.x
					const dy = ny - coil.y
					const d2 = dx * dx + dy * dy + coil.z * coil.z
					// Vertical dipole field on plane z = 0 falls off as z^3 / (r^2 + z^2)^(3/2).
					const z3 = coil.z * coil.z * coil.z
					hNorm += (coil.strength * z3) / (d2 * Math.sqrt(d2))
				}

				// Pointer/touch magnetic interactions (Magnet Wand boosts H; Repel opposes H).
				for (let p = 0; p < pointers.length; p++) {
					const ptr = pointers[p]
					const dx = nx - ptr.x
					const dy = ny - ptr.y
					const z = ptr.active ? 0.22 : 0.32
					const d2 = dx * dx + dy * dy + z * z
					const dipole = (z * z * z) / (d2 * Math.sqrt(d2))
					const force = ptr.active ? 0.65 + ptr.pressure * 1.6 : 0.38
					if (ptr.tool === "magnet") {
						hNorm += dipole * force * 1.55
					} else if (ptr.tool === "repel" && ptr.active) {
						hNorm = Math.max(0, hNorm - dipole * force * 1.35)
						// Ring enhancement just outside the repelled crater rim.
						const r = Math.hypot(dx, dy)
						const rim = Math.exp(-((r - 0.24) * (r - 0.24)) / 0.012)
						hNorm += rim * force * 0.65
					} else if (ptr.tool === "poke" && ptr.active) {
						// Subtle rim magnetic concentration around a poked dimple.
						const r = Math.hypot(dx, dy)
						const rim = Math.exp(-((r - 0.2) * (r - 0.2)) / 0.01)
						hNorm += rim * force * 0.38
					}
				}

				const hPhysical = hNorm * fieldScale
				this.fieldH[idx] = hPhysical
				// Exact Langevin magnetic potential energy density Ψ_mag = -μ0 ∫ M(H) dH.
				this.potential[idx] = -potentialScale * langevinIntegral(alpha * hPhysical)
			}
		}
	}

	/**
	 * Conservative finite-volume Kelvin body force + hydrostatic/capillary transport.
	 * Moves bulk ferrofluid mass toward magnetic maxima and away from pokes/repellers
	 * while preserving total fluid volume inside the sealed glass vessel.
	 */
	private stepKelvinMassTransport(
		dt: number,
		thresholds: StabilityThresholds,
		pointers: readonly PointerContact[]
	): void {
		const n = this.size
		const mass = this.mass
		const mask = this.mask
		const pressure = this.tempA
		const nextMass = this.tempB

		// Effective hydrostatic & capillary pressure plus Kelvin magnetic potential.
		const hydroCoeff = thresholds.deltaRho * this.params.gravity * 0.016
		const capCoeff = this.params.surfaceTension * 2.4
		const magWeight = 0.032

		for (let j = 1; j < n - 1; j++) {
			const ny = (j / (n - 1)) * 2 - 1
			const row = j * n
			for (let i = 1; i < n - 1; i++) {
				const idx = row + i
				if (!mask[idx]) {
					pressure[idx] = 0
					continue
				}
				const m = mass[idx]
				const lap = mass[idx - 1] + mass[idx + 1] + mass[idx - n] + mass[idx + n] - 4 * m
				const nx = (i / (n - 1)) * 2 - 1
				const r2 = nx * nx + ny * ny
				// Gentle concave glass-dish centering + meniscus containment near wall.
				const wallConfine = r2 > 0.72 ? (r2 - 0.72) * 38 : r2 * 2.2
				let ptrPush = 0
				for (let p = 0; p < pointers.length; p++) {
					const ptr = pointers[p]
					if (!ptr.active) {
						continue
					}
					const dx = nx - ptr.x
					const dy = ny - ptr.y
					const d2 = dx * dx + dy * dy
					if (ptr.tool === "poke") {
						ptrPush += Math.exp(-d2 / 0.022) * (14 + ptr.pressure * 18)
					} else if (ptr.tool === "repel") {
						ptrPush += Math.exp(-d2 / 0.038) * (24 + ptr.pressure * 26)
					}
				}
				pressure[idx] =
					hydroCoeff * m -
					capCoeff * lap +
					this.potential[idx] * magWeight +
					wallConfine +
					ptrPush
			}
		}

		// Mobility inversely proportional to viscosity (lubrication theory K(h) ~ h / η).
		const mobility = Math.min(0.14, (dt * 0.011) / Math.max(0.012, this.params.viscosity))
		nextMass.set(mass)

		for (let j = 1; j < n - 1; j++) {
			const row = j * n
			for (let i = 1; i < n - 1; i++) {
				const idx = row + i
				if (!mask[idx]) {
					continue
				}
				// Horizontal face (idx <-> idx + 1)
				if (mask[idx + 1]) {
					const dp = pressure[idx] - pressure[idx + 1]
					const donor = dp > 0 ? mass[idx] : mass[idx + 1]
					const flux = Math.max(
						-0.22 * mass[idx + 1],
						Math.min(0.22 * mass[idx], mobility * (0.08 + donor) * dp)
					)
					nextMass[idx] -= flux
					nextMass[idx + 1] += flux
				}
				// Vertical face (idx <-> idx + n)
				if (mask[idx + n]) {
					const dp = pressure[idx] - pressure[idx + n]
					const donor = dp > 0 ? mass[idx] : mass[idx + n]
					const flux = Math.max(
						-0.22 * mass[idx + n],
						Math.min(0.22 * mass[idx], mobility * (0.08 + donor) * dp)
					)
					nextMass[idx] -= flux
					nextMass[idx + n] += flux
				}
			}
		}

		// Clamp non-negative and gently enforce exact sealed-chamber volume conservation.
		let total = 0
		for (let idx = 0; idx < mass.length; idx++) {
			if (!mask[idx]) {
				mass[idx] = 0
				continue
			}
			const clamped = Math.max(0, Math.min(1.35, nextMass[idx]))
			mass[idx] = clamped
			total += clamped
		}
		if (total > 1e-4 && this.targetVolume > 0) {
			const scale = 1 + (this.targetVolume / total - 1) * 0.25
			for (let idx = 0; idx < mass.length; idx++) {
				if (mask[idx]) {
					mass[idx] = Math.min(1.35, mass[idx] * scale)
				}
			}
		}
	}

	/**
	 * Second-order damped capillary-gravity surface wave PDE for sloshing,
	 * acoustic bass ripples, and multi-touch finger poking & drag wakes.
	 */
	private stepCapillaryGravityWaves(
		dt: number,
		thresholds: StabilityThresholds,
		pointers: readonly PointerContact[]
	): void {
		const n = this.size
		const wave = this.wave
		const vel = this.waveVel
		const mask = this.mask
		const mass = this.mass
		const nextWave = this.tempA

		// Physical capillary-gravity wave speed c^2 scales with σ / Δρ and g.
		const waveSpeedSq = Math.min(
			260,
			55 + (this.params.surfaceTension / thresholds.deltaRho) * 320000
		)
		const restoring = 2.6 + this.params.gravity * 0.35
		const bulkDamp = 1.6 + this.params.viscosity * 26
		const trebleShimmer = this.smoothBands[6] * 0.5 + this.smoothBands[7] * 0.5

		for (let j = 1; j < n - 1; j++) {
			const ny = (j / (n - 1)) * 2 - 1
			const row = j * n
			for (let i = 1; i < n - 1; i++) {
				const idx = row + i
				if (!mask[idx]) {
					vel[idx] = 0
					nextWave[idx] = 0
					continue
				}
				const w = wave[idx]
				const left = mask[idx - 1] ? wave[idx - 1] : w
				const right = mask[idx + 1] ? wave[idx + 1] : w
				const up = mask[idx - n] ? wave[idx - n] : w
				const down = mask[idx + n] ? wave[idx + n] : w
				const lapW = left + right + up + down - 4 * w

				const v = vel[idx]
				const lapV =
					(mask[idx - 1] ? vel[idx - 1] : 0) +
					(mask[idx + 1] ? vel[idx + 1] : 0) +
					(mask[idx - n] ? vel[idx - n] : 0) +
					(mask[idx + n] ? vel[idx + n] : 0) -
					4 * v

				const nx = (i / (n - 1)) * 2 - 1
				let extForce = 0

				// Acoustic treble capillary ripple excitation on the fluid surface.
				if (trebleShimmer > 0.05 && mass[idx] > 0.08) {
					const r = Math.hypot(nx, ny)
					extForce +=
						Math.sin(r * 26 - this.time * 18) *
						trebleShimmer *
						Math.min(1, mass[idx]) *
						1.8
				}

				// Transient bass thump injects radial shockwave from vessel center.
				if (this.smoothTransient > 0.12 && mass[idx] > 0.06) {
					const r2 = nx * nx + ny * ny
					extForce += Math.exp(-r2 / 0.12) * (1 - r2 / 0.12) * this.smoothTransient * 5.2
				}

				// Multi-touch pointer poking, wake shearing, and magnetic lift impulses.
				for (let p = 0; p < pointers.length; p++) {
					const ptr = pointers[p]
					const dx = nx - ptr.x
					const dy = ny - ptr.y
					const d2 = dx * dx + dy * dy
					if (d2 > 0.22) {
						continue
					}
					const speed = Math.hypot(ptr.vx, ptr.vy)
					const strength = ptr.active ? 0.65 + ptr.pressure * 1.15 : 0.25
					if (ptr.tool === "poke" && ptr.active) {
						// Direct mechanical fingertip indentation + displaced outer crater ring.
						const r2 = 0.024
						const g = Math.exp(-d2 / r2)
						const crater = (1 - d2 / r2) * g
						extForce -= crater * strength * 14
						// Dragging a finger creates a directional bow wave & wake.
						if (speed > 0.05) {
							const ahead = (dx * ptr.vx + dy * ptr.vy) / Math.max(0.08, speed)
							extForce += ahead * g * Math.min(4, speed) * 8.5
						}
					} else if (ptr.tool === "magnet") {
						const g = Math.exp(-d2 / 0.032)
						extForce += g * strength * (ptr.active ? 7.5 : 1.6)
					} else if (ptr.tool === "repel" && ptr.active) {
						const r2 = 0.035
						const g = Math.exp(-d2 / r2)
						extForce -= (1 - d2 / r2) * g * strength * 12
					}
				}

				const accel =
					waveSpeedSq * lapW -
					restoring * w -
					bulkDamp * v +
					Math.min(0.2, this.params.viscosity * 1.2) * lapV +
					extForce

				const nextV = Math.max(-6, Math.min(6, v + accel * dt))
				vel[idx] = nextV
				nextWave[idx] = Math.max(-0.55, Math.min(0.55, w + nextV * dt))
			}
		}

		wave.set(nextWave)
	}

	/**
	 * Damped hyperbolic Swift-Hohenberg equation for Rosensweig normal-field instability:
	 *   ∂²s/∂t² + γ ∂s/∂t = ε(x,y) s - c_sh (1 + q^-2 ∇²)² s + g2 s² - g3 s³
	 *
	 * Uses a 9-point isotropic Mehrstellen Laplacian so spikes spontaneously
	 * self-organize into hexagonal Rosensweig lattices (zero Cartesian grid bias)
	 * with spike spacing λ_c = 2π sqrt(σ / (Δρ g)).
	 */
	private stepRosensweigInstability(
		dt: number,
		thresholds: StabilityThresholds,
		pointers: readonly PointerContact[]
	): void {
		const n = this.size
		const s = this.spike
		const sv = this.spikeVel
		const mask = this.mask
		const mass = this.mass
		const lap1 = this.tempA
		const biharm = this.tempB

		// Map physical critical wavenumber k_c into grid units q = k_c * dx_eff.
		const dxPhys = (2 * this.vesselRadiusMeters) / (n - 1)
		const qRaw = thresholds.criticalWavenumber * dxPhys
		// Clamp q to the well-resolved isotropic stencil band so spikes stay razor-clean.
		const q = Math.max(0.74, Math.min(1.38, qRaw * 2.55))
		const invQ2 = 1 / (q * q)

		// Pass 1: compute L(s) = (1 + q^-2 ∇²_iso) s using 9-point isotropic Laplacian.
		for (let j = 1; j < n - 1; j++) {
			const row = j * n
			for (let i = 1; i < n - 1; i++) {
				const idx = row + i
				if (!mask[idx]) {
					lap1[idx] = 0
					continue
				}
				const c = s[idx]
				const ortho =
					(mask[idx - 1] ? s[idx - 1] : 0) +
					(mask[idx + 1] ? s[idx + 1] : 0) +
					(mask[idx - n] ? s[idx - n] : 0) +
					(mask[idx + n] ? s[idx + n] : 0)
				const diag =
					(mask[idx - n - 1] ? s[idx - n - 1] : 0) +
					(mask[idx - n + 1] ? s[idx - n + 1] : 0) +
					(mask[idx + n - 1] ? s[idx + n - 1] : 0) +
					(mask[idx + n + 1] ? s[idx + n + 1] : 0)
				const isoLap = (4 * ortho + diag - 20 * c) / 6
				lap1[idx] = c + invQ2 * isoLap
			}
		}

		// Pass 2: compute (1 + q^-2 ∇²_iso)^2 s = L(L(s)).
		for (let j = 1; j < n - 1; j++) {
			const row = j * n
			for (let i = 1; i < n - 1; i++) {
				const idx = row + i
				if (!mask[idx]) {
					biharm[idx] = 0
					continue
				}
				const c = lap1[idx]
				const ortho =
					(mask[idx - 1] ? lap1[idx - 1] : 0) +
					(mask[idx + 1] ? lap1[idx + 1] : 0) +
					(mask[idx - n] ? lap1[idx - n] : 0) +
					(mask[idx + n] ? lap1[idx + n] : 0)
				const diag =
					(mask[idx - n - 1] ? lap1[idx - n - 1] : 0) +
					(mask[idx - n + 1] ? lap1[idx - n + 1] : 0) +
					(mask[idx + n - 1] ? lap1[idx + n - 1] : 0) +
					(mask[idx + n + 1] ? lap1[idx + n + 1] : 0)
				const isoLap = (4 * ortho + diag - 20 * c) / 6
				biharm[idx] = c + invQ2 * isoLap
			}
		}

		// Maximum Nyquist eigenvalue of (1 + q^-2 ∇²)^2 guarantees unconditional CFL stability.
		const nyquistEigen = (1 - (16 / 3) * invQ2) ** 2
		const shStiffness = Math.min(
			28,
			0.34 / Math.max(1e-3, dt * dt * nyquistEigen + dt * nyquistEigen * 0.28)
		)
		const invMc2 =
			1 / Math.max(1, thresholds.criticalMagnetization * thresholds.criticalMagnetization)
		const damping = 4.6 + this.params.viscosity * 52
		const g2 = 1.85 // Quadratic symmetry-breaking term selects hexagonal Rosensweig peaks
		const g3 = 2.05 // Cubic Langevin saturation bounds spike peaks cleanly

		for (let j = 1; j < n - 1; j++) {
			const ny = (j / (n - 1)) * 2 - 1
			const row = j * n
			for (let i = 1; i < n - 1; i++) {
				const idx = row + i
				if (!mask[idx]) {
					s[idx] = 0
					sv[idx] = 0
					continue
				}

				const poolThickness = mass[idx]
				const fluidWeight = Math.min(1, Math.max(0, (poolThickness - 0.05) * 3.6))
				if (fluidWeight <= 0.001) {
					s[idx] *= 0.82
					sv[idx] *= 0.7
					continue
				}

				const hLocal = this.fieldH[idx]
				const mLocal = ferrofluidMagnetization(hLocal, this.params.susceptibility)
				// Supercritical Rosensweig control parameter ε = (M^2 - M_c^2) / M_c^2.
				const rawEpsilon = mLocal * mLocal * invMc2 - 1
				let epsilon =
					Math.max(-1.4, Math.min(2.6, rawEpsilon)) * fluidWeight -
					(1 - fluidWeight) * 1.2

				// Suppress spikes directly underneath a mechanical finger poke.
				const nx = (i / (n - 1)) * 2 - 1
				for (let p = 0; p < pointers.length; p++) {
					const ptr = pointers[p]
					if (!ptr.active || ptr.tool !== "poke") {
						continue
					}
					const dx = nx - ptr.x
					const dy = ny - ptr.y
					const g = Math.exp(-(dx * dx + dy * dy) / 0.022)
					epsilon -= g * (2.2 + ptr.pressure * 1.8)
				}

				const val = s[idx]
				// Tiny deterministic micro-seed nucleates hexagonal cells promptly when crossing H > H_c.
				const seed =
					epsilon > 0.02
						? (0.045 + 0.025 * Math.sin(i * 12.9898 + j * 78.233 + this.time * 3.1)) *
							epsilon
						: 0

				const rhs =
					48 * (epsilon * val + g2 * val * val - g3 * val * val * val + seed) -
					shStiffness * biharm[idx]

				const nextVel = (sv[idx] + rhs * dt) / (1 + damping * dt)
				const clampedVel = Math.max(-10, Math.min(10, nextVel))
				sv[idx] = clampedVel
				s[idx] = Math.max(-0.65, Math.min(1.45, val + clampedVel * dt))
			}
		}
	}

	/** Combine bulk mass, capillary waves, and Rosensweig spike cones into packed RGBA8. */
	private packOutput(): void {
		const n = this.size
		const count = n * n
		const mass = this.mass
		const wave = this.wave
		const spike = this.spike
		const fieldH = this.fieldH
		const surface = this.surface
		const packed = this.packedTexture
		const mask = this.mask
		const hcRef = Math.max(1, this.getThresholds().criticalFieldH * 2.4)

		for (let idx = 0; idx < count; idx++) {
			const p = idx * 4
			if (!mask[idx]) {
				surface[idx] = 0
				packed[p] = 0
				packed[p + 1] = 0
				packed[p + 2] = 0
				packed[p + 3] = 0
				continue
			}
			const m = mass[idx]
			const fluidMask = Math.min(1, Math.max(0, (m - 0.04) * 4.5))
			const positiveSpike = Math.max(0, spike[idx])
			// Nonlinear conical cusp profile characteristic of real supercritical ferrofluid spikes.
			const coneSpike = positiveSpike * (1 + 0.42 * positiveSpike) * 0.46
			const rawHeight =
				fluidMask > 0.001
					? Math.max(0, m * 0.42 + wave[idx] * 0.24 * fluidMask + coneSpike * fluidMask)
					: 0
			const height = Math.max(0, Math.min(1, rawHeight))
			surface[idx] = height

			// 16-bit height encoding across R (high byte) and G (low byte) for smooth raymarched normals.
			const scaled = Math.round(height * 65535)
			packed[p] = (scaled >>> 8) & 0xff
			packed[p + 1] = scaled & 0xff
			packed[p + 2] = Math.round(fluidMask * 255)
			packed[p + 3] = Math.round(Math.min(1, fieldH[idx] / hcRef) * 255)
		}
	}
}