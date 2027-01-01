export const HARMONY_MODE_EXPRESSION = "expression"
export const HARMONY_MODE_GLOBAL_KEY = "global-key"

export const DEFAULT_CHORD_VOICE_COUNT = 3
export const MAX_CHORD_VOICE_COUNT = 5

const NOTE_LETTERS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const
const FRIENDLY_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"] as const

export interface EmotionalNoteDescriptor {
	readonly noteNumber: number
	readonly noteName: string
	readonly friendlyName: string
	readonly pitchClass: number
	readonly octave: number
	readonly frequency: number
}

const buildMidiNoteTable = (): readonly EmotionalNoteDescriptor[] =>
	Object.freeze(
		Array.from({ length: 128 }, (_, noteNumber) => {
			const pitchClass = noteNumber % 12
			const octave = Math.floor(noteNumber / 12) - 1
			const noteName = `${NOTE_LETTERS[pitchClass]!}${octave}`
			const friendlyName = `${FRIENDLY_NAMES[pitchClass]!}${octave}`
			const frequency = 440 * 2 ** ((noteNumber - 69) / 12)
			return Object.freeze({
				noteNumber,
				noteName,
				friendlyName,
				pitchClass,
				octave,
				frequency
			})
		})
	)

export const MIDI_NOTE_TABLE = buildMidiNoteTable()

export const EMOJI_SCALE_LIBRARY: Readonly<Record<string, readonly number[]>> = Object.freeze({
	CHROMATIC_SCALE: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
	MAJOR_SCALE: [0, 2, 4, 5, 7, 9, 11],
	NATURAL_MINOR_SCALE: [0, 2, 3, 5, 7, 8, 10],
	HARMONIC_MINOR_SCALE: [0, 2, 3, 5, 7, 8, 11],
	MELODIC_MINOR_SCALE: [0, 2, 3, 5, 7, 9, 11],
	DORIAN_SCALE: [0, 2, 3, 5, 7, 9, 10],
	PHRYGIAN_SCALE: [0, 1, 3, 5, 7, 8, 10],
	LYDIAN_SCALE: [0, 2, 4, 6, 7, 9, 11],
	MIXOLYDIAN_SCALE: [0, 2, 4, 5, 7, 9, 10],
	LOCRIAN_SCALE: [0, 1, 3, 5, 6, 8, 10],
	PENTATONIC_MAJOR_SCALE: [0, 2, 4, 7, 9],
	PENTATONIC_MINOR_SCALE: [0, 3, 5, 7, 10],
	BLUES_SCALE: [0, 3, 5, 6, 7, 10],
	WHOLE_TONE_SCALE: [0, 2, 4, 6, 8, 10]
})

const VOICINGS = Object.freeze({
	major: [0, 4, 7],
	minor: [0, 3, 7],
	suspended: [0, 5, 7],
	suspended2: [0, 2, 7],
	diminished: [0, 3, 6],
	augmented: [0, 4, 8],
	major6: [0, 4, 7, 9],
	minor6: [0, 3, 7, 9],
	major7: [0, 4, 7, 11],
	minor7: [0, 3, 7, 10],
	dominant7: [0, 4, 7, 10],
	minorMajor7: [0, 3, 7, 11],
	diminished7: [0, 3, 6, 9],
	halfDiminished: [0, 3, 6, 10],
	suspended7: [0, 5, 7, 10],
	major9: [0, 4, 7, 11, 14],
	minor9: [0, 3, 7, 10, 14],
	dominant9: [0, 4, 7, 10, 14],
	sixth9: [0, 4, 7, 9, 14],
	radiantMajor11: [0, 4, 7, 11, 14, 18],
	ecstaticMajor13: [0, 4, 7, 11, 14, 18, 21],
	weepingMinor11: [0, 3, 7, 10, 14, 17],
	desolateMinorMajor13: [0, 3, 7, 11, 14, 17, 21]
} as const)

export interface EmotionalChordProfile {
	readonly title: string
	readonly intervals: readonly number[]
	readonly candidateIntervals: readonly number[]
}

const emotionalProfile = (title: string, intervals: readonly number[]): EmotionalChordProfile =>
	Object.freeze({ title, intervals, candidateIntervals: intervals })

export const CHORD_EMOTIONAL_PROFILES = Object.freeze({
	rest: emotionalProfile("still / neutral", [0]),
	openFifth: emotionalProfile("open / grounded", [0, 7]),
	brightResolved: emotionalProfile("bright / resolved", VOICINGS.major),
	warmNostalgic: emotionalProfile("warm / nostalgic", VOICINGS.major6),
	refinedMysterious: emotionalProfile("refined / slightly mysterious", VOICINGS.major7),
	openOptimistic: emotionalProfile("open / optimistic", VOICINGS.sixth9),
	joyfulExpansive: emotionalProfile("joyful / expansive", VOICINGS.major9),
	radiantExuberant: emotionalProfile("radiant / exuberant", VOICINGS.radiantMajor11),
	ecstaticOpen: emotionalProfile("ecstatic / maximally open", VOICINGS.ecstaticMajor13),
	darkIntrospective: emotionalProfile("dark / introspective", VOICINGS.minor),
	tenderBittersweet: emotionalProfile("tender / bittersweet", VOICINGS.minor6),
	soulfulDeep: emotionalProfile("soulful / emotionally deep", VOICINGS.minor7),
	lushIntrospective: emotionalProfile("lush / introspective", VOICINGS.minor9),
	hauntingIntense: emotionalProfile("haunting / intense", VOICINGS.minorMajor7),
	weepingVulnerable: emotionalProfile("weeping / vulnerable", VOICINGS.weepingMinor11),
	desolateAnguished: emotionalProfile("desolate / anguished", VOICINGS.desolateMinorMajor13),
	openUnresolved: emotionalProfile("open / unresolved", VOICINGS.suspended),
	airyUncertain: emotionalProfile("airy / uncertain", VOICINGS.suspended2),
	dissonantDemanding: emotionalProfile("dissonant / demanding resolution", VOICINGS.suspended7),
	dramaticUnsettling: emotionalProfile("dramatic / unsettling", VOICINGS.diminished),
	anxiousUnresolved: emotionalProfile("anxious / unresolved", VOICINGS.diminished7),
	shadowyUnstable: emotionalProfile("shadowy / unstable", VOICINGS.halfDiminished),
	strongPull: emotionalProfile("strong pull / resolution-seeking", VOICINGS.dominant7),
	colourfulUrgent: emotionalProfile("colourful / urgent", VOICINGS.dominant9),
	brightUnsettled: emotionalProfile("bright / unsettled", VOICINGS.augmented),
	lydianGlow: emotionalProfile("luminous / expectant", [0, 4, 6, 7]),
	phrygian: emotionalProfile("dark / confrontational", [0, 1, 3, 7]),
	question: emotionalProfile("uncertain / questioning", [0, 1, 5]),
	cluster: emotionalProfile("compressed / nervous", [0, 1, 2]),
	wideCluster: emotionalProfile("anxious / spacious", [0, 1, 7, 10]),
	tritone: emotionalProfile("suspicious / unstable", [0, 6, 7]),
	alarm: emotionalProfile("urgent / highly dissonant", [0, 1, 6, 13]),
	wholeTone: emotionalProfile("floating / surreal", [0, 2, 4, 6]),
	dream: emotionalProfile("soft / ambiguous", [0, 4, 10]),
	sleep: emotionalProfile("calm / hollow", [0, 7, 12]),
	hollow: emotionalProfile("empty / neutral", [0, 7]),
	lowHollow: emotionalProfile("subdued / unresolved", [0, 5]),
	blues: emotionalProfile("gritty / expressive", [0, 3, 6, 7]),
	comic: emotionalProfile("buoyant / awkward", [0, 2, 7, 9]),
	alien: emotionalProfile("strange / unsettled", [0, 1, 5, 10]),
	coolHeart: emotionalProfile("tender / distant", [0, 5, 7, 10]),
	darkHeart: emotionalProfile("sombre / unresolved", [0, 1, 5, 7])
})

const P = CHORD_EMOTIONAL_PROFILES

export const EMOJI_INTERVAL_CHOICES = new Map<string, readonly EmotionalChordProfile[]>([
	["😐", [P.brightResolved, P.refinedMysterious]],
	["😑", [P.rest]],
	["😉", [P.warmNostalgic, P.soulfulDeep]],
	["🫤", [P.question, P.airyUncertain]],
	["🙄", [P.dissonantDemanding, P.openUnresolved, P.airyUncertain]],
	["🙂", [P.brightResolved, P.warmNostalgic, P.refinedMysterious]],
	["😊", [P.warmNostalgic, P.brightResolved, P.refinedMysterious]],
	["😀", [P.refinedMysterious, P.warmNostalgic, P.brightResolved]],
	["😃", [P.joyfulExpansive, P.openOptimistic, P.refinedMysterious]],
	["😆", [P.radiantExuberant, P.joyfulExpansive, P.openOptimistic]],
	["😁", [P.ecstaticOpen, P.radiantExuberant, P.joyfulExpansive]],
	["😄", [P.openOptimistic, P.joyfulExpansive, P.warmNostalgic]],
	["😯", [P.darkIntrospective, P.soulfulDeep]],
	["😮", [P.hauntingIntense, P.soulfulDeep, P.lushIntrospective]],
	["😩", [P.desolateAnguished, P.weepingVulnerable, P.hauntingIntense]],
	["😲", [P.lydianGlow, P.refinedMysterious]],
	["😬", [P.phrygian, P.darkIntrospective]],
	["🤪", [P.comic, P.brightResolved]],
	["😗", [P.lydianGlow, P.refinedMysterious]],
	["😙", [P.dream, P.refinedMysterious]],
	["😚", [P.lydianGlow, P.refinedMysterious]],
	["😏", [P.tritone, P.strongPull]],
	["😒", [P.strongPull, P.colourfulUrgent]],
	["🤨", [P.question, P.airyUncertain]],
	["😕", [P.phrygian, P.darkIntrospective]],
	["😟", [P.darkIntrospective, P.tenderBittersweet, P.soulfulDeep]],
	["☹️", [P.tenderBittersweet, P.darkIntrospective, P.soulfulDeep]],
	["😞", [P.soulfulDeep, P.tenderBittersweet, P.darkIntrospective]],
	["😠", [P.dramaticUnsettling, P.anxiousUnresolved]],
	["😵‍💫", [P.wholeTone, P.brightUnsettled]],
	["🫨", [P.alarm, P.anxiousUnresolved]],
	["😭", [P.weepingVulnerable, P.lushIntrospective, P.soulfulDeep]],
	["😘", [P.lydianGlow, P.refinedMysterious]],
	["🥰", [P.openOptimistic, P.warmNostalgic]],
	["😍", [P.openOptimistic, P.warmNostalgic]],
	["🤩", [P.openOptimistic, P.brightResolved]],
	["🥳", [P.openOptimistic, P.brightResolved]],
	["😛", [P.comic, P.brightResolved]],
	["😜", [P.strongPull, P.colourfulUrgent]],
	["😝", [P.blues, P.strongPull]],
	["😱", [P.alarm, P.anxiousUnresolved]],
	["🤬", [P.anxiousUnresolved, P.dramaticUnsettling, P.shadowyUnstable]],
	["🥺", [P.soulfulDeep, P.tenderBittersweet]],
	["😰", [P.anxiousUnresolved, P.shadowyUnstable, P.dramaticUnsettling]],
	["😨", [P.phrygian, P.darkIntrospective]],
	["😳", [P.dissonantDemanding, P.openUnresolved, P.airyUncertain]],
	["🤯", [P.wholeTone, P.brightUnsettled]],
	["😴", [P.sleep, P.openFifth]],
	["👽", [P.alien]],
	["🤖", [P.refinedMysterious]]
])

export const EMOJI_CHORD_VOICE_COUNTS = new Map<string, number>([
	["😑", 1],
	["🙄", 4],
	["😃", 4],
	["😆", 4],
	["😄", 4],
	["🥹", 4],
	["😭", 4],
	["😮", 4],
	["😳", 4],
	["😰", 4],
	["😦", 4],
	["🥺", 4],
	["😁", 5],
	["😩", 5],
	["🤬", 5],
	["😱", 5],
	["🤯", 5]
])

const normaliseVoiceCount = (voiceCount?: number): number =>
	Math.min(
		Math.max(Math.round(Number(voiceCount)) || DEFAULT_CHORD_VOICE_COUNT, 1),
		MAX_CHORD_VOICE_COUNT
	)

export const getVoiceCountForEmoji = (emoji: string): number =>
	normaliseVoiceCount(EMOJI_CHORD_VOICE_COUNTS.get(emoji) ?? DEFAULT_CHORD_VOICE_COUNT)

export const getEmotionalProfileChoicesForEmoji = (
	emoji: string
): readonly EmotionalChordProfile[] => EMOJI_INTERVAL_CHOICES.get(emoji) ?? []

export const getIntervalChoicesForEmoji = (emoji: string): readonly (readonly number[])[] =>
	getEmotionalProfileChoicesForEmoji(emoji).map((profile) => profile.candidateIntervals)

export const getPrimaryIntervalsForEmoji = (emoji: string): readonly number[] =>
	getIntervalChoicesForEmoji(emoji)[0] ?? VOICINGS.major

export const selectEmotionalProfileForEmoji = (
	_tonic: number,
	emoji: string
): EmotionalChordProfile | null => getEmotionalProfileChoicesForEmoji(emoji)[0] ?? null

export const selectIntervalsForEmoji = (tonic: number, emoji: string): readonly number[] | null =>
	selectEmotionalProfileForEmoji(tonic, emoji)?.candidateIntervals ?? null

export const getChordQualityForEmoji = (emoji: string, tonic = 60): string | null => {
	const selected = selectEmotionalProfileForEmoji(tonic, emoji)
	if (!selected) {
		return null
	}
	const entry = Object.entries(VOICINGS).find(([, ivs]) => ivs === selected.candidateIntervals)
	return entry?.[0] ?? null
}

const prioritiseColourIntervals = (
	intervals: readonly number[],
	voiceCount: number
): readonly number[] =>
	intervals.length <= voiceCount || voiceCount <= 2
		? intervals
		: [
				...intervals.slice(0, 2),
				...intervals.slice(-(voiceCount - 2)),
				...intervals.slice(2, intervals.length - (voiceCount - 2))
			]

const getNearestPitchClass = (
	pitchClass: number,
	allowedPitchClasses: readonly number[]
): number => {
	let best = allowedPitchClasses[0] ?? 0
	let bestDistance = Number.MAX_VALUE
	for (const allowed of allowedPitchClasses) {
		const up = (allowed - pitchClass + 12) % 12
		const down = (pitchClass - allowed + 12) % 12
		const distance = Math.min(up, down)
		if (distance < bestDistance) {
			bestDistance = distance
			best = allowed
		}
	}
	return best
}

const getNearestMidiNote = (noteNumber: number, pitchClass: number): number => {
	const currentPitchClass = ((noteNumber % 12) + 12) % 12
	const up = (pitchClass - currentPitchClass + 12) % 12
	const down = (currentPitchClass - pitchClass + 12) % 12
	return up < down ? noteNumber + up : noteNumber - down
}

const getMidiNoteAtOrAbove = (noteNumber: number, pitchClass: number): number => {
	const currentPitchClass = ((noteNumber % 12) + 12) % 12
	return noteNumber + ((pitchClass - currentPitchClass + 12) % 12)
}

const resolveScaleFormula = (scale: string | readonly number[] = "MAJOR_SCALE"): readonly number[] => {
	if (Array.isArray(scale)) {
		return scale
	}
	return EMOJI_SCALE_LIBRARY[String(scale)] ?? EMOJI_SCALE_LIBRARY.MAJOR_SCALE!
}

const resolveKeyPitchClass = (key: number | string = 0): number => {
	if (typeof key === "number" && Number.isFinite(key)) {
		return ((Math.round(key) % 12) + 12) % 12
	}
	const keyMap: Record<string, number> = {
		C: 0,
		"C#": 1,
		Db: 1,
		D: 2,
		"D#": 3,
		Eb: 3,
		E: 4,
		F: 5,
		"F#": 6,
		Gb: 6,
		G: 7,
		"G#": 8,
		Ab: 8,
		A: 9,
		"A#": 10,
		Bb: 10,
		B: 11
	}
	return keyMap[String(key).trim()] ?? 0
}

export const getDiatonicChordInKey = (
	tonic: number,
	key: number | string = 0,
	scale: string | readonly number[] = "MAJOR_SCALE",
	degreeOffsets: readonly number[] = [0, 2, 4]
): EmotionalNoteDescriptor[] => {
	const keyRoot = resolveKeyPitchClass(key)
	const formula = resolveScaleFormula(scale)
	const pitchClasses = formula.map((interval) => (keyRoot + interval) % 12)
	const rootPitchClass = getNearestPitchClass(((tonic % 12) + 12) % 12, pitchClasses)
	const rootNote = getNearestMidiNote(tonic, rootPitchClass)
	const rootDegree = pitchClasses.indexOf(rootPitchClass)

	const notes: EmotionalNoteDescriptor[] = []
	for (const degreeOffset of degreeOffsets) {
		const targetDegree = rootDegree + degreeOffset
		const pitchClass = pitchClasses[targetDegree % pitchClasses.length]!
		const octaveOffset = Math.floor(degreeOffset / pitchClasses.length) * 12
		const noteNumber = getMidiNoteAtOrAbove(rootNote, pitchClass) + octaveOffset
		const note = MIDI_NOTE_TABLE[noteNumber]
		if (note) {
			notes.push(note)
		}
	}
	return notes
}

export function getChordFromIntervalsInKey(
	tonic: number,
	key: number | string = 0,
	scale: string | readonly number[] = "MAJOR_SCALE",
	intervals: readonly number[] = VOICINGS.major,
	voiceCount = DEFAULT_CHORD_VOICE_COUNT
): EmotionalNoteDescriptor[] {
	const keyRoot = resolveKeyPitchClass(key)
	const formula = resolveScaleFormula(scale)
	const pitchClasses = formula.map((interval) => (keyRoot + interval) % 12)
	const rootPitchClass = getNearestPitchClass(((tonic % 12) + 12) % 12, pitchClasses)
	const rootNote = getNearestMidiNote(tonic, rootPitchClass)
	const allowed = new Set(pitchClasses)
	const targetVoiceCount = normaliseVoiceCount(voiceCount)
	const selectedNotes: EmotionalNoteDescriptor[] = []
	const selectedNoteNumbers = new Set<number>()

	for (const interval of prioritiseColourIntervals(intervals, targetVoiceCount)) {
		const desiredNote = rootNote + interval
		const desiredPitchClass = ((desiredNote % 12) + 12) % 12
		const note = MIDI_NOTE_TABLE[desiredNote]
		if (!allowed.has(desiredPitchClass) || !note || selectedNoteNumbers.has(desiredNote)) {
			continue
		}
		selectedNotes.push(note)
		selectedNoteNumbers.add(desiredNote)
		if (selectedNotes.length === targetVoiceCount) {
			return selectedNotes.sort((a, b) => a.noteNumber - b.noteNumber)
		}
	}

	const degreeOffsets = Array.from({ length: targetVoiceCount }, (_, i) => i * 2)
	for (const note of getDiatonicChordInKey(tonic, key, scale, degreeOffsets)) {
		if (!selectedNoteNumbers.has(note.noteNumber)) {
			selectedNotes.push(note)
			selectedNoteNumbers.add(note.noteNumber)
		}
		if (selectedNotes.length === targetVoiceCount) {
			break
		}
	}

	return selectedNotes
		.sort((a, b) => a.noteNumber - b.noteNumber)
		.slice(0, targetVoiceCount)
}

export interface EmojiHarmonyOptions {
	harmonyMode?: string
	tonic?: number | string
	keyScale?: string | readonly number[]
	previousChord?: readonly (number | EmotionalNoteDescriptor)[]
}

export const getMusicalDetailsFromEmoji = (
	tonic: number,
	emoji: string,
	_includeTonic = true,
	harmonyOptions: EmojiHarmonyOptions = {}
): EmotionalNoteDescriptor[] => {
	const selectedProfile = selectEmotionalProfileForEmoji(tonic, emoji)
	const voiceCount = getVoiceCountForEmoji(emoji)
	const intervals = selectedProfile?.candidateIntervals ?? VOICINGS.major

	if (harmonyOptions.harmonyMode === HARMONY_MODE_GLOBAL_KEY) {
		return getChordFromIntervalsInKey(
			tonic,
			harmonyOptions.tonic ?? 0,
			harmonyOptions.keyScale ?? "MAJOR_SCALE",
			intervals,
			voiceCount
		)
	}

	const completionIntervals = [
		...prioritiseColourIntervals(intervals, voiceCount),
		...VOICINGS.major,
		12,
		16,
		19,
		24
	]
	const selectedIntervals = [...new Set(completionIntervals)]
		.slice(0, voiceCount)
		.sort((a, b) => a - b)

	const notes: EmotionalNoteDescriptor[] = []
	for (const interval of selectedIntervals) {
		const note = MIDI_NOTE_TABLE[tonic + interval]
		if (note) {
			notes.push(note)
		}
	}
	return notes
}
