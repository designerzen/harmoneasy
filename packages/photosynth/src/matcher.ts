/**
 * Ultra-lightweight Tiered Face-to-Person Matcher:
 *   - Tier 0 Fast Path: 1-to-1 smooth uncrowded tracking
 *   - Tier 1 Slow Path: exact optimal linear assignment (Hungarian), damped velocity extrapolation,
 *     grace window, yaw-robust landmark anchor, 16-D rigid 3D geometry, swap hysteresis
 *   - Tier 2/3 On-Demand Appearance & Neural Embedding Re-ID + Persistent Named Profiles
 */

const MAX_REASONABLE_FACE_JUMP = 0.24
const MIN_REASONABLE_FACE_OVERLAP = 0.04
const SINGLE_FACE_CONTINUITY_LIMIT = 0.42
const MAX_SLOTS = 16
const MAX_HUNG_COLS = 32
export const GEOM_DIM = 16

export interface MatcherOptions {
	maxGateDistance?: number
	minGateOverlap?: number
	graceWindowMs?: number
	reclaimMinAbsenceMs?: number
	velocityDecaySeconds?: number
	velocitySmoothing?: number
	maxVelocityPerSecond?: number
	unmatchedCost?: number
	fastPathMaxMove?: number
	fastPathMinSeparation?: number
	appearanceRefreshMs?: number
	neuralRefreshMs?: number
	crowdDistanceLimit?: number
	swapMargin?: number
	swapProximity?: number
	swapConfirmFrames?: number
	geometryWeight?: number
	appearanceWeight?: number
	embeddingWeight?: number
	reidMaxDistance?: number
	returnAgreeDistance?: number
	returnContradictDistance?: number
	templateAlpha?: number
}

const DEFAULT_MATCHER_OPTIONS: Required<MatcherOptions> = Object.freeze({
	maxGateDistance: MAX_REASONABLE_FACE_JUMP,
	minGateOverlap: MIN_REASONABLE_FACE_OVERLAP,
	graceWindowMs: 2500,
	reclaimMinAbsenceMs: 450,
	velocityDecaySeconds: 0.35,
	velocitySmoothing: 0.45,
	maxVelocityPerSecond: 2.5,
	unmatchedCost: 1.0,
	fastPathMaxMove: 0.075,
	fastPathMinSeparation: 0.15,
	appearanceRefreshMs: 1500,
	neuralRefreshMs: 2500,
	crowdDistanceLimit: 0.16,
	swapMargin: 0.12,
	swapProximity: 0.22,
	swapConfirmFrames: 2,
	geometryWeight: 0.35,
	appearanceWeight: 0.55,
	embeddingWeight: 0.85,
	reidMaxDistance: 0.38,
	returnAgreeDistance: 0.16,
	returnContradictDistance: 0.27,
	templateAlpha: 0.08
})

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v)

export interface MatcherKeypoint {
	x: number
	y: number
	z?: number
}

export interface MatcherBoundingBox {
	xMin: number
	xMax: number
	yMin: number
	yMax: number
}

export interface MatcherPrediction {
	keypoints?: readonly MatcherKeypoint[]
	box?: MatcherBoundingBox | null
	flipped?: boolean
	geometryInt8?: Int8Array
	geometryDescriptor?: ArrayLike<number>
	appearanceInt8?: Int8Array
	appearanceDescriptor?: ArrayLike<number>
	embeddingInt8?: Int8Array
	faceEmbedding?: ArrayLike<number>
	[key: string]: unknown
}

export interface MatcherPersonLike {
	boundingBox?: MatcherBoundingBox | null
	deadForDuration?: number
	[key: string]: unknown
}

export interface MatcherProfile {
	id: string
	name?: string
	preferredSlot?: number
	templates?: Array<{
		g?: Int8Array
		a?: Int8Array
		e?: Int8Array
		m?: unknown
	}>
}

export interface MatcherProfileStore {
	identify(
		query: { g: Int8Array | null; a: Int8Array | null; e: Int8Array | null },
		options?: { excludeIds?: Set<string> | null }
	): { profile: MatcherProfile } | null
}

export interface MatcherContext {
	now?: number
	frameSize?: { width?: number; height?: number } | null
	sampleAppearance?: ((prediction: MatcherPrediction, now: number) => Int8Array | null) | null
	sampleEmbedding?:
		| ((prediction: MatcherPrediction, now: number) => ArrayLike<number> | null)
		| null
	profileStore?: MatcherProfileStore | null
}

export interface MatcherResult<P extends MatcherPersonLike = MatcherPersonLike> {
	prediction: MatcherPrediction
	predictionIndex: number
	person: P
	personIndex: number
	profileId: string | null
	profileName: string
}

export interface SlotRecord {
	active: boolean
	stableFrames: number
	needsConfirmation: boolean
	replacementVotes: number
	recalibrating: boolean
	missed: boolean
	cx: number
	cy: number
	w: number
	h: number
	area: number
	vx: number
	vy: number
	vw: number
	vh: number
	speed: number
	lastSeenAt: number
	lastAppearanceAt: number
	lastNeuralAt: number
	candidateTime: number
	candidateX: number
	candidateY: number
	confirmedFrames: number
	hasGeom: boolean
	hasApp: boolean
	hasEmb: boolean
	geom: Int8Array
	geomF32: Float32Array
	app: Int8Array | null
	appF32: Float32Array | null
	emb: Int8Array | null
	embF32: Float32Array | null
	profileId: string | null
	profileName: string
	profileOptOut: boolean
}

const dist3D = (a: MatcherKeypoint, b: MatcherKeypoint, aspect: number): number => {
	const dx = (a.x ?? 0) - (b.x ?? 0)
	const dy = ((a.y ?? 0) - (b.y ?? 0)) * aspect
	const dz = (a.z ?? 0) - (b.z ?? 0)
	return Math.hypot(dx, dy, dz)
}

export const quantiseInt8 = (vector: ArrayLike<number> | null | undefined): Int8Array | null => {
	if (!vector || !vector.length) {
		return null
	}
	if (vector instanceof Int8Array) {
		return vector
	}
	let maxAbs = 0
	for (let i = 0; i < vector.length; i++) {
		const a = Math.abs(vector[i] ?? 0)
		if (a > maxAbs) {
			maxAbs = a
		}
	}
	if (!Number.isFinite(maxAbs) || maxAbs < 1e-8) {
		return null
	}
	const inv = 127 / maxAbs
	const out = new Int8Array(vector.length)
	for (let i = 0; i < vector.length; i++) {
		out[i] = Math.round(clamp((vector[i] ?? 0) * inv, -127, 127))
	}
	return out
}

export const quantiseGeometryInt8 = (
	vector: ArrayLike<number> | null | undefined
): Int8Array | null => {
	if (!vector || !vector.length) {
		return null
	}
	if (vector instanceof Int8Array) {
		return Int8Array.from(vector)
	}
	const out = new Int8Array(vector.length)
	for (let i = 0; i < vector.length; i++) {
		out[i] = Math.round(clamp((vector[i] ?? 0) * 100 - 127, -127, 127))
	}
	return out
}

export const int8CosineSimilarity = (
	a: Int8Array | null | undefined,
	b: Int8Array | null | undefined
): number | null => {
	if (!a || !b || a.length !== b.length || a.length === 0) {
		return null
	}
	let dot = 0
	let na = 0
	let nb = 0
	for (let i = 0; i < a.length; i++) {
		const va = a[i]!
		const vb = b[i]!
		dot += va * vb
		na += va * va
		nb += vb * vb
	}
	const denom = Math.sqrt(na * nb)
	return denom > 1e-6 ? clamp(dot / denom, -1, 1) : null
}

export const int8GeometryDistance = (
	a: Int8Array | null | undefined,
	b: Int8Array | null | undefined
): number | null => {
	if (!a || !b || a.length !== b.length || a.length === 0) {
		return null
	}
	let sumSq = 0
	for (let i = 0; i < a.length; i++) {
		const d = a[i]! - b[i]!
		sumSq += d * d
	}
	return clamp(Math.sqrt(sumSq / a.length) * 0.05, 0, 1.5)
}

const blendAccumulatorIntoInt8 = (
	accF32: Float32Array,
	targetInt8: Int8Array,
	sampleInt8: Int8Array,
	alpha: number
): void => {
	const keep = 1 - alpha
	for (let i = 0; i < targetInt8.length; i++) {
		const next = clamp(accF32[i]! * keep + sampleInt8[i]! * alpha, -127, 127)
		accF32[i] = next
		targetInt8[i] = Math.round(next)
	}
}

export const extractGeometryIntoInt8 = (
	prediction: MatcherPrediction | null | undefined,
	outInt8: Int8Array,
	aspect = 1
): boolean => {
	if (prediction?.geometryInt8 instanceof Int8Array && prediction.geometryInt8.length === GEOM_DIM) {
		outInt8.set(prediction.geometryInt8)
		return true
	}
	if (prediction?.geometryDescriptor && prediction.geometryDescriptor.length === GEOM_DIM) {
		const src = prediction.geometryDescriptor
		for (let i = 0; i < GEOM_DIM; i++) {
			outInt8[i] = Math.round(clamp((src[i] ?? 0) * 100 - 127, -127, 127))
		}
		return true
	}

	const kp = prediction?.keypoints
	if (!Array.isArray(kp) || kp.length < 455) {
		return false
	}

	const rOuter = kp[33]
	const lOuter = kp[263]
	const rInner = kp[133]
	const lInner = kp[362]
	const bridge = kp[168]
	const noseTip = kp[1] ?? kp[4]
	const subnasale = kp[2]
	const rAlar = kp[98]
	const lAlar = kp[327]
	const forehead = kp[10]
	const rTemple = kp[234]
	const lTemple = kp[454] ?? kp[447]
	const rUpper = kp[127]
	const lUpper = kp[356]
	const rCheek = kp[50]
	const lCheek = kp[280]
	if (
		!rOuter ||
		!lOuter ||
		!rInner ||
		!lInner ||
		!bridge ||
		!noseTip ||
		!subnasale ||
		!rAlar ||
		!lAlar ||
		!forehead ||
		!rTemple ||
		!lTemple ||
		!rUpper ||
		!lUpper ||
		!rCheek ||
		!lCheek
	) {
		return false
	}

	const iod = dist3D(rOuter, lOuter, aspect)
	if (!Number.isFinite(iod) || iod < 0.01) {
		return false
	}
	const inv = 1 / iod

	const ex = (rOuter.x + rInner.x + lInner.x + lOuter.x) * 0.25
	const ey = (rOuter.y + rInner.y + lInner.y + lOuter.y) * 0.25
	const ez =
		((rOuter.z ?? 0) + (rInner.z ?? 0) + (lInner.z ?? 0) + (lOuter.z ?? 0)) * 0.25
	const eyeToNose =
		Math.hypot(ex - noseTip.x, (ey - noseTip.y) * aspect, ez - (noseTip.z ?? 0)) * inv
	const templeW = dist3D(rTemple, lTemple, aspect)
	const upperFaceH = dist3D(forehead, subnasale, aspect)

	const q = (v: number) => Math.round(clamp(v * 100 - 127, -127, 127))
	outInt8[0] = q(dist3D(rInner, lInner, aspect) * inv)
	outInt8[1] = q(
		0.5 * (dist3D(rOuter, rInner, aspect) + dist3D(lOuter, lInner, aspect)) * inv
	)
	outInt8[2] = q(eyeToNose)
	outInt8[3] = q(dist3D(bridge, subnasale, aspect) * inv)
	outInt8[4] = q(dist3D(rAlar, lAlar, aspect) * inv)
	outInt8[5] = q(dist3D(noseTip, subnasale, aspect) * inv)
	outInt8[6] = q(dist3D(forehead, bridge, aspect) * inv)
	outInt8[7] = q(templeW * inv)
	outInt8[8] = q(dist3D(rUpper, lUpper, aspect) * inv)
	outInt8[9] = q(dist3D(rCheek, lCheek, aspect) * inv)
	outInt8[10] = q(
		0.5 * (dist3D(rOuter, rTemple, aspect) + dist3D(lOuter, lTemple, aspect)) * inv
	)
	outInt8[11] = q(
		0.5 * (dist3D(rOuter, rAlar, aspect) + dist3D(lOuter, lAlar, aspect)) * inv
	)
	outInt8[12] = q(
		0.5 * (dist3D(rInner, noseTip, aspect) + dist3D(lInner, noseTip, aspect)) * inv
	)
	outInt8[13] = q(templeW > 1e-4 ? upperFaceH / templeW : 0)
	outInt8[14] = q(
		0.5 * (dist3D(forehead, rOuter, aspect) + dist3D(forehead, lOuter, aspect)) * inv
	)
	outInt8[15] = q(
		0.5 * (dist3D(rCheek, noseTip, aspect) + dist3D(lCheek, noseTip, aspect)) * inv
	)
	return true
}

export const extractGeometryInt8 = (
	prediction: MatcherPrediction | null | undefined,
	frameSize: { width?: number; height?: number } | null = null
): Int8Array | null => {
	const aspect =
		Number(frameSize?.width) > 0 && Number(frameSize?.height) > 0
			? Number(frameSize!.height) / Number(frameSize!.width)
			: 1
	const out = new Int8Array(GEOM_DIM)
	return extractGeometryIntoInt8(prediction, out, aspect) ? out : null
}

const fillRobustBoxFlat = (
	prediction: MatcherPrediction | null | undefined,
	i: number,
	bx: Float64Array,
	by: Float64Array,
	bw: Float64Array,
	bh: Float64Array
): boolean => {
	const kp = prediction?.keypoints
	if (
		Array.isArray(kp) &&
		kp.length >= 455 &&
		kp[10] &&
		kp[152] &&
		kp[33] &&
		kp[263] &&
		kp[234] &&
		(kp[454] || kp[447]) &&
		(kp[1] || kp[4])
	) {
		const flip = Boolean(prediction?.flipped)
		const top = kp[10].y < kp[152].y ? kp[10].y : kp[152].y
		const bottom = kp[10].y > kp[152].y ? kp[10].y : kp[152].y
		const height = bottom - top
		if (Number.isFinite(height) && height > 0.005) {
			const rt = kp[234].x
			const lt = (kp[454] ?? kp[447])!.x
			const rx = flip ? 1 - rt : rt
			const lx = flip ? 1 - lt : lt
			const rawW = Math.abs(lx - rx)
			const width = rawW > height * 0.68 ? rawW : height * 0.68
			const reX = flip ? 1 - kp[33].x : kp[33].x
			const leX = flip ? 1 - kp[263].x : kp[263].x
			const nose = (kp[1] ?? kp[4])!
			const nx = flip ? 1 - nose.x : nose.x
			const eyeMidX = (reX + leX) * 0.5
			const eyeMidY = (kp[33].y + kp[263].y) * 0.5
			bx[i] = eyeMidX * 0.45 + nx * 0.35 + (rx + lx) * 0.1
			by[i] = (top + bottom) * 0.3 + eyeMidY * 0.4
			bw[i] = width
			bh[i] = height
			return true
		}
	}
	const box = prediction?.box
	if (!box) {
		return false
	}
	const l = box.xMin < box.xMax ? box.xMin : box.xMax
	const r = box.xMin > box.xMax ? box.xMin : box.xMax
	const t = box.yMin < box.yMax ? box.yMin : box.yMax
	const b = box.yMin > box.yMax ? box.yMin : box.yMax
	const w = r - l
	const h = b - t
	if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
		return false
	}
	bx[i] = l + w * 0.5
	by[i] = t + h * 0.5
	bw[i] = w
	bh[i] = h
	return true
}

const iouFlat = (
	cxA: number,
	cyA: number,
	wA: number,
	hA: number,
	cxB: number,
	cyB: number,
	wB: number,
	hB: number
): number => {
	const hwA = wA * 0.5
	const hhA = hA * 0.5
	const hwB = wB * 0.5
	const hhB = hB * 0.5
	const l = Math.max(cxA - hwA, cxB - hwB)
	const r = Math.min(cxA + hwA, cxB + hwB)
	if (r <= l) {
		return 0
	}
	const t = Math.max(cyA - hhA, cyB - hhB)
	const b = Math.min(cyA + hhA, cyB + hhB)
	if (b <= t) {
		return 0
	}
	const inter = (r - l) * (b - t)
	const union = wA * hA + wB * hB - inter
	return union > 0 ? inter / union : 0
}

const hU = new Float64Array(MAX_HUNG_COLS + 1)
const hV = new Float64Array(MAX_HUNG_COLS + 1)
const hP = new Int32Array(MAX_HUNG_COLS + 1)
const hWay = new Int32Array(MAX_HUNG_COLS + 1)
const hMinv = new Float64Array(MAX_HUNG_COLS + 1)
const hUsed = new Uint8Array(MAX_HUNG_COLS + 1)

const solveFlatAssignment = (
	costFlat: Float64Array,
	rows: number,
	cols: number,
	outAssign: Int32Array
): void => {
	if (rows === 1) {
		let bestCol = 0
		let bestVal = costFlat[0]!
		for (let c = 1; c < cols; c++) {
			if (costFlat[c]! < bestVal) {
				bestVal = costFlat[c]!
				bestCol = c
			}
		}
		outAssign[0] = bestCol
		return
	}
	if (rows === 2 && cols <= 6) {
		let bestCost = Infinity
		let b0 = cols - 2
		let b1 = cols - 1
		for (let c0 = 0; c0 < cols; c0++) {
			const v0 = costFlat[c0]!
			if (v0 >= bestCost) {
				continue
			}
			for (let c1 = 0; c1 < cols; c1++) {
				if (c1 === c0) {
					continue
				}
				const tot = v0 + costFlat[cols + c1]!
				if (tot < bestCost) {
					bestCost = tot
					b0 = c0
					b1 = c1
				}
			}
		}
		outAssign[0] = b0
		outAssign[1] = b1
		return
	}

	hU.fill(0, 0, rows + 1)
	hV.fill(0, 0, cols + 1)
	hP.fill(0, 0, cols + 1)
	hWay.fill(0, 0, cols + 1)

	for (let i = 1; i <= rows; i++) {
		hP[0] = i
		let j0 = 0
		hMinv.fill(Infinity, 0, cols + 1)
		hUsed.fill(0, 0, cols + 1)
		do {
			hUsed[j0] = 1
			const i0 = hP[j0]!
			const rowOff = (i0 - 1) * cols
			let delta = Infinity
			let j1 = 0
			for (let j = 1; j <= cols; j++) {
				if (hUsed[j]) {
					continue
				}
				const cur = costFlat[rowOff + j - 1]! - hU[i0]! - hV[j]!
				if (cur < hMinv[j]!) {
					hMinv[j] = cur
					hWay[j] = j0
				}
				if (hMinv[j]! < delta) {
					delta = hMinv[j]!
					j1 = j
				}
			}
			for (let j = 0; j <= cols; j++) {
				if (hUsed[j]) {
					hU[hP[j]!] = hU[hP[j]!]! + delta
					hV[j] = hV[j]! - delta
				} else {
					hMinv[j] = hMinv[j]! - delta
				}
			}
			j0 = j1
		} while (hP[j0] !== 0)

		do {
			const j1 = hWay[j0]!
			hP[j0] = hP[j1]!
			j0 = j1
		} while (j0 !== 0)
	}

	for (let i = 0; i < rows; i++) {
		outAssign[i] = -1
	}
	for (let j = 1; j <= cols; j++) {
		if (hP[j]! > 0) {
			outAssign[hP[j]! - 1] = j - 1
		}
	}
}

const createSlotRecord = (): SlotRecord => ({
	active: false,
	stableFrames: 0,
	needsConfirmation: false,
	replacementVotes: 0,
	recalibrating: false,
	missed: false,
	cx: 0,
	cy: 0,
	w: 0,
	h: 0,
	area: 0,
	vx: 0,
	vy: 0,
	vw: 0,
	vh: 0,
	speed: 0,
	lastSeenAt: -Infinity,
	lastAppearanceAt: -Infinity,
	lastNeuralAt: -Infinity,
	candidateTime: -Infinity,
	candidateX: 0,
	candidateY: 0,
	confirmedFrames: 0,
	hasGeom: false,
	hasApp: false,
	hasEmb: false,
	geom: new Int8Array(GEOM_DIM),
	geomF32: new Float32Array(GEOM_DIM),
	app: null,
	appF32: null,
	emb: null,
	embF32: null,
	profileId: null,
	profileName: "",
	profileOptOut: false
})

const seedSlotGeom = (slot: SlotRecord, sample: Int8Array) => {
	slot.geom.set(sample)
	slot.geomF32.set(sample)
	slot.hasGeom = true
}

const seedSlotApp = (slot: SlotRecord, sample: Int8Array) => {
	slot.app = Int8Array.from(sample)
	slot.appF32 = Float32Array.from(sample)
	slot.hasApp = true
}

const seedSlotEmb = (slot: SlotRecord, sample: Int8Array) => {
	slot.emb = Int8Array.from(sample)
	slot.embF32 = Float32Array.from(sample)
	slot.hasEmb = true
}

const linkProfile = (slots: SlotRecord[], slotIndex: number, profile: MatcherProfile) => {
	for (let i = 0; i < slots.length; i++) {
		if (i !== slotIndex && slots[i]!.profileId === profile.id) {
			slots[i]!.profileId = null
			slots[i]!.profileName = ""
		}
	}
	slots[slotIndex]!.profileId = profile.id
	slots[slotIndex]!.profileName = profile.name ?? ""
	slots[slotIndex]!.profileOptOut = false
}

const getIdentityDistance = (
	geom: Int8Array | null,
	app: Int8Array | null,
	emb: Int8Array | null,
	slot: SlotRecord,
	opts: Required<MatcherOptions>
): number | null => {
	let weight = 0
	let cost = 0
	if (geom && slot.hasGeom) {
		const gDist = int8GeometryDistance(geom, slot.geom)
		if (gDist !== null) {
			weight += opts.geometryWeight
			cost += gDist * opts.geometryWeight
		}
	}
	const aSim = slot.hasApp ? int8CosineSimilarity(app, slot.app) : null
	if (aSim !== null) {
		weight += opts.appearanceWeight
		cost += (1 - aSim) * opts.appearanceWeight
	}
	const eSim = slot.hasEmb ? int8CosineSimilarity(emb, slot.emb) : null
	if (eSim !== null) {
		weight += opts.embeddingWeight
		cost += (1 - eSim) * opts.embeddingWeight
	}
	return weight > 0 ? cost / weight : null
}

interface InternalMatcherState {
	options: Required<MatcherOptions>
	lastClock: number
	slots: SlotRecord[]
	px: Float64Array
	py: Float64Array
	pw: Float64Array
	ph: Float64Array
	pValid: Uint8Array
	pCrowded: Uint8Array
	pHasGeom: Uint8Array
	pGeomPool: Int8Array[]
	pAppPool: Array<Int8Array | null>
	pEmbPool: Array<Int8Array | null>
	predSlot: Int32Array
	slotPred: Int32Array
	eligibleSlots: Int32Array
	sx: Float64Array
	sy: Float64Array
	sw: Float64Array
	sh: Float64Array
	costFlat: Float64Array
	assignOut: Int32Array
	swapVotes: Int32Array
	stats: {
		fastPathHits: number
		slowPathHits: number
		reidentifications: number
		graceSaves: number
		profileMatches: number
	}
}

const createInternalState = (options: MatcherOptions = {}): InternalMatcherState => ({
	options: { ...DEFAULT_MATCHER_OPTIONS, ...options },
	lastClock: 0,
	slots: Array.from({ length: MAX_SLOTS }, createSlotRecord),
	px: new Float64Array(MAX_SLOTS),
	py: new Float64Array(MAX_SLOTS),
	pw: new Float64Array(MAX_SLOTS),
	ph: new Float64Array(MAX_SLOTS),
	pValid: new Uint8Array(MAX_SLOTS),
	pCrowded: new Uint8Array(MAX_SLOTS),
	pHasGeom: new Uint8Array(MAX_SLOTS),
	pGeomPool: Array.from({ length: MAX_SLOTS }, () => new Int8Array(GEOM_DIM)),
	pAppPool: new Array<Int8Array | null>(MAX_SLOTS).fill(null),
	pEmbPool: new Array<Int8Array | null>(MAX_SLOTS).fill(null),
	predSlot: new Int32Array(MAX_SLOTS),
	slotPred: new Int32Array(MAX_SLOTS),
	eligibleSlots: new Int32Array(MAX_SLOTS),
	sx: new Float64Array(MAX_SLOTS),
	sy: new Float64Array(MAX_SLOTS),
	sw: new Float64Array(MAX_SLOTS),
	sh: new Float64Array(MAX_SLOTS),
	costFlat: new Float64Array(MAX_SLOTS * MAX_HUNG_COLS),
	assignOut: new Int32Array(MAX_SLOTS),
	swapVotes: new Int32Array(MAX_SLOTS * MAX_SLOTS),
	stats: {
		fastPathHits: 0,
		slowPathHits: 0,
		reidentifications: 0,
		graceSaves: 0,
		profileMatches: 0
	}
})

const updateSlotKinematics = (
	slot: SlotRecord,
	cx: number,
	cy: number,
	w: number,
	h: number,
	now: number,
	opts: Required<MatcherOptions>
) => {
	if (!slot.active) {
		slot.active = true
		slot.cx = cx
		slot.cy = cy
		slot.w = w
		slot.h = h
		slot.area = w * h
		slot.vx = 0
		slot.vy = 0
		slot.vw = 0
		slot.vh = 0
		slot.speed = 0
		slot.lastSeenAt = now
		slot.confirmedFrames = 1
		return
	}
	const dt = clamp((now - slot.lastSeenAt) * 0.001, 0, 1.5)
	if (dt >= 0.005 && dt <= 0.45) {
		const maxV = opts.maxVelocityPerSecond
		const a = opts.velocitySmoothing
		slot.vx = slot.vx * (1 - a) + clamp((cx - slot.cx) / dt, -maxV, maxV) * a
		slot.vy = slot.vy * (1 - a) + clamp((cy - slot.cy) / dt, -maxV, maxV) * a
		slot.vw = slot.vw * (1 - a) + clamp((w - slot.w) / dt, -1.5, 1.5) * a
		slot.vh = slot.vh * (1 - a) + clamp((h - slot.h) / dt, -1.5, 1.5) * a
		slot.speed = Math.hypot(slot.vx, slot.vy)
	} else if (dt > 0.45) {
		slot.vx = 0
		slot.vy = 0
		slot.vw = 0
		slot.vh = 0
		slot.speed = 0
	}
	slot.cx = cx
	slot.cy = cy
	slot.w = w
	slot.h = h
	slot.area = w * h
	slot.lastSeenAt = now
	slot.candidateTime = -Infinity
	slot.confirmedFrames++
}

export class PredictionMatcher {
	private _state: InternalMatcherState
	trackingMode: "automatic" | "performance" | "locked" | null = null
	lockedSlots = new Set<number>()

	constructor(options: MatcherOptions = {}) {
		this._state = createInternalState(options)
	}

	ownership(index: number, count: number) {
		const slot = this.getSlotState(index)
		const mode = this.trackingMode ?? (count > 1 ? "performance" : "automatic")
		const locked = mode === "locked" || this.lockedSlots.has(index)
		const status = !slot?.active
			? "Available"
			: slot.missed
				? "Away"
				: slot.needsConfirmation || slot.stableFrames < 3
					? "Uncertain"
					: "Playing"
		return { mode, locked, status, needsConfirmation: Boolean(slot?.needsConfirmation) }
	}

	confirmOwner(index: number): boolean {
		const slot = this.getSlotState(index)
		if (!slot?.active || slot.missed || !slot.needsConfirmation) {
			return false
		}
		slot.needsConfirmation = false
		slot.stableFrames = 0
		return true
	}

	recalibrate(index: number): boolean {
		const slot = this.getSlotState(index)
		if (!slot?.active || slot.missed || slot.stableFrames < 3) {
			return false
		}
		slot.recalibrating = true
		slot.lastAppearanceAt = -Infinity
		slot.lastNeuralAt = -Infinity
		slot.stableFrames = 0
		return true
	}

	reset(): void {
		const state = this._state
		for (let i = 0; i < state.slots.length; i++) {
			state.slots[i] = createSlotRecord()
		}
		state.swapVotes.fill(0)
		state.lastClock = 0
		state.stats.fastPathHits = 0
		state.stats.slowPathHits = 0
		state.stats.reidentifications = 0
		state.stats.graceSaves = 0
		state.stats.profileMatches = 0
	}

	get stats() {
		return this._state.stats
	}

	swapSlots(slotIndexA: number, slotIndexB: number): void {
		const state = this._state
		const { slots } = state
		const slotA = slots[slotIndexA]
		const slotB = slots[slotIndexB]
		if (!slotA || !slotB || slotA === slotB) {
			return
		}
		const { profileId, profileName } = slotA
		slotA.profileId = slotB.profileId
		slotA.profileName = slotB.profileName
		slotB.profileId = profileId
		slotB.profileName = profileName
		slotA.needsConfirmation = false
		slotB.needsConfirmation = false
		slots[slotIndexA] = slotB
		slots[slotIndexB] = slotA
		if (slotA.active) {
			slotA.profileOptOut = !slotA.profileId
		}
		if (slotB.active) {
			slotB.profileOptOut = !slotB.profileId
		}
		state.swapVotes.fill(0)
	}

	bindProfileToSlot(slotIndex: number, profile: MatcherProfile | null | undefined): void {
		const state = this._state
		if (!state.slots[slotIndex]) {
			return
		}
		if (!profile?.id) {
			this.unbindProfileFromSlot(slotIndex)
			return
		}
		if (state.lastClock - state.slots[slotIndex]!.lastSeenAt > state.options.graceWindowMs) {
			state.slots[slotIndex] = createSlotRecord()
		}
		const slot = state.slots[slotIndex]!
		linkProfile(state.slots, slotIndex, profile)
		const tpl = profile.templates?.[0]
		if (tpl?.g && !slot.hasGeom) {
			seedSlotGeom(slot, tpl.g)
		}
		if (tpl?.a && !slot.hasApp) {
			seedSlotApp(slot, tpl.a)
		}
		if (tpl?.e && !tpl.m && !slot.hasEmb) {
			seedSlotEmb(slot, tpl.e)
		}
	}

	unbindProfileFromSlot(slotIndex: number): void {
		const slot = this._state.slots[slotIndex]
		if (!slot) {
			return
		}
		slot.profileId = null
		slot.profileName = ""
		slot.profileOptOut = true
	}

	clearProfileBindings(profileId: string): void {
		const state = this._state
		for (let i = 0; i < state.slots.length; i++) {
			if (state.slots[i]!.profileId === profileId) {
				this.unbindProfileFromSlot(i)
			}
		}
	}

	getSlotState(slotIndex: number): SlotRecord | null {
		return this._state.slots[slotIndex] ?? null
	}

	matchPredictionsToPeople<P extends MatcherPersonLike>(
		predictions: readonly MatcherPrediction[] = [],
		activePeople: readonly (P | null | undefined)[] = [],
		context: MatcherContext = {}
	): MatcherResult<P>[] {
		const pCount = Math.min(predictions?.length ?? 0, MAX_SLOTS)
		const sCount = Math.min(activePeople?.length ?? 0, MAX_SLOTS)
		if (!sCount) {
			return []
		}

		const state = this._state
		const opts = state.options
		let now =
			typeof context.now === "number" && Number.isFinite(context.now)
				? context.now
				: typeof performance !== "undefined"
					? performance.now()
					: Date.now()
		if (now <= state.lastClock) {
			now = state.lastClock + 16
		}
		state.lastClock = now

		const aspect =
			Number(context.frameSize?.width) > 0 && Number(context.frameSize?.height) > 0
				? Number(context.frameSize!.height) / Number(context.frameSize!.width)
				: 1
		const sampleAppearance = context.sampleAppearance ?? null
		const sampleEmbedding = context.sampleEmbedding ?? null
		const profileStore = context.profileStore ?? null

		const {
			px,
			py,
			pw,
			ph,
			pValid,
			pCrowded,
			pHasGeom,
			pGeomPool,
			pAppPool,
			pEmbPool,
			predSlot,
			slotPred,
			eligibleSlots,
			sx,
			sy,
			sw,
			sh,
			costFlat,
			assignOut,
			swapVotes,
			slots,
			stats
		} = state

		const mode = this.trackingMode ?? (sCount > 1 ? "performance" : "automatic")
		const locked = (s: number) => mode === "locked" || this.lockedSlots.has(s)
		let spare = false
		for (let s = 0; s < sCount; s++) {
			const slot = slots[s]!
			if (!slot.active && activePeople[s] && !slot.profileId) {
				spare = true
			}
			if (slot.missed || now - slot.lastSeenAt > opts.graceWindowMs) {
				slot.stableFrames = 0
				slot.recalibrating = false
			}
			slot.missed = true
		}

		let validPredCount = 0
		for (let p = 0; p < pCount; p++) {
			const ok = fillRobustBoxFlat(predictions[p], p, px, py, pw, ph)
			pValid[p] = ok ? 1 : 0
			if (ok) {
				validPredCount++
			}
		}
		if (validPredCount === 0) {
			return []
		}

		for (let s = 0; s < sCount; s++) {
			const slot = slots[s]!
			const b = activePeople[s]?.boundingBox
			if (!slot.active && b) {
				const l = Math.min(b.xMin, b.xMax)
				const r = Math.max(b.xMin, b.xMax)
				const t = Math.min(b.yMin, b.yMax)
				const bt = Math.max(b.yMin, b.yMax)
				if (r > l && bt > t) {
					slot.active = true
					slot.cx = (l + r) * 0.5
					slot.cy = (t + bt) * 0.5
					slot.w = r - l
					slot.h = bt - t
					slot.area = slot.w * slot.h
					slot.lastSeenAt = now - 33
				}
			}
		}

		let anyCrowded = false
		for (let i = 0; i < pCount; i++) {
			pCrowded[i] = 0
		}
		const crowdSq = opts.crowdDistanceLimit * opts.crowdDistanceLimit
		for (let i = 0; i < pCount; i++) {
			if (!pValid[i]) {
				continue
			}
			for (let j = i + 1; j < pCount; j++) {
				if (!pValid[j]) {
					continue
				}
				const dx = px[i]! - px[j]!
				const dy = py[i]! - py[j]!
				if (
					dx * dx + dy * dy < crowdSq ||
					iouFlat(px[i]!, py[i]!, pw[i]!, ph[i]!, px[j]!, py[j]!, pw[j]!, ph[j]!) > 0.02
				) {
					pCrowded[i] = 1
					pCrowded[j] = 1
					anyCrowded = true
				}
			}
		}

		predSlot.fill(-1, 0, pCount)
		slotPred.fill(-1, 0, sCount)

		// Tier 0: Fast path
		if (!anyCrowded && mode !== "locked" && !this.lockedSlots.size) {
			let activeSlotCount = 0
			let allRecent = true
			for (let s = 0; s < sCount; s++) {
				const slot = slots[s]!
				if (!slot.active) {
					continue
				}
				const age = now - slot.lastSeenAt
				if (age <= opts.graceWindowMs) {
					activeSlotCount++
					if (
						age > 120 ||
						slot.needsConfirmation ||
						!slot.stableFrames ||
						slot.recalibrating ||
						(sampleEmbedding && !slot.hasEmb)
					) {
						allRecent = false
					}
				}
			}

			if (allRecent && activeSlotCount === validPredCount) {
				const fastMaxSq = opts.fastPathMaxMove * opts.fastPathMaxMove
				const sepMinSq = opts.fastPathMinSeparation * opts.fastPathMinSeparation
				let fastOk = true
				for (let p = 0; p < pCount; p++) {
					if (!pValid[p]) {
						continue
					}
					let bestS = -1
					let bestD2 = Infinity
					let secondD2 = Infinity
					for (let s = 0; s < sCount; s++) {
						const slot = slots[s]!
						if (!slot.active || now - slot.lastSeenAt > 120) {
							continue
						}
						const dx = px[p]! - slot.cx
						const dy = py[p]! - slot.cy
						const d2 = dx * dx + dy * dy
						if (d2 < bestD2) {
							secondD2 = bestD2
							bestD2 = d2
							bestS = s
						} else if (d2 < secondD2) {
							secondD2 = d2
						}
					}
					if (
						bestS < 0 ||
						bestD2 > fastMaxSq ||
						secondD2 < sepMinSq ||
						secondD2 < bestD2 * 9 ||
						slotPred[bestS] !== -1
					) {
						fastOk = false
						break
					}
					const owner = slots[bestS]!
					if (
						mode === "performance" &&
						owner.hasGeom &&
						extractGeometryIntoInt8(predictions[p], pGeomPool[p]!, aspect) &&
						(int8GeometryDistance(pGeomPool[p]!, owner.geom) ?? 0) >
							opts.returnContradictDistance
					) {
						fastOk = false
						break
					}
					predSlot[p] = bestS
					slotPred[bestS] = p
				}

				if (fastOk) {
					stats.fastPathHits++
					const matches: MatcherResult<P>[] = []
					for (let p = 0; p < pCount; p++) {
						const s = predSlot[p]!
						if (s < 0) {
							continue
						}
						const slot = slots[s]!
						slot.missed = false
						slot.stableFrames++
						updateSlotKinematics(slot, px[p]!, py[p]!, pw[p]!, ph[p]!, now, opts)

						if (
							slot.stableFrames >= 3 &&
							(slot.confirmedFrames <= 3 ||
								now - slot.lastAppearanceAt >= opts.appearanceRefreshMs)
						) {
							const alpha = slot.confirmedFrames <= 3 ? 0.35 : opts.templateAlpha
							if (extractGeometryIntoInt8(predictions[p], pGeomPool[p]!, aspect)) {
								if (!slot.hasGeom) {
									seedSlotGeom(slot, pGeomPool[p]!)
								} else {
									blendAccumulatorIntoInt8(
										slot.geomF32,
										slot.geom,
										pGeomPool[p]!,
										alpha
									)
								}
							}
							if (sampleAppearance) {
								const sampled = sampleAppearance(predictions[p]!, now)
								if (sampled) {
									if (
										!slot.hasApp ||
										!slot.app ||
										slot.app.length !== sampled.length
									) {
										seedSlotApp(slot, sampled)
									} else {
										blendAccumulatorIntoInt8(
											slot.appF32!,
											slot.app,
											sampled,
											alpha
										)
									}
									slot.lastAppearanceAt = now
								}
							}
							if (sampleEmbedding && now - slot.lastNeuralAt >= opts.neuralRefreshMs) {
								const emb = sampleEmbedding(predictions[p]!, now)
								const q = emb ? quantiseInt8(emb) : null
								if (q) {
									if (!slot.hasEmb || !slot.emb || slot.emb.length !== q.length) {
										seedSlotEmb(slot, q)
									} else {
										blendAccumulatorIntoInt8(slot.embF32!, slot.emb, q, alpha)
									}
									slot.lastNeuralAt = now
								}
							}
							if (profileStore && !slot.profileId && !slot.profileOptOut) {
								const hit = profileStore.identify({
									g: slot.hasGeom ? slot.geom : null,
									a: slot.hasApp ? slot.app : null,
									e: slot.hasEmb ? slot.emb : null
								})
								if (hit) {
									const alreadyClaimed = slots.some(
										(other, idx) =>
											idx !== s &&
											other.active &&
											other.profileId === hit.profile.id &&
											now - other.lastSeenAt <= opts.graceWindowMs
									)
									if (!alreadyClaimed) {
										linkProfile(slots, s, hit.profile)
										stats.profileMatches++
									}
								}
							}
						}

						matches.push({
							prediction: predictions[p]!,
							predictionIndex: p,
							person: activePeople[s]!,
							personIndex: s,
							profileId: slot.profileId,
							profileName: slot.profileName
						})
					}
					return matches
				}
			}
		}

		// Tier 1 + 2 + 3: Slow path
		stats.slowPathHits++
		predSlot.fill(-1, 0, pCount)
		slotPred.fill(-1, 0, sCount)

		let eCount = 0
		for (let s = 0; s < sCount; s++) {
			const slot = slots[s]!
			if (!activePeople[s] || !slot.active) {
				continue
			}
			if (now - slot.lastSeenAt <= opts.graceWindowMs) {
				eligibleSlots[eCount++] = s
			}
		}

		for (let p = 0; p < pCount; p++) {
			pHasGeom[p] =
				pValid[p] && extractGeometryIntoInt8(predictions[p], pGeomPool[p]!, aspect) ? 1 : 0
			pAppPool[p] = null
			pEmbPool[p] = null
			if (pValid[p]) {
				const pred = predictions[p]!
				if (pred.appearanceInt8 instanceof Int8Array) {
					pAppPool[p] = pred.appearanceInt8
				} else if (pred.appearanceDescriptor) {
					pAppPool[p] = quantiseInt8(pred.appearanceDescriptor)
				} else if (sampleAppearance) {
					pAppPool[p] = sampleAppearance(pred, now)
				}

				if (pred.embeddingInt8 instanceof Int8Array) {
					pEmbPool[p] = pred.embeddingInt8
				} else if (pred.faceEmbedding) {
					pEmbPool[p] = quantiseInt8(pred.faceEmbedding)
				} else if (sampleEmbedding) {
					const emb = sampleEmbedding(pred, now)
					pEmbPool[p] = emb ? quantiseInt8(emb) : null
				}
			}
		}

		for (let ei = 0; ei < eCount; ei++) {
			const s = eligibleSlots[ei]!
			const slot = slots[s]!
			const dt = clamp((now - slot.lastSeenAt) * 0.001, 0, 1.5)
			const tau =
				dt > 0.001
					? (1 - Math.exp(-dt / opts.velocityDecaySeconds)) * opts.velocityDecaySeconds
					: 0
			sx[s] = clamp(slot.cx + slot.vx * tau, 0, 1)
			sy[s] = clamp(slot.cy + slot.vy * tau, 0, 1)
			sw[s] = clamp(slot.w + slot.vw * tau * 0.4, 0.02, 1)
			sh[s] = clamp(slot.h + slot.vh * tau * 0.4, 0.02, 1)
		}

		const cols = eCount + pCount
		const unmatchedCost = opts.unmatchedCost
		for (let p = 0; p < pCount; p++) {
			const rowOff = p * cols
			for (let ei = 0; ei < eCount; ei++) {
				const s = eligibleSlots[ei]!
				const slot = slots[s]!
				if (!pValid[p]) {
					costFlat[rowOff + ei] = unmatchedCost + 10
					continue
				}

				const elapsedMs = Math.max(0, now - slot.lastSeenAt)
				const dx = px[p]! - sx[s]!
				const dy = py[p]! - sy[s]!
				const distance = Math.hypot(dx, dy)
				const overlap = iouFlat(px[p]!, py[p]!, pw[p]!, ph[p]!, sx[s]!, sy[s]!, sw[s]!, sh[s]!)
				const sizeDelta =
					Math.abs(ph[p]! - sh[s]!) * 0.75 + Math.abs(pw[p]! - sw[s]!) * 0.25

				let idWeight = 0
				let idCost = 0
				let gDist: number | null = null
				let aDist: number | null = null
				let eDist: number | null = null
				if (pHasGeom[p] && slot.hasGeom) {
					gDist = int8GeometryDistance(pGeomPool[p]!, slot.geom)
					if (gDist !== null) {
						idWeight += opts.geometryWeight
						idCost += gDist * opts.geometryWeight
					}
				}
				if (pAppPool[p] && slot.hasApp && slot.app && pAppPool[p]!.length === slot.app.length) {
					const aSim = int8CosineSimilarity(pAppPool[p]!, slot.app)
					if (aSim !== null) {
						aDist = clamp(1 - aSim, 0, 1.5)
						idWeight += opts.appearanceWeight
						idCost += aDist * opts.appearanceWeight
					}
				}
				if (pEmbPool[p] && slot.hasEmb && slot.emb && pEmbPool[p]!.length === slot.emb.length) {
					const eSim = int8CosineSimilarity(pEmbPool[p]!, slot.emb)
					if (eSim !== null) {
						eDist = clamp(1 - eSim, 0, 1.5)
						idWeight += opts.embeddingWeight
						idCost += eDist * opts.embeddingWeight
					}
				}

				const idDist = idWeight > 0 ? idCost / idWeight : null
				const strongId =
					(eDist !== null && eDist < 0.32) ||
					(aDist !== null && aDist < 0.24 && (gDist === null || gDist < 0.35)) ||
					(idDist !== null && idWeight >= 0.5 && idDist < opts.reidMaxDistance) ||
					(gDist !== null && aDist === null && eDist === null && gDist <= opts.returnAgreeDistance)

				const graceExp = elapsedMs > 80 ? Math.min(0.18, elapsedMs * 0.00014) : 0
				const passesGate =
					overlap >= opts.minGateOverlap || distance <= opts.maxGateDistance + graceExp
				const consistentShape = gDist !== null && gDist < 0.06 && eDist === null
				const agrees =
					consistentShape || (idDist !== null && idDist <= opts.returnAgreeDistance)
				const contradicts =
					!consistentShape && idDist !== null && idDist > opts.returnContradictDistance
				const discontinuity = distance > opts.fastPathMinSeparation || elapsedMs > 120

				if (
					(!passesGate && !strongId && !consistentShape) ||
					(locked(s) && (contradicts || (discontinuity && !agrees))) ||
					((spare || mode === "performance") && discontinuity && !agrees && idDist !== null) ||
					((spare || mode === "performance") && contradicts)
				) {
					costFlat[rowOff + ei] = unmatchedCost + 10
					continue
				}

				const kinCost = passesGate
					? distance * distance * 2.2 +
						distance * 0.35 +
						(1 - overlap) * 0.22 +
						sizeDelta * 0.25
					: 0.35 + distance * 0.12 + sizeDelta * 0.25
				const absPenalty =
					elapsedMs > 120 ? Math.min(0.06, (elapsedMs / opts.graceWindowMs) * 0.04) : 0
				let total = kinCost + absPenalty
				if (idDist !== null) {
					total += idDist * Math.min(1.4, idWeight)
				}
				if (consistentShape && mode === "performance") {
					total *= 0.45
				}

				if (slot.speed > 0.08 && elapsedMs <= 250) {
					const stepX = px[p]! - slot.cx
					const stepY = py[p]! - slot.cy
					const stepLen = Math.hypot(stepX, stepY)
					if (stepLen > 0.005) {
						const align = (stepX * slot.vx + stepY * slot.vy) / (stepLen * slot.speed)
						total += (1 - align) * 0.06
					}
				}

				costFlat[rowOff + ei] = total
			}
			for (let d = 0; d < pCount; d++) {
				costFlat[rowOff + eCount + d] = unmatchedCost
			}
		}

		if (eCount > 0) {
			solveFlatAssignment(costFlat, pCount, cols, assignOut)
			for (let p = 0; p < pCount; p++) {
				const col = assignOut[p]!
				if (col >= 0 && col < eCount && costFlat[p * cols + col]! < unmatchedCost) {
					const s = eligibleSlots[col]!
					if (now - slots[s]!.lastSeenAt > 120) {
						stats.graceSaves++
					}
					predSlot[p] = s
					slotPred[s] = p
				}
			}
		}

		// Swap hysteresis
		if (eCount >= 2) {
			const proxSq = opts.swapProximity * opts.swapProximity
			for (let a = 0; a < eCount; a++) {
				const sA = eligibleSlots[a]!
				const pA = slotPred[sA]!
				if (pA < 0) {
					continue
				}
				const slotA = slots[sA]!
				if (now - slotA.lastSeenAt > 150) {
					continue
				}
				for (let b = a + 1; b < eCount; b++) {
					const sB = eligibleSlots[b]!
					const pB = slotPred[sB]!
					if (pB < 0) {
						continue
					}
					const slotB = slots[sB]!
					if (now - slotB.lastSeenAt > 150) {
						continue
					}
					const pdx = slotA.cx - slotB.cx
					const pdy = slotA.cy - slotB.cy
					if (pdx * pdx + pdy * pdy > proxSq) {
						continue
					}
					const dStay =
						Math.hypot(px[pA]! - slotA.cx, py[pA]! - slotA.cy) +
						Math.hypot(px[pB]! - slotB.cx, py[pB]! - slotB.cy)
					const dAlt =
						Math.hypot(px[pB]! - slotA.cx, py[pB]! - slotA.cy) +
						Math.hypot(px[pA]! - slotB.cx, py[pA]! - slotB.cy)
					const curTotal = costFlat[pA * cols + a]! + costFlat[pB * cols + b]!
					const altTotal = costFlat[pB * cols + a]! + costFlat[pA * cols + b]!
					const voteIdx = sA * MAX_SLOTS + sB
					if (
						dAlt + 0.01 < dStay &&
						altTotal - curTotal < opts.swapMargin &&
						altTotal < unmatchedCost * 2
					) {
						swapVotes[voteIdx] = swapVotes[voteIdx]! + 1
						if (swapVotes[voteIdx]! < opts.swapConfirmFrames) {
							predSlot[pA] = sB
							predSlot[pB] = sA
							slotPred[sA] = pB
							slotPred[sB] = pA
						}
					} else {
						swapVotes[voteIdx] = 0
					}
				}
			}
		}

		// Phase 2: Returning players, Profile Re-ID & Slot Allocation
		let claimedProfiles: Set<string> | null = null
		if (profileStore) {
			claimedProfiles = new Set<string>()
			for (let s = 0; s < sCount; s++) {
				if (slotPred[s]! >= 0 && slots[s]!.profileId) {
					claimedProfiles.add(slots[s]!.profileId!)
				}
			}
		}

		const assignSlot = (p: number, s: number) => {
			predSlot[p] = s
			slotPred[s] = p
		}
		const distanceToSlot = (p: number, slot: SlotRecord) =>
			getIdentityDistance(
				pHasGeom[p] ? pGeomPool[p]! : null,
				pAppPool[p] ?? null,
				pEmbPool[p] ?? null,
				slot,
				opts
			)

		const recognised: Array<MatcherProfile | null> = new Array(pCount).fill(null)
		const newcomers: number[] = []
		for (let p = 0; p < pCount; p++) {
			if (!pValid[p] || predSlot[p]! >= 0) {
				continue
			}
			const hit = profileStore?.identify(
				{
					g: pHasGeom[p] ? pGeomPool[p]! : null,
					a: pAppPool[p] ?? null,
					e: pEmbPool[p] ?? null
				},
				{ excludeIds: claimedProfiles }
			)
			if (hit) {
				recognised[p] = hit.profile
				claimedProfiles?.add(hit.profile.id)
				for (let s = 0; s < sCount; s++) {
					if (activePeople[s] && slotPred[s]! < 0 && slots[s]!.profileId === hit.profile.id) {
						assignSlot(p, s)
						stats.reidentifications++
						stats.profileMatches++
						break
					}
				}
			}
			if (predSlot[p]! < 0) {
				newcomers.push(p)
			}
		}

		const vacated: number[] = []
		for (let s = 0; s < sCount; s++) {
			if (
				activePeople[s] &&
				slotPred[s]! < 0 &&
				slots[s]!.active &&
				now - slots[s]!.lastSeenAt > opts.graceWindowMs
			) {
				vacated.push(s)
			}
		}

		if (newcomers.length && vacated.length) {
			const alone = validPredCount === 1 && eCount === 0
			const returnCols = vacated.length + newcomers.length
			const staysNew = 3
			const impossible = 12
			newcomers.forEach((p, row) => {
				for (let col = 0; col < returnCols; col++) {
					const vacatedSlotIdx = vacated[col]
					const slot = vacatedSlotIdx !== undefined ? slots[vacatedSlotIdx] : undefined
					if (!slot || vacatedSlotIdx === undefined) {
						costFlat[row * returnCols + col] = staysNew
						continue
					}
					const identity = distanceToSlot(p, slot)
					const distance = Math.hypot(px[p]! - slot.cx, py[p]! - slot.cy)
					const nearby =
						distance <= opts.maxGateDistance ||
						iouFlat(px[p]!, py[p]!, pw[p]!, ph[p]!, slot.cx, slot.cy, slot.w, slot.h) >=
							opts.minGateOverlap
					const agrees = identity !== null && identity <= opts.returnAgreeDistance
					const plausible =
						!locked(vacatedSlotIdx) &&
						!recognised[p] &&
						(nearby || alone) &&
						(identity === null || identity <= opts.returnContradictDistance)
					costFlat[row * returnCols + col] =
						agrees || plausible
							? (identity ?? opts.returnContradictDistance) * 2 + distance * 0.5
							: impossible
				}
			})
			solveFlatAssignment(costFlat, newcomers.length, returnCols, assignOut)
			newcomers.forEach((p, row) => {
				const col = assignOut[row]!
				const s = vacated[col]
				if (s === undefined || costFlat[row * returnCols + col]! >= staysNew) {
					return
				}
				const identity = distanceToSlot(p, slots[s]!)
				if (identity === null || identity > opts.returnAgreeDistance) {
					slots[s] = createSlotRecord()
				} else {
					slots[s]!.needsConfirmation ||= vacated.some((other) => {
						if (other === s) {
							return false
						}
						const alternative = distanceToSlot(p, slots[other]!)
						return (
							alternative !== null &&
							alternative <= opts.returnAgreeDistance &&
							Math.abs(alternative - identity) < 0.035
						)
					})
					if (!slots[s]!.needsConfirmation) {
						stats.reidentifications++
					}
					if (slots[s]!.profileOptOut) {
						recognised[p] = null
					}
				}
				assignSlot(p, s)
			})
		}

		for (const p of newcomers) {
			if (predSlot[p]! >= 0) {
				continue
			}
			let chosenSlot = -1
			const usual = recognised[p]?.preferredSlot
			if (
				usual !== undefined &&
				usual < sCount &&
				activePeople[usual] &&
				slotPred[usual]! < 0 &&
				!slots[usual]!.active
			) {
				chosenSlot = usual
			}
			for (let s = 0; s < sCount && chosenSlot < 0; s++) {
				if (!activePeople[s] || slotPred[s]! >= 0 || slots[s]!.active) {
					continue
				}
				if (
					!slots[s]!.profileId ||
					(distanceToSlot(p, slots[s]!) ?? Infinity) <= opts.returnContradictDistance
				) {
					chosenSlot = s
				}
			}

			if (chosenSlot < 0) {
				let oldestAge = opts.graceWindowMs
				for (let s = 0; s < sCount; s++) {
					if (
						!activePeople[s] ||
						slotPred[s]! >= 0 ||
						locked(s) ||
						slots[s]!.candidateTime === now
					) {
						continue
					}
					const age = now - slots[s]!.lastSeenAt
					if (age > oldestAge) {
						oldestAge = age
						chosenSlot = s
					}
				}
				if (chosenSlot >= 0) {
					slots[chosenSlot] = createSlotRecord()
				}
			}

			if (chosenSlot < 0 && validPredCount === 1 && mode === "automatic") {
				let bestS = -1
				let bestScore = Infinity
				for (let s = 0; s < sCount; s++) {
					const slot = slots[s]!
					if (!activePeople[s] || slotPred[s]! >= 0 || !slot.active || locked(s)) {
						continue
					}
					let score = Math.hypot(px[p]! - slot.cx, py[p]! - slot.cy)
					if (
						pAppPool[p] &&
						slot.hasApp &&
						slot.app &&
						pAppPool[p]!.length === slot.app.length
					) {
						const aSim = int8CosineSimilarity(pAppPool[p]!, slot.app)
						if (aSim !== null) {
							score += (1 - aSim) * 0.8
						}
					}
					if (
						pEmbPool[p] &&
						slot.hasEmb &&
						slot.emb &&
						pEmbPool[p]!.length === slot.emb.length
					) {
						const eSim = int8CosineSimilarity(pEmbPool[p]!, slot.emb)
						if (eSim !== null) {
							score += (1 - eSim) * 1.2
						}
					}
					if (score < bestScore) {
						bestScore = score
						bestS = s
					}
				}
				if (bestS >= 0 && bestScore <= SINGLE_FACE_CONTINUITY_LIMIT + 0.35) {
					chosenSlot = bestS
					const identity = distanceToSlot(p, slots[bestS]!)
					if (identity !== null && identity > opts.returnContradictDistance) {
						slots[bestS] = createSlotRecord()
					}
				}
			}

			if (chosenSlot < 0) {
				const minAbsence = sCount === 1 ? 0 : opts.reclaimMinAbsenceMs
				let oldestAge = minAbsence - 1
				for (let s = 0; s < sCount; s++) {
					if (
						!activePeople[s] ||
						slotPred[s]! >= 0 ||
						locked(s) ||
						slots[s]!.candidateTime === now
					) {
						continue
					}
					const age = now - slots[s]!.lastSeenAt
					if (age > oldestAge) {
						oldestAge = age
						chosenSlot = s
					}
				}
				if (chosenSlot >= 0) {
					const identity = distanceToSlot(p, slots[chosenSlot]!)
					if (identity === null || identity > opts.returnAgreeDistance) {
						const candidate = slots[chosenSlot]!
						if (
							mode === "performance" &&
							candidate.confirmedFrames >= 3 &&
							identity !== null &&
							identity > opts.returnContradictDistance
						) {
							const same =
								now - candidate.candidateTime < 200 &&
								Math.hypot(
									px[p]! - candidate.candidateX,
									py[p]! - candidate.candidateY
								) < 0.1
							candidate.replacementVotes = same ? candidate.replacementVotes + 1 : 1
							candidate.candidateTime = now
							candidate.candidateX = px[p]!
							candidate.candidateY = py[p]!
							if (candidate.replacementVotes < 3) {
								continue
							}
						}
						slots[chosenSlot] = createSlotRecord()
					}
				}
			}

			if (chosenSlot >= 0) {
				assignSlot(p, chosenSlot)
			}
		}

		for (const p of newcomers) {
			if (recognised[p] && predSlot[p]! >= 0) {
				linkProfile(slots, predSlot[p]!, recognised[p]!)
				stats.profileMatches++
			}
		}

		const matches: MatcherResult<P>[] = []
		for (let p = 0; p < pCount; p++) {
			const s = predSlot[p]!
			if (s < 0) {
				continue
			}
			const slot = slots[s]!
			updateSlotKinematics(slot, px[p]!, py[p]!, pw[p]!, ph[p]!, now, opts)
			slot.missed = false

			if (slot.confirmedFrames === 1 && pCrowded[p] && pHasGeom[p] && !slot.hasGeom) {
				seedSlotGeom(slot, pGeomPool[p]!)
			}
			const uncertain =
				slot.needsConfirmation ||
				Boolean(pCrowded[p]) ||
				(slot.confirmedFrames > 1 &&
					(distanceToSlot(p, slot) ?? 0) > opts.returnContradictDistance)
			slot.stableFrames = uncertain ? 0 : slot.stableFrames + 1

			if (!uncertain && (slot.confirmedFrames === 1 || slot.stableFrames >= 3)) {
				if (slot.recalibrating) {
					if (pHasGeom[p]) {
						slot.hasGeom = false
					}
					if (pAppPool[p]) {
						slot.hasApp = false
					}
					if (pEmbPool[p]) {
						slot.hasEmb = false
					}
					slot.recalibrating = false
				}
				const alpha = slot.confirmedFrames <= 3 ? 0.35 : opts.templateAlpha
				if (pHasGeom[p]) {
					if (!slot.hasGeom) {
						seedSlotGeom(slot, pGeomPool[p]!)
					} else {
						blendAccumulatorIntoInt8(slot.geomF32, slot.geom, pGeomPool[p]!, alpha)
					}
				}
				if (pAppPool[p]) {
					if (!slot.hasApp || !slot.app || slot.app.length !== pAppPool[p]!.length) {
						seedSlotApp(slot, pAppPool[p]!)
					} else {
						blendAccumulatorIntoInt8(slot.appF32!, slot.app, pAppPool[p]!, alpha)
					}
					slot.lastAppearanceAt = now
				}
				if (pEmbPool[p]) {
					if (!slot.hasEmb || !slot.emb || slot.emb.length !== pEmbPool[p]!.length) {
						seedSlotEmb(slot, pEmbPool[p]!)
					} else {
						blendAccumulatorIntoInt8(slot.embF32!, slot.emb, pEmbPool[p]!, alpha)
					}
					slot.lastNeuralAt = now
				}
				if (
					profileStore &&
					!slot.profileId &&
					!slot.profileOptOut &&
					(slot.confirmedFrames === 1 || slot.confirmedFrames % 15 === 0)
				) {
					const hit = profileStore.identify(
						{
							g: slot.hasGeom ? slot.geom : null,
							a: slot.hasApp ? slot.app : null,
							e: slot.hasEmb ? slot.emb : null
						},
						{ excludeIds: claimedProfiles }
					)
					if (hit) {
						linkProfile(slots, s, hit.profile)
						claimedProfiles?.add(hit.profile.id)
						stats.profileMatches++
					}
				}
			}

			matches.push({
				prediction: predictions[p]!,
				predictionIndex: p,
				person: activePeople[s]!,
				personIndex: s,
				profileId: slot.profileId,
				profileName: slot.profileName
			})
		}

		return matches
	}
}
