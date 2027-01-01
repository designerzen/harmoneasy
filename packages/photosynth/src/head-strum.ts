import { clamp } from "./prediction.js"
import { getMusicalDetailsFromEmoji, MIDI_NOTE_TABLE } from "./emoji-to-music.js"
import type { EmojiHarmonyOptions } from "./emoji-to-music.js"
import {
	normaliseHeadPitchForRange,
	normaliseHeadRollForRange,
	normaliseHeadYawForRange,
	resolveHeadNoteRangeDegrees,
	resolveHeadVerticalRangeDegrees
} from "./head-range.js"

export const STRUM_STRING_COUNT_AUTO = "auto"
export const MIN_STRUM_STRINGS = 6
export const MAX_STRUM_STRINGS = 12
export const DEFAULT_STRUM_STRINGS = STRUM_STRING_COUNT_AUTO

export const DEFAULT_STRUM_ROOT_CONTROLLER = "tonic"
export const STRUM_ROOT_CONTROLLER_OPTIONS = Object.freeze([
	Object.freeze(["tonic", "Fixed key"] as const),
	Object.freeze(["roll", "Head tilt (roll)"] as const),
	Object.freeze(["yaw", "Head turn (pan)"] as const),
	Object.freeze(["eyesHorizontal", "Eye position (left/right)"] as const),
	Object.freeze(["eyebrows", "Eyebrows"] as const)
])

const STRUM_ROOT_CONTROLLER_VALUES = new Set<string>(
	STRUM_ROOT_CONTROLLER_OPTIONS.map(([value]) => value)
)

export const STRUM_STRING_OPTIONS = Object.freeze([
	Object.freeze([STRUM_STRING_COUNT_AUTO, "Auto (match voices, 6–12)"] as const),
	...Array.from({ length: MAX_STRUM_STRINGS - MIN_STRUM_STRINGS + 1 }, (_, offset) => {
		const count = MIN_STRUM_STRINGS + offset
		return Object.freeze([count, `${count} strings`] as const)
	})
])

const STRUM_CROSS_HYSTERESIS = 0.14
const STRUM_COOLDOWN_MS = 55
const STRUM_MIN_VELOCITY_RATIO = 0.32
const STRUM_SPEED_VELOCITY_GAIN = 0.16
const STRUM_PLUCK_DECAY_MS = 380

export interface StrumStringDescriptor {
	index: number
	noteNumber: number
	noteName: string
	friendlyName: string
}

export interface StrumPluck {
	stringIndex: number
	noteNumber: number
	noteName: string
	friendlyName: string
	velocity: number
	direction: number
	time: number
}

export interface StrumMusicEvent {
	type: "noteOn" | "retrigger"
	note: number
	noteName: string
	velocity: number
	voiceIndex: number
	stringIndex: number
	direction: number
	time: number
}

export interface HeadStrumState {
	previousCursor: number | null
	cursor: number
	activeStringIndex: number
	lastDirection: number
	lastTime: number | null
	lastPluckedAt: Map<number, number>
	ringingNotes: Map<number, number>
	pendingPlucks: StrumPluck[]
	strings: StrumStringDescriptor[]
	rootNoteNumber: number
}

export interface HeadStrumOptions extends EmojiHarmonyOptions {
	octaveLow?: number
	octaveHigh?: number
	strumStrings?: string | number
	strumRootController?: string
	strumQuantise?: boolean
	headNoteRangeDegrees?: number
	headNoteRangeOverride?: number | string
	headVerticalRangeDegrees?: number
	headVerticalRangeOverride?: number | string
	headVerticalOffsetDegrees?: number
	maximumAmplitude?: number
}

export const normaliseStrumRootController = (value?: string): string =>
	value && STRUM_ROOT_CONTROLLER_VALUES.has(value) ? value : DEFAULT_STRUM_ROOT_CONTROLLER

export const normaliseStrumStringsOption = (value?: unknown): "auto" | number => {
	if (
		value === undefined ||
		value === null ||
		value === "" ||
		value === STRUM_STRING_COUNT_AUTO
	) {
		return STRUM_STRING_COUNT_AUTO
	}
	const parsed = Number.parseInt(String(value), 10)
	if (!Number.isFinite(parsed)) {
		return STRUM_STRING_COUNT_AUTO
	}
	return clamp(parsed, MIN_STRUM_STRINGS, MAX_STRUM_STRINGS)
}

export const resolveStrumStringCount = (
	optionValue: unknown = STRUM_STRING_COUNT_AUTO,
	voiceCount = 3
): number => {
	const normalised = normaliseStrumStringsOption(optionValue)
	if (normalised !== STRUM_STRING_COUNT_AUTO) {
		return normalised
	}
	const safeVoices =
		Number.isFinite(Number(voiceCount)) && Number(voiceCount) > 0 ? Number(voiceCount) : 3
	return clamp(Math.round(safeVoices * 2), MIN_STRUM_STRINGS, MAX_STRUM_STRINGS)
}

export const createHeadStrumState = (): HeadStrumState => ({
	previousCursor: null,
	cursor: 0.5,
	activeStringIndex: -1,
	lastDirection: 0,
	lastTime: null,
	lastPluckedAt: new Map(),
	ringingNotes: new Map(),
	pendingPlucks: [],
	strings: [],
	rootNoteNumber: 60
})

export const resetHeadStrumState = (state?: HeadStrumState | null): HeadStrumState => {
	if (!state) {
		return createHeadStrumState()
	}
	state.previousCursor = null
	state.cursor = 0.5
	state.activeStringIndex = -1
	state.lastDirection = 0
	state.lastTime = null
	state.lastPluckedAt.clear()
	state.ringingNotes.clear()
	state.pendingPlucks.length = 0
	return state
}

interface StrumPredictionLike {
	roll?: number
	pitch?: number
	yaw?: number
	headRollRadians?: number
	headYawRadians?: number
	eyesHorizontal?: number
	eyeDirection?: number
	eyebrows?: number
}

const readRootControllerAxis = (
	prediction: StrumPredictionLike = {},
	controller = DEFAULT_STRUM_ROOT_CONTROLLER,
	options: HeadStrumOptions = {}
): number => {
	switch (controller) {
		case "roll":
			return normaliseHeadRollForRange(
				{ roll: prediction.roll ?? 0, headRollRadians: prediction.headRollRadians },
				resolveHeadNoteRangeDegrees(
					options.headNoteRangeDegrees,
					options.headNoteRangeOverride
				)
			)
		case "yaw":
			return normaliseHeadYawForRange(
				{ yaw: prediction.yaw ?? 0, headYawRadians: prediction.headYawRadians },
				resolveHeadNoteRangeDegrees(
					options.headNoteRangeDegrees,
					options.headNoteRangeOverride
				)
			)
		case "eyesHorizontal":
			return clamp(
				(Number(prediction.eyesHorizontal ?? prediction.eyeDirection) || 0) * 1.4,
				-1,
				1
			)
		case "eyebrows":
			return clamp(Number(prediction.eyebrows) || 0, -1, 1)
		default:
			return 0
	}
}

export const resolveStrumRootNoteNumber = ({
	prediction = {},
	options = {},
	midiRootNoteOverride = null
}: {
	prediction?: StrumPredictionLike
	options?: HeadStrumOptions
	midiRootNoteOverride?: number | null
} = {}): number => {
	if (typeof midiRootNoteOverride === "number" && Number.isFinite(midiRootNoteOverride)) {
		return clamp(Math.round(midiRootNoteOverride), 0, 127)
	}
	const lowOctave = Math.min(Number(options.octaveLow ?? 2), Number(options.octaveHigh ?? 6))
	const highOctave = Math.max(Number(options.octaveLow ?? 2), Number(options.octaveHigh ?? 6))
	const baseOctave = clamp(Math.floor((lowOctave + highOctave) * 0.5) - 1, 0, 7)
	const controller = normaliseStrumRootController(options.strumRootController)

	if (controller === "tonic") {
		const tonicPitchClass = ((Math.round(Number(options.tonic) || 0) % 12) + 12) % 12
		return clamp((baseOctave + 1) * 12 + tonicPitchClass, 0, 127)
	}

	const axis = readRootControllerAxis(prediction, controller, options)
	const percentage = clamp((axis + 1) * 0.5, 0, 1)
	const whiteScale = [0, 2, 4, 5, 7, 9, 11]
	const degree = whiteScale[Math.min(whiteScale.length - 1, Math.floor(percentage * whiteScale.length))]!
	return clamp((clamp(baseOctave, lowOctave, highOctave) + 1) * 12 + degree, 0, 127)
}

export const buildStrumStrings = ({
	rootNoteNumber = 48,
	emoticon = "😐",
	stringCount = MIN_STRUM_STRINGS,
	octaveLow = 2,
	octaveHigh = 6,
	options = {}
}: {
	rootNoteNumber?: number
	emoticon?: string
	stringCount?: number
	octaveLow?: number
	octaveHigh?: number
	options?: HeadStrumOptions
} = {}): StrumStringDescriptor[] => {
	const count = clamp(
		Math.round(Number(stringCount) || MIN_STRUM_STRINGS),
		MIN_STRUM_STRINGS,
		MAX_STRUM_STRINGS
	)
	const low = Math.min(Number(octaveLow ?? 2), Number(octaveHigh ?? 6))
	const high = Math.max(Number(octaveLow ?? 2), Number(octaveHigh ?? 6))
	const minMidi = clamp((low + 1) * 12, 0, 115)
	const maxMidi = clamp((high + 2) * 12 - 1, minMidi + 11, 127)
	const safeRoot = clamp(Math.round(Number(rootNoteNumber) || 48), minMidi, maxMidi)

	const rawChord = getMusicalDetailsFromEmoji(safeRoot, emoticon, true, options)
	const chordNoteNumbers = Array.from(
		new Set(rawChord.map((note) => note.noteNumber).filter(Number.isFinite))
	).sort((a, b) => a - b)

	const baseNotes = chordNoteNumbers.length
		? chordNoteNumbers
		: [safeRoot, safeRoot + 4, safeRoot + 7]
	const root = baseNotes[0]!
	const intervals =
		baseNotes.length > 1
			? Array.from(new Set(baseNotes.map((note) => (((note - root) % 12) + 12) % 12))).sort(
					(a, b) => a - b
				)
			: [0, 7]

	const estimatedOctaveSpan = Math.ceil(count / Math.max(intervals.length, 1))
	const maxStartMidi = Math.max(minMidi, maxMidi - estimatedOctaveSpan * 12)
	const startMidi = clamp(root, minMidi, maxStartMidi)

	const noteNumbers: number[] = []
	const seen = new Set<number>()
	for (let octaveOffset = 0; noteNumbers.length < count && octaveOffset <= 8; octaveOffset++) {
		for (const interval of intervals) {
			if (noteNumbers.length >= count) {
				break
			}
			const candidate = startMidi + octaveOffset * 12 + interval
			if (candidate < 0 || candidate > 127) {
				continue
			}
			if (candidate > maxMidi && noteNumbers.length >= MIN_STRUM_STRINGS) {
				continue
			}
			if (!seen.has(candidate)) {
				seen.add(candidate)
				noteNumbers.push(candidate)
			}
		}
	}

	for (let step = 1; noteNumbers.length < count && step <= 24; step++) {
		const higher = (noteNumbers[noteNumbers.length - 1] ?? startMidi) + 12
		if (higher <= 127 && !seen.has(higher)) {
			seen.add(higher)
			noteNumbers.push(higher)
			continue
		}
		const lower = (noteNumbers[0] ?? startMidi) - 12
		if (lower >= 0 && !seen.has(lower)) {
			seen.add(lower)
			noteNumbers.unshift(lower)
		}
	}

	return noteNumbers
		.sort((a, b) => a - b)
		.slice(0, count)
		.map((noteNumber, index) => {
			const entry = MIDI_NOTE_TABLE[noteNumber]
			return {
				index,
				noteNumber,
				noteName: entry?.noteName ?? `C${Math.floor(noteNumber / 12) - 1}`,
				friendlyName: entry?.friendlyName ?? `C${Math.floor(noteNumber / 12) - 1}`
			}
		})
}

const computePluckVelocity = ({
	speed,
	maximumAmplitude = 0.6
}: {
	speed: number
	maximumAmplitude?: number
}): number => {
	const safeMax = Number.isFinite(Number(maximumAmplitude))
		? clamp(Number(maximumAmplitude), 0, 1)
		: 0.6
	const safeSpeed = Number.isFinite(speed) ? Math.abs(speed) : 0
	const intensity = clamp(
		STRUM_MIN_VELOCITY_RATIO + safeSpeed * STRUM_SPEED_VELOCITY_GAIN,
		STRUM_MIN_VELOCITY_RATIO,
		1
	)
	return clamp(intensity * safeMax, 0, 1)
}

export const buildHeadStrumHud = (state: HeadStrumState | null | undefined, time = 0) => {
	const strings = state?.strings ?? []
	const count = strings.length
	const cursor = clamp(Number(state?.cursor ?? 0.5), 0, 1)
	const activeIndex = state?.activeStringIndex ?? -1

	return {
		noteArc: { visible: false },
		sideRail: {
			kind: "strings" as const,
			cursor,
			activeIndex,
			direction: state?.lastDirection ?? 0,
			strings: strings.map((string) => {
				const lastPluckedAt = state?.lastPluckedAt?.get(string.index)
				const elapsed =
					typeof lastPluckedAt === "number" && Number.isFinite(lastPluckedAt)
						? Math.max(0, time - lastPluckedAt)
						: Infinity
				const energy =
					elapsed < STRUM_PLUCK_DECAY_MS ? 1 - elapsed / STRUM_PLUCK_DECAY_MS : 0
				return {
					index: string.index,
					noteNumber: string.noteNumber,
					noteName: string.noteName,
					friendlyName: string.friendlyName,
					active: string.index === activeIndex,
					ringing: state?.ringingNotes?.has(string.index) ?? false,
					energy
				}
			}),
			count
		}
	}
}

export const flushHeadStrumQueue = (
	state: HeadStrumState | null | undefined,
	time = 0
): { plucks: StrumPluck[]; events: StrumMusicEvent[] } => {
	if (!state?.pendingPlucks?.length) {
		return { plucks: [], events: [] }
	}
	const plucks = state.pendingPlucks.splice(0, state.pendingPlucks.length)
	const events: StrumMusicEvent[] = plucks.map((pluck) => {
		const alreadyRinging = state.ringingNotes.get(pluck.stringIndex) === pluck.noteNumber
		state.ringingNotes.set(pluck.stringIndex, pluck.noteNumber)
		state.lastPluckedAt.set(pluck.stringIndex, time)
		return {
			type: alreadyRinging ? "retrigger" : "noteOn",
			note: pluck.noteNumber,
			noteName: pluck.noteName,
			velocity: pluck.velocity,
			voiceIndex: pluck.stringIndex,
			stringIndex: pluck.stringIndex,
			direction: pluck.direction,
			time
		}
	})
	return { plucks, events }
}

export const evaluateHeadStrum = ({
	prediction = {},
	motion = null,
	emoticon = "😐",
	options = {},
	voiceCount = 3,
	midiRootNoteOverride = null,
	time = 0,
	state = createHeadStrumState(),
	quantiseActive = false
}: {
	prediction?: StrumPredictionLike
	motion?: { tracked?: boolean; pitch?: { speed?: number } } | null
	emoticon?: string
	options?: HeadStrumOptions
	voiceCount?: number
	midiRootNoteOverride?: number | null
	time?: number
	state?: HeadStrumState
	quantiseActive?: boolean
} = {}) => {
	const verticalRange = resolveHeadVerticalRangeDegrees(
		options.headVerticalRangeDegrees,
		options.headVerticalRangeOverride
	)
	const pitchAxis = normaliseHeadPitchForRange(
		{ pitch: prediction.pitch ?? 0 },
		verticalRange,
		options.headVerticalOffsetDegrees ?? 0
	)
	const cursor = clamp((pitchAxis + 1) * 0.5, 0, 1)

	const stringCount = resolveStrumStringCount(options.strumStrings, voiceCount)
	const rootNoteNumber = resolveStrumRootNoteNumber({
		prediction,
		options,
		midiRootNoteOverride
	})
	const strings = buildStrumStrings({
		rootNoteNumber,
		emoticon,
		stringCount,
		octaveLow: options.octaveLow ?? 2,
		octaveHigh: options.octaveHigh ?? 6,
		options
	})

	state.strings = strings
	state.rootNoteNumber = rootNoteNumber
	state.cursor = cursor

	const maxIndex = Math.max(0, strings.length - 1)
	const currentPos = cursor * maxIndex
	const activeStringIndex = strings.length ? clamp(Math.round(currentPos), 0, maxIndex) : -1
	state.activeStringIndex = activeStringIndex

	const previousCursor = state.previousCursor
	const dtSeconds =
		state.lastTime !== null && Number.isFinite(state.lastTime) && time > state.lastTime
			? (time - state.lastTime) / 1000
			: 0
	state.previousCursor = cursor
	state.lastTime = time

	const crossedIndices: number[] = []
	let direction = 0

	if (previousCursor !== null && strings.length > 0) {
		const prevPos = previousCursor * maxIndex
		const travel = currentPos - prevPos
		if (travel > 0) {
			direction = 1
			for (let index = 0; index < strings.length; index++) {
				const boundary = Math.min(maxIndex, index + STRUM_CROSS_HYSTERESIS)
				if (prevPos < boundary && currentPos >= boundary) {
					crossedIndices.push(index)
				}
			}
			if (
				prevPos < maxIndex - STRUM_CROSS_HYSTERESIS &&
				currentPos >= maxIndex - 0.02 &&
				!crossedIndices.includes(maxIndex)
			) {
				crossedIndices.push(maxIndex)
			}
		} else if (travel < 0) {
			direction = -1
			for (let index = strings.length - 1; index >= 0; index--) {
				const boundary = Math.max(0, index - STRUM_CROSS_HYSTERESIS)
				if (prevPos > boundary && currentPos <= boundary) {
					crossedIndices.push(index)
				}
			}
			if (
				prevPos > STRUM_CROSS_HYSTERESIS &&
				currentPos <= 0.02 &&
				!crossedIndices.includes(0)
			) {
				crossedIndices.push(0)
			}
		}
	}

	if (direction !== 0) {
		state.lastDirection = direction
	}

	const fallbackSpeed =
		dtSeconds > 0 ? (Math.abs(cursor - (previousCursor ?? cursor)) * 2) / dtSeconds : 0
	const pitchSpeed =
		motion?.tracked && typeof motion.pitch?.speed === "number" && Number.isFinite(motion.pitch.speed)
			? motion.pitch.speed
			: fallbackSpeed
	const velocity = computePluckVelocity({
		speed: pitchSpeed,
		maximumAmplitude: options.maximumAmplitude ?? 0.6
	})

	const plucks: StrumPluck[] = []
	for (const stringIndex of crossedIndices) {
		const lastPluckedAt = state.lastPluckedAt.get(stringIndex)
		if (
			typeof lastPluckedAt === "number" &&
			Number.isFinite(lastPluckedAt) &&
			time - lastPluckedAt < STRUM_COOLDOWN_MS
		) {
			continue
		}
		const string = strings[stringIndex]
		if (!string) {
			continue
		}
		plucks.push({
			stringIndex,
			noteNumber: string.noteNumber,
			noteName: string.noteName,
			friendlyName: string.friendlyName,
			velocity,
			direction,
			time
		})
	}

	const shouldQueue = Boolean(options.strumQuantise) && Boolean(quantiseActive)
	const events: StrumMusicEvent[] = []

	if (shouldQueue) {
		for (const pluck of plucks) {
			const existingIndex = state.pendingPlucks.findIndex(
				(item) => item.stringIndex === pluck.stringIndex
			)
			if (existingIndex >= 0) {
				state.pendingPlucks[existingIndex] = pluck
			} else {
				state.pendingPlucks.push(pluck)
			}
		}
	} else {
		for (const pluck of plucks) {
			const alreadyRinging = state.ringingNotes.get(pluck.stringIndex) === pluck.noteNumber
			state.ringingNotes.set(pluck.stringIndex, pluck.noteNumber)
			state.lastPluckedAt.set(pluck.stringIndex, time)
			events.push({
				type: alreadyRinging ? "retrigger" : "noteOn",
				note: pluck.noteNumber,
				noteName: pluck.noteName,
				velocity: pluck.velocity,
				voiceIndex: pluck.stringIndex,
				stringIndex: pluck.stringIndex,
				direction: pluck.direction,
				time
			})
		}
	}

	const activeString = strings[activeStringIndex] ?? strings[0]
	const lastPluck = plucks[plucks.length - 1] ?? null
	const focusString = lastPluck ? strings[lastPluck.stringIndex] : activeString
	const activeNoteNumbers = Array.from(new Set(state.ringingNotes.values())).filter(
		Number.isFinite
	)
	const previewNoteNumbers = strings.map((string) => string.noteNumber)

	return {
		strings,
		cursor,
		pitchAxis,
		activeStringIndex,
		direction,
		velocity,
		plucks,
		events,
		queuedCount: state.pendingPlucks.length,
		rootNoteNumber,
		focusString,
		activeNoteNumbers,
		previewNoteNumbers,
		hud: buildHeadStrumHud(state, time)
	}
}
