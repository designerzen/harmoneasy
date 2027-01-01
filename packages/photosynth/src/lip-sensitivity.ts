export const LIP_SENSITIVITY_INHERIT = "inherit"
export const DEFAULT_LIP_RANGE = 100
export const DEFAULT_MOUTH_GATE = 6
export const MAX_MOUTH_GATE = 40
export const MOUTH_CURVE_CUSTOM = "custom"
export const MAX_MOUTH_CURVE_POINTS = 8
export const MOUTH_CURVE_MIN_GAP = 2

export interface MouthDynamicsPreset {
	readonly id: string
	readonly label: string
	readonly description: string
	readonly points: readonly (readonly [number, number])[]
}

export const MOUTH_DYNAMICS_PRESETS: readonly MouthDynamicsPreset[] = [
	{
		id: "whisper",
		label: "Whisper",
		description: "Long quiet zone, loud only when wide open",
		points: [
			[0, 0],
			[30, 3],
			[60, 14],
			[85, 48],
			[100, 100]
		]
	},
	{
		id: "gentle",
		label: "Gentle",
		description: "Quiet notes first, then a steady rise",
		points: [
			[0, 0],
			[25, 5],
			[50, 20],
			[75, 52],
			[100, 100]
		]
	},
	{
		id: "natural",
		label: "Natural",
		description: "Even rise with a soft start",
		points: [
			[0, 0],
			[33, 14],
			[66, 48],
			[100, 100]
		]
	},
	{
		id: "linear",
		label: "Linear",
		description: "Volume follows the opening directly",
		points: [
			[0, 0],
			[100, 100]
		]
	},
	{
		id: "swell",
		label: "Swell",
		description: "Quiet and loud plateaus with a fast middle",
		points: [
			[0, 0],
			[35, 10],
			[50, 50],
			[65, 90],
			[100, 100]
		]
	},
	{
		id: "punchy",
		label: "Punchy",
		description: "Loud almost as soon as the mouth opens",
		points: [
			[0, 0],
			[15, 45],
			[40, 80],
			[100, 100]
		]
	}
]

export const DEFAULT_MOUTH_DYNAMICS = "gentle"

const clampPercent = (value: number): number => Math.min(100, Math.max(0, value))
const round = (value: number): number => Math.round(value * 10) / 10

const LIP_RANGE_LABELS: Readonly<Record<string, number>> = Object.freeze({ short: 0, long: 100 })

const normaliseRange = <T extends number | string>(
	value: unknown,
	fallback: T,
	labels: Readonly<Record<string, number>>
): number | T => {
	if (typeof value === "string" && Object.hasOwn(labels, value)) {
		return labels[value]!
	}
	if (value === null || value === undefined || value === "" || typeof value === "boolean") {
		return fallback
	}
	const numeric = Number(value)
	return Number.isFinite(numeric) ? Math.round(clampPercent(numeric)) : fallback
}

export const normaliseLipRange = (value: unknown): number =>
	normaliseRange(value, DEFAULT_LIP_RANGE, LIP_RANGE_LABELS)

export const normaliseLipRangeOverride = (value: unknown): number | typeof LIP_SENSITIVITY_INHERIT =>
	normaliseRange(value, LIP_SENSITIVITY_INHERIT, LIP_RANGE_LABELS)

export const normaliseMouthGate = (value: unknown): number => {
	const numeric =
		value === null || value === "" || typeof value === "boolean" ? Number.NaN : Number(value)
	return Number.isFinite(numeric)
		? Math.round(Math.min(MAX_MOUTH_GATE, Math.max(0, numeric)))
		: DEFAULT_MOUTH_GATE
}

const getPreset = (id: string): MouthDynamicsPreset | undefined =>
	MOUTH_DYNAMICS_PRESETS.find((preset) => preset.id === id)

export type MouthCurvePoint = [number, number]
export type MouthCurveInput =
	| string
	| readonly (readonly [number, number] | { x?: number; y?: number })[]
	| null
	| undefined

const readPoints = (value: unknown): Array<[unknown, unknown]> | null => {
	if (typeof value === "string") {
		const preset = getPreset(value)
		if (preset) {
			return preset.points.map(([x, y]) => [x, y])
		}
		if (!value.startsWith("c")) {
			return null
		}
		return value
			.slice(1)
			.split("_")
			.map((pair) => {
				const [x, y] = pair.split("x").map(Number)
				return [x, y]
			})
	}
	if (Array.isArray(value)) {
		return value.map((point) =>
			Array.isArray(point) ? [point[0], point[1]] : [point?.x, point?.y]
		)
	}
	return null
}

export const parseMouthCurve = (value: unknown): MouthCurvePoint[] | null => {
	const raw = readPoints(value)
		?.map(([x, y]): [number, number] => [Number(x), Number(y)])
		.filter((point) => point.every(Number.isFinite))
	if (!raw?.length) {
		return null
	}
	const inner = raw
		.map(([x, y]): MouthCurvePoint => [round(clampPercent(x)), round(clampPercent(y))])
		.filter(([x]) => x > 0 && x < 100)
		.sort((a, b) => a[0] - b[0])
	const points: MouthCurvePoint[] = [[0, 0]]
	for (const point of inner) {
		if (points.length >= MAX_MOUTH_CURVE_POINTS - 1) {
			break
		}
		const prev = points[points.length - 1]!
		if (point[0] - prev[0] >= MOUTH_CURVE_MIN_GAP && 100 - point[0] >= MOUTH_CURVE_MIN_GAP) {
			points.push(point)
		}
	}
	points.push([100, 100])
	return points
}

export const serialiseMouthCurve = (points: unknown): string => {
	const resolved = parseMouthCurve(points) ?? getPreset(DEFAULT_MOUTH_DYNAMICS)!.points
	return `c${resolved.map(([x, y]) => `${x}x${y}`).join("_")}`
}

export const normaliseMouthDynamics = (value: unknown): string =>
	serialiseMouthCurve(parseMouthCurve(value) ?? DEFAULT_MOUTH_DYNAMICS)

export const normaliseMouthDynamicsOverride = (value: unknown): string => {
	const parsed = parseMouthCurve(value)
	return parsed ? serialiseMouthCurve(parsed) : LIP_SENSITIVITY_INHERIT
}

export const getMouthDynamicsPresetId = (value: unknown): string => {
	const curve = normaliseMouthDynamics(value)
	return (
		MOUTH_DYNAMICS_PRESETS.find((preset) => serialiseMouthCurve(preset.points) === curve)?.id ??
		MOUTH_CURVE_CUSTOM
	)
}

export const formatMouthDynamics = (value: unknown): string => {
	const id = getMouthDynamicsPresetId(value)
	return id === MOUTH_CURVE_CUSTOM ? "Custom curve" : (getPreset(id)?.label ?? "Custom curve")
}

interface CompiledMouthCurve {
	curve: MouthCurvePoint[]
	tangents: number[]
}

const compileMouthCurve = (value: unknown): CompiledMouthCurve => {
	const curve =
		parseMouthCurve(value) ??
		getPreset(DEFAULT_MOUTH_DYNAMICS)!.points.map(([x, y]): MouthCurvePoint => [x, y])
	const n = curve.length
	const slopes: number[] = []
	for (let i = 0; i < n - 1; i++) {
		const curr = curve[i]!
		const next = curve[i + 1]!
		slopes.push((next[1] - curr[1]) / (next[0] - curr[0]))
	}
	const tangents = curve.map((_, i) =>
		i === 0
			? slopes[0]!
			: i === n - 1
				? slopes[n - 2]!
				: slopes[i - 1]! * slopes[i]! <= 0
					? 0
					: (slopes[i - 1]! + slopes[i]!) / 2
	)
	for (let i = 0; i < n - 1; i++) {
		const slope = slopes[i]!
		if (slope === 0) {
			tangents[i] = 0
			tangents[i + 1] = 0
			continue
		}
		const a = tangents[i]! / slope
		const b = tangents[i + 1]! / slope
		const length = Math.hypot(a, b)
		if (length > 3) {
			tangents[i] = ((3 * a) / length) * slope
			tangents[i + 1] = ((3 * b) / length) * slope
		}
	}
	return { curve, tangents }
}

const CURVE_CACHE_LIMIT = 32
const memoisePrimitive = <R>(compute: (value: unknown) => R) => {
	const cache = new Map<unknown, R>()
	return (value: unknown): R => {
		if (value !== null && typeof value === "object") {
			return compute(value)
		}
		let result = cache.get(value)
		if (result === undefined) {
			result = compute(value)
			if (cache.size >= CURVE_CACHE_LIMIT) {
				cache.clear()
			}
			cache.set(value, result)
		}
		return result
	}
}

const compileMouthCurveString = memoisePrimitive(compileMouthCurve)
const resolveMouthDynamics = memoisePrimitive(normaliseMouthDynamics)
const resolveMouthDynamicsOverride = memoisePrimitive(normaliseMouthDynamicsOverride)

/**
 * Monotone cubic (Fritsch–Carlson) interpolation: smooth between handles without overshooting.
 */
export const evaluateMouthCurve = (points: MouthCurveInput, t: number): number => {
	const { curve, tangents } =
		typeof points === "string" ? compileMouthCurveString(points) : compileMouthCurve(points)
	const x = clampPercent((Number(t) || 0) * 100)
	const n = curve.length
	let i = 0
	while (i < n - 2 && x > curve[i + 1]![0]) {
		i++
	}
	const [x0, y0] = curve[i]!
	const [x1, y1] = curve[i + 1]!
	const h = x1 - x0
	const s = (x - x0) / h
	const s2 = s * s
	const s3 = s2 * s
	const y =
		(2 * s3 - 3 * s2 + 1) * y0 +
		(s3 - 2 * s2 + s) * h * tangents[i]! +
		(-2 * s3 + 3 * s2) * y1 +
		(s3 - s2) * h * tangents[i + 1]!
	return Math.min(1, Math.max(0, y / 100))
}

export interface LipSensitivityOptions {
	lipRange?: number | string
	lipRangeOverride?: number | string
	mouthDynamics?: string | MouthCurvePoint[]
	mouthDynamicsOverride?: string | MouthCurvePoint[]
	mouthCutOff?: number
}

export function resolveLipSetting(options: LipSensitivityOptions, key: "mouthDynamics"): string
export function resolveLipSetting(options: LipSensitivityOptions, key: "lipRange"): number
export function resolveLipSetting(
	options: LipSensitivityOptions,
	key: "mouthDynamics" | "lipRange"
): string | number {
	if (key === "mouthDynamics") {
		const override = resolveMouthDynamicsOverride(options.mouthDynamicsOverride)
		return override === LIP_SENSITIVITY_INHERIT
			? resolveMouthDynamics(options.mouthDynamics)
			: override
	}
	const override = normaliseLipRangeOverride(options.lipRangeOverride)
	return override === LIP_SENSITIVITY_INHERIT ? normaliseLipRange(options.lipRange) : override
}

export const formatLipSetting = (
	key: "mouthGate" | "mouthDynamics" | "lipRange" | string,
	value: unknown
): string => {
	if (key === "mouthGate") {
		return `${normaliseMouthGate(value)}%`
	}
	if (key === "mouthDynamics") {
		return formatMouthDynamics(value)
	}
	const amount = normaliseLipRange(value)
	return amount === 0 ? "Short" : amount === 100 ? "Long" : `${amount}% long`
}

export const normaliseLipOptions = <T extends Record<string, unknown>>(options: T): T => {
	const result: Record<string, unknown> = { ...options }
	const normalisers: Record<string, (value: unknown) => unknown> = {
		lipRange: normaliseLipRange,
		lipRangeOverride: normaliseLipRangeOverride,
		mouthDynamics: normaliseMouthDynamics,
		mouthDynamicsOverride: normaliseMouthDynamicsOverride
	}
	for (const [key, normalise] of Object.entries(normalisers)) {
		if (Object.hasOwn(result, key)) {
			result[key] = normalise(result[key])
		}
	}
	return result as T
}

export const getLipCurvePosition = (
	opening: number,
	options: LipSensitivityOptions = {},
	rawOpening?: number
): number => {
	const range = resolveLipSetting(options, "lipRange") / 100
	const cutoff = Math.min(1, Math.max(0, Number(options.mouthCutOff) || 0))
	let start = (Math.acos(1 - cutoff) * 2) / Math.PI
	let source = opening
	if (typeof rawOpening === "number" && Number.isFinite(rawOpening)) {
		start = (Math.asin(Math.min(1, -Math.log2(1 - start) / 10)) * 2) / Math.PI
		source = rawOpening
	}
	const end = start + (1 - start) * (0.5 + range * 0.5)
	return Number.isFinite(source) ? Math.min(1, Math.max(0, (source - start) / (end - start || 1))) : 0
}

export const getLipVolume = (
	opening: number,
	options: LipSensitivityOptions = {},
	rawOpening?: number
): number => {
	const value = getLipCurvePosition(opening, options, rawOpening)
	return value <= 0 ? 0 : evaluateMouthCurve(resolveLipSetting(options, "mouthDynamics"), value)
}
