import { getMusicalDetailsFromEmoji } from "./emoji-to-music.js"
import type { EmojiHarmonyOptions, EmotionalNoteDescriptor } from "./emoji-to-music.js"

export const STATE_INSTRUMENT_SILENT = "instrument-not-playing"
export const STATE_INSTRUMENT_ATTACK = "instrument-attack"
export const STATE_INSTRUMENT_SUSTAIN = "instrument-sustain"
export const STATE_INSTRUMENT_PITCH_BEND = "instrument-pitchbend"
export const STATE_INSTRUMENT_DECAY = "instrument-decay"
export const STATE_INSTRUMENT_RELEASE = "instrument-release"

export type PerformanceNote = number | EmotionalNoteDescriptor

export interface PerformanceEvent {
	type:
		| "noteOn"
		| "noteOff"
		| "retrigger"
		| "chordOn"
		| "chordOff"
		| "chordRetrigger"
		| "allNotesOff"
		| "pitchBend"
		| "controlChange"
		| "instrumentRequest"
		| "parameterChange"
		| string
	source: string
	performer: number
	channel: number
	time: number
	velocity?: number
	note?: number
	notes?: PerformanceNote[]
	controller?: number
	value?: number
	previous?: boolean
	[key: string]: unknown
}

export interface PerformablePerson {
	id?: string
	playerNumber?: number
	options?: EmojiHarmonyOptions & { channel?: number }
	noteVelocity: number
	noteNumber: number
	lastNoteNumber: number
	state: string
	singing?: boolean
	playingEmoticon?: string
	activeChordEmoticon?: string
	isStrumInputMode?: boolean
	frameInputEvents?: Partial<PerformanceEvent>[]
	activeStrumNotes?: PerformanceNote[]
	activeNotes: Map<number, PerformanceNote[]>
}

/** Musical decisions only. Events use normalized velocity and monotonic milliseconds. */
export const planPersonPerformance = (
	person: PerformablePerson,
	{ chord = false, repeat = false, time = 0 }: { chord?: boolean; repeat?: boolean; time?: number } = {}
): { events: PerformanceEvent[]; notes: PerformanceNote[] } => {
	const events: PerformanceEvent[] = []
	const base = {
		source: person.id ?? `person-${person.playerNumber ?? 0}`,
		performer: person.playerNumber ?? 0,
		channel: person.options?.channel ?? 1,
		time,
		velocity: person.noteVelocity
	}
	const add = (type: PerformanceEvent["type"], data: Partial<PerformanceEvent> = {}) => {
		events.push({ ...base, type, ...data })
	}

	if (person.isStrumInputMode) {
		const inputEvents = Array.isArray(person.frameInputEvents) ? person.frameInputEvents : []
		for (const inputEvent of inputEvents) {
			events.push({
				...base,
				type: inputEvent.type ?? "noteOn",
				...inputEvent,
				velocity: inputEvent.velocity ?? base.velocity,
				time: inputEvent.time ?? base.time
			})
		}
		const notes = Array.isArray(person.activeStrumNotes)
			? person.activeStrumNotes
			: Array.from(person.activeNotes?.values?.() ?? []).flat()
		return { events, notes }
	}

	const changed =
		chord &&
		person.activeChordEmoticon !== undefined &&
		person.activeChordEmoticon !== person.playingEmoticon
	const refresh =
		changed &&
		(person.state === STATE_INSTRUMENT_SUSTAIN || person.state === STATE_INSTRUMENT_PITCH_BEND)
	let notes: PerformanceNote[] = person.activeNotes.get(person.noteNumber) ?? []

	switch (refresh ? STATE_INSTRUMENT_ATTACK : person.state) {
		case STATE_INSTRUMENT_ATTACK: {
			if (chord) {
				const allValues = Array.from(person.activeNotes.values())
				const previousChord =
					person.activeNotes.get(person.lastNoteNumber) ??
					allValues[allValues.length - 1] ??
					[]
				notes = getMusicalDetailsFromEmoji(
					person.noteNumber,
					person.playingEmoticon ?? "😐",
					true,
					{ ...person.options, previousChord }
				).map((note) => ({ ...note }))
				add("allNotesOff")
				add("chordOn", { notes })
				person.activeNotes.clear()
				person.activeChordEmoticon = person.playingEmoticon
			} else {
				if (person.lastNoteNumber >= 0) {
					add("noteOff", { note: person.lastNoteNumber, velocity: 1, previous: true })
				}
				notes = [person.noteNumber]
				add("noteOn", { note: person.noteNumber })
				person.activeNotes.clear()
			}
			person.activeNotes.set(person.noteNumber, notes)
			break
		}
		case STATE_INSTRUMENT_SUSTAIN:
		case STATE_INSTRUMENT_PITCH_BEND:
			if (notes.length && repeat && person.singing && person.noteVelocity > 0) {
				add(
					chord ? "chordRetrigger" : "retrigger",
					chord ? { notes } : { note: person.noteNumber }
				)
			}
			break
		case STATE_INSTRUMENT_DECAY:
		case STATE_INSTRUMENT_RELEASE:
			break
		default:
			if (notes.length) {
				person.activeNotes.delete(person.noteNumber)
				add(chord ? "chordOff" : "noteOff", chord ? { notes } : { note: person.noteNumber })
			}
	}

	return { events, notes }
}

/** Expand grouped chord intent for hosts whose inputs accept individual notes. */
export const expandMusicEvent = (event: PerformanceEvent): PerformanceEvent[] => {
	if (event.type !== "chordOn" && event.type !== "chordOff" && event.type !== "chordRetrigger") {
		return [event]
	}
	const type =
		event.type === "chordOff"
			? "noteOff"
			: event.type === "chordRetrigger"
				? "retrigger"
				: "noteOn"
	return (event.notes ?? []).map((value) => ({
		...event,
		type,
		notes: undefined,
		note: typeof value === "number" ? value : value.noteNumber
	}))
}
