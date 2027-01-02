import { deviceDefinition } from "audiobus/io/device-definition"
import { getInputDefinition } from "audiobus/io/input-definitions"
import { getOutputDefinition } from "audiobus/io/output-definitions"
import { getTransformerDefinition, getTransformerIcon } from "audiobus/io/transformer-definitions"
import type { InputId } from "audiobus/io/inputs/input-types"
import type { OutputId } from "audiobus/io/outputs/output-types"
import type { AQUARIUM_OUTPUT_ID } from "audiobus-output-aquarium"
import type { CHIMERA_OUTPUT_ID } from "audiobus-output-chimera"
import type { CHOIR_OUTPUT_ID } from "audiobus-output-choir"
import type { PINK_TROMBONE_OUTPUT_ID } from "audiobus-output-pink-trombone"
import type { VOICE_WORKSHOP_OUTPUT_ID } from "audiobus-output-voice-workshop"
import type { FERROFLUID_OUTPUT_ID } from "../../libs/ferrofluid-output"
import type { KLATTSCH_OUTPUT_ID } from "../../libs/klattsch-output"
import type { LYRICS_OUTPUT_ID } from "../../libs/lyrics-output"
import { MIDI_DEVICE_PROFILES } from "audiobus/hardware/midi-devices/device-profiles"
import { INSTRUMENTS } from "audiobus/instruments/instrument-types"

export type ElementKind = "input" | "output" | "instrument" | "transformer"

export function elementDescription(
	kind: ElementKind,
	id: string,
	name: string,
	description?: string
): string {
	return (
		description?.trim() ||
		(kind === "transformer" ? getTransformerDefinition(id)?.description : undefined) ||
		(kind === "instrument"
			? `Turn incoming notes into ${name} instrument audio.`
			: `Use ${name} as a ${kind} in this chain.`)
	)
}

// Many device classes only describe themselves by name, so prefer the registry's wording.
export function deviceDescription(
	device: { name: string; description?: string },
	direction: "input" | "output"
): string {
	let type = ""
	try {
		type = deviceDefinition(device).type ?? ""
	} catch {
		// Devices created outside a factory have no definition, so no type.
	}
	const definition = direction === "input" ? getInputDefinition(type) : getOutputDefinition(type)
	return elementDescription(
		direction,
		"",
		device.name,
		definition?.description || device.description
	)
}

const INPUT_ICONS: Partial<Record<InputId, string>> = {
	"session-progression": "clock",
	"daw-harmony": "midi",
	"flex-data-harmony": "midi",
	"step-sequencer": "clock",
	pads: "drums",
	"microphone-trigger": "microphone",
	"camera-gestures": "hand",
	"event-loop": "clock",
	osc: "midi",
	keyboard: "keyboard",
	gamepad: "gamepad",
	"gamepad-music": "gamepad",
	webmidi: "midi",
	"native-midi": "midi",
	"midi2-native": "midi",
	"ble-midi": "bluetooth",
	"microphone-formant": "microphone",
	"leap-motion": "hand",
	"onscreen-keyboard": "piano",
	"prompt-ai": "sparkles",
	"prompt-ai-speech": "speech",
	"midi-transport-clock": "clock",
	"music-mouse": "mouse",
	"microphone-melody": "microphone",
	"song-chords": "piano",
	"microphone-chords": "microphone",
	"microphone-timbre": "microphone",
	"microphone-pitch": "microphone",
	"dvs-control-vinyl": "vinyl",
	"device-motion": "motion",
	"chrome-music-lab-arpeggios": "clock",
	"chrome-music-lab-chords": "piano",
	"chrome-music-lab-melody-maker": "clock",
	"chrome-music-lab-piano-roll": "clock",
	"chrome-music-lab-sound-waves": "piano"
}

const OUTPUT_ICONS: Record<
	| OutputId
	| typeof AQUARIUM_OUTPUT_ID
	| typeof PINK_TROMBONE_OUTPUT_ID
	| typeof VOICE_WORKSHOP_OUTPUT_ID
	| typeof CHIMERA_OUTPUT_ID
	| typeof CHOIR_OUTPUT_ID
	| typeof FERROFLUID_OUTPUT_ID
	| typeof KLATTSCH_OUTPUT_ID
	| typeof LYRICS_OUTPUT_ID,
	string
> = {
	"fretboard-guide": "keyboard",
	protocol: "midi",
	"impulse-response": "spectrum",
	sion: "synth",
	"303": "synth",
	"drum-kit": "drums",
	tr808: "drums",
	"note-monitor": "piano",
	"song-tree": "visualizer",
	"sample-player": "synth",
	lyria: "synth",
	"loop-player": "synth",
	timeline: "clock",
	"chromatic-sampler": "synth",
	rompler: "synth",
	"harmony-sampler": "synth",
	"event-recorder": "clock",
	osc: "midi",
	recorder: "clock",
	performance: "spectrum",
	moog: "synth",
	fm: "synth",
	guitar: "synth",
	horn: "synth",
	"bell-tree": "synth",
	mallets: "synth",
	"hand-percussion": "drums",
	kalimba: "synth",
	vibraphone: "synth",
	"world-strings": "synth",
	"electric-piano": "piano",
	harp: "synth",
	piano: "piano",
	flutes: "synth",
	reeds: "synth",
	violin: "synth",
	zeta: "synth",
	monotron: "synth",
	pde: "synth",
	equations: "synth",
	waveguide: "synth",
	"multi-oscillator": "synth",
	tb303: "synth",
	describe: "describe",
	console: "console",
	"pink-trombone": "speech",
	"voice-workshop": "speech",
	chimera: "speech",
	choir: "speech",
	klattsch: "speech",
	lyrics: "speech",
	notation: "notation",
	"spectrum-analyser": "spectrum",
	"speech-synthesis": "speech",
	vibrator: "vibration",
	webmidi: "midi",
	"native-midi": "midi",
	"ble-midi": "bluetooth",
	midi2: "midi",
	"midi2-native": "midi",
	supersonic: "synth",
	wam2: "plugin",
	wam: "plugin",
	yoshimi: "synth",
	metronome: "clock",
	"audio-click": "clock",
	butterchurn: "visualizer",
	ferrofluid: "visualizer",
	aquarium: "visualizer",
	"drum-accompaniment": "drums",
	amenator: "drums"
}

export function elementIcon(kind: ElementKind, id: string): string {
	if (kind === "input" && MIDI_DEVICE_PROFILES[id]?.icon) {
		return MIDI_DEVICE_PROFILES[id].icon!
	}
	const path =
		kind === "output" && id.startsWith("webclap:")
			? "/icons/output-webclap.svg"
			: kind === "transformer"
				? getTransformerIcon(id)
				: `/icons/device-${
						kind === "input"
							? (INPUT_ICONS[id as InputId] ?? "input")
							: kind === "output"
								? (OUTPUT_ICONS[id as keyof typeof OUTPUT_ICONS] ??
									(INSTRUMENTS.has(id)
										? "instrument"
										: id.startsWith("effect:")
											? "spectrum"
											: "output"))
								: "instrument"
					}.svg`
	return `${import.meta.env.BASE_URL}${path.replace(/^\//, "")}`
}

export function deviceIcon(device: object, direction: "input" | "output"): string {
	try {
		const definition = deviceDefinition(device)
		if (definition.factory === "keyboard-input" || definition.factory === "keyboard-output") {
			return elementIcon("input", "onscreen-keyboard")
		}
		const kind =
			definition.factory === "instrument" || definition.factory === "polyphonic"
				? "instrument"
				: direction
		return elementIcon(kind, definition.type ?? "")
	} catch {
		return elementIcon(direction, "")
	}
}