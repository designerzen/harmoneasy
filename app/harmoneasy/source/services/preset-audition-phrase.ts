import type { PresetSetup, PresetStep } from "audiobus/io/preset-library"
import { OUTPUT_DEFINITIONS } from "audiobus/io/output-definitions"
import * as INPUTS from "audiobus/io/inputs/input-types"
import * as OUTPUTS from "audiobus/io/outputs/output-types"
import {
	ID_ARPEGGIATOR,
	ID_CHORDIFIER,
	ID_ENSEMBLE,
	ID_MIDI_FILE_PLAYER
} from "audiobus/io/transformer-types"

/** One note of an audition. Times are in seconds from the start of the phrase. */
export interface AuditionNote {
	at: number
	length: number
	number: number
	velocity: number
}
export interface AuditionPhrase {
	notes: AuditionNote[]
	duration: number
}

type Device = PresetSetup["devices"][number]
type Chain = PresetSetup["chains"][number]

/** How long an audition aims to last: enough to judge a sound, short enough to compare several. */
const TARGET_SECONDS = 8
/** Output categories that show, send or record music rather than sounding it. */
const SILENT_CATEGORIES = new Set([
	"Debug",
	"Device",
	"Effects",
	"Haptic",
	"MIDI",
	"Monitoring",
	"Network",
	"Recording",
	"Visual",
	"Visualizer"
])
/** Filed under audio, but one records and the other needs a paid remote service. */
const SILENT_TYPES = new Set<string>([OUTPUTS.RECORDER, OUTPUTS.LYRIA])
/** Inputs that write their own music, so they are kept; the rest wait for a person. */
const SELF_PLAYING = new Set<string>([INPUTS.COMPOSER])
const DRUMS = new Set<string>([OUTPUTS.DRUM_KIT, OUTPUTS.TR808, OUTPUTS.HAND_PERCUSSION])
const LOW_STRINGS = new Set<string>([OUTPUTS.GUITAR, OUTPUTS.WAVEGUIDE])

/** C major from middle C: whatever order the keys are pressed in, they sound well together. */
const SCALE = ["C", "D", "E", "F", "G", "A", "B", "C"].map((name, index) => ({
	number: [60, 62, 64, 65, 67, 69, 71, 72][index],
	name
}))
const KIT = [
	{ number: 36, name: "Kick" },
	{ number: 38, name: "Snare" },
	{ number: 42, name: "Hat" },
	{ number: 46, name: "Open" },
	{ number: 39, name: "Clap" },
	{ number: 45, name: "Tom" },
	{ number: 49, name: "Crash" },
	{ number: 51, name: "Ride" }
]

const typeOf = ({ definition }: Device) => definition.type ?? ""
const isEffect = (device: Device) => OUTPUT_DEFINITIONS[typeOf(device)]?.category === "Effects"

const isSpeech = (device: Device) => typeOf(device) === OUTPUTS.SPEECH_SYNTHESIS

/** True for an output that makes sound here, rather than on screen or on another device. */
export function isAudible(device: Device): boolean {
	const { factory } = device.definition
	if (device.direction !== "output" || factory === "external" || factory === "keyboard-output") {
		return false
	}
	if (factory === "polyphonic" || factory === "instrument") {
		return true
	}
	const type = typeOf(device)
	return (
		!SILENT_TYPES.has(type) &&
		type !== "lyrics" &&
		!SILENT_CATEGORIES.has(OUTPUT_DEFINITIONS[type]?.category ?? "")
	)
}

/**
 * The parts of a preset that can be heard on their own: its instruments, their effects, the words
 * they sing, and any input that plays by itself. Inputs that need a person, a permission or a
 * cable are left out, as are screens, recorders and connections to other devices.
 * Undefined when nothing in the preset makes a sound.
 */
export function audibleSetup(setup: PresetSetup): PresetSetup | undefined {
	const kept = new Set(
		setup.devices
			.filter((device) =>
				device.direction === "input"
					? SELF_PLAYING.has(typeOf(device))
					: isAudible(device) || isEffect(device) || typeOf(device) === "lyrics"
			)
			.map(({ id }) => id)
	)
	const heard = new Set(setup.devices.filter(isAudible).map(({ id }) => id))
	const chains = setup.chains
		.filter(
			(chain) => chain.options.active !== false && chain.outputs.some((id) => heard.has(id))
		)
		.map((chain) => ({
			...chain,
			inputs: chain.inputs.filter((id) => kept.has(id)),
			outputs: chain.outputs.filter((id) => kept.has(id)),
			// Panels and key bindings belong to the workspace; an audition has neither.
			options: { name: chain.options.name, active: true }
		}))
	if (!chains.length) {
		return undefined
	}
	const used = new Set(chains.flatMap((chain) => [...chain.inputs, ...chain.outputs]))
	return {
		...setup,
		activeChainId: chains[0].id,
		devices: setup.devices.filter(({ id }) => used.has(id)),
		chains
	}
}

/** An ensemble without a song waits for its players to choose one, so it has nothing to play yet. */
export const needsSong = (steps: readonly PresetStep[]) =>
	steps.some(({ type, config }) => type === ID_ENSEMBLE && !config.midiFileUrl)

/** Why a setup has nothing to play, in words for the person asking, or "" when it can be heard. */
export function silentReason(setup: PresetSetup | undefined): string {
	const heard = setup && audibleSetup(setup)
	if (!heard) {
		return "This preset makes no sound of its own, so there is nothing to hear."
	}
	return heard.chains.some(({ steps }) => needsSong(steps))
		? "This preset plays a song you choose, so there is nothing to hear until you pick one."
		: ""
}

/** Notes to try a preset with: a scale, or the main parts of a kit when it holds only drums. */
export function auditionKeys(setup: PresetSetup): { number: number; name: string }[] {
	const sounds = setup.devices.filter(isAudible)
	if (sounds.length && sounds.every((device) => DRUMS.has(typeOf(device)))) {
		return sounds.some((device) => typeOf(device) === OUTPUTS.HAND_PERCUSSION)
			? KIT.map(({ number }, index) => ({ number, name: `Hit ${index + 1}` }))
			: KIT
	}
	return SCALE
}

/** Whether a chain reads its notes or words aloud. */
export const speaks = (chain: Chain, devices: Device[]) =>
	devices.some((device) => isSpeech(device) && chain.outputs.includes(device.id))

/** The setup without its speech outputs, for a caller that does the speaking itself. */
export function withoutSpeech(setup: PresetSetup): PresetSetup {
	const spoken = new Set(setup.devices.filter(isSpeech).map(({ id }) => id))
	return spoken.size
		? {
				...setup,
				devices: setup.devices.filter(({ id }) => !spoken.has(id)),
				chains: setup.chains.map((chain) => ({
					...chain,
					outputs: chain.outputs.filter((id) => !spoken.has(id))
				}))
			}
		: setup
}

/** The song a chain plays, if it is built around one. */
export function auditionSong(steps: readonly PresetStep[]) {
	const step = steps.find(
		({ type, config }) =>
			(type === ID_MIDI_FILE_PLAYER || type === ID_ENSEMBLE) &&
			config.enabled !== false &&
			config.midiFileUrl
	)
	return step
		? {
				url: String(step.config.midiFileUrl),
				/** An ensemble shares the song among players, so it is heard whole, not key by key. */
				whole: step.type === ID_ENSEMBLE,
				/** A file started by one key plays itself; otherwise each key plays the next note. */
				oneKey: step.type === ID_MIDI_FILE_PLAYER && step.config.playbackMode === "file",
				track: Number(step.config.trackIndex ?? -1)
			}
		: undefined
}

const spaced = (
	beats: number,
	spacing: number,
	pick: (index: number, beat: number) => number[],
	length = spacing * 0.9
) =>
	Array.from({ length: Math.ceil(beats / spacing) }, (_, index) => index * spacing).flatMap(
		(at, index) =>
			pick(index, at).map((number, voice) => ({
				at,
				length,
				number,
				velocity: (at % 4 === 0 ? 100 : 86) - voice * 4
			}))
	)

/**
 * What to play through a chain so that its character is heard: a groove for drums, broken chords
 * for a guitar, one held key per chord where the preset builds the harmony, a tune for the rest.
 */
export function auditionPhrase(chain: Chain, devices: Device[], bpm: number): AuditionPhrase {
	const beat = 60 / bpm
	// Whole bars of four, so a loop or an arpeggio is not cut off part-way.
	const beats = Math.max(8, Math.min(20, Math.round(TARGET_SECONDS / beat / 4) * 4))
	const outputs = devices.filter((device) => chain.outputs.includes(device.id))
	const sounds = outputs.filter(isAudible)
	const does = (type: string) => chain.steps.some((step) => step.type === type)
	const only = (types: Set<string>) =>
		sounds.length > 0 && sounds.every((device) => types.has(typeOf(device)))
	let notes: AuditionNote[]
	if (sounds.length > 0 && sounds.every(isSpeech)) {
		// Leave time to say each name.
		notes = spaced(beats, 1.5 / beat, (index) => [[60, 64, 67, 72][index % 4]])
	} else if (only(DRUMS)) {
		const groove = [[36, 42], [42], [38, 42], [42], [36, 42], [36, 42], [38, 42], [46]]
		notes = spaced(beats, 0.5, (index) => groove[index % groove.length])
	} else if (chain.steps.some(({ type }) => type === ID_CHORDIFIER || type === ID_ARPEGGIATOR)) {
		// The preset turns each held key into harmony, so the keys themselves stay simple.
		const keys = [60, 65, 67, 64]
		const triad = (root: number) =>
			does(ID_CHORDIFIER) ? [root] : [root, root === 64 ? root + 3 : root + 4, root + 7]
		notes = spaced(beats, 2, (index) => triad(keys[index % keys.length]))
	} else if (only(LOW_STRINGS)) {
		const chords = [
			[40, 47, 52, 55, 59, 64],
			[43, 50, 55, 59, 62, 67],
			[48, 52, 55, 60, 64, 67],
			[45, 52, 57, 60, 64, 69]
		]
		const order = [0, 2, 3, 4, 5, 4, 3, 2]
		notes = spaced(
			beats,
			0.5,
			(index) => [chords[Math.floor(index / 8) % chords.length][order[index % 8]]],
			1.6
		)
	} else {
		// A major pentatonic tune sits well with any sound and survives being moved to another key.
		const tune = [60, 64, 67, 69, 67, 64, 62, 60, 62, 64, 67, 72, 69, 67, 64, 60]
		const lengths = [1, 0.5, 0.5, 1, 0.5, 0.5, 1, 1]
		notes = []
		for (let at = 0, index = 0; at < beats; index++) {
			const length = lengths[index % lengths.length]
			notes.push({
				at,
				length: length * 0.9,
				number: tune[index % tune.length],
				velocity: at % 2 === 0 ? 98 : 84
			})
			at += length
		}
	}
	return {
		notes: notes.map((note) => ({ ...note, at: note.at * beat, length: note.length * beat })),
		duration: beats * beat
	}
}