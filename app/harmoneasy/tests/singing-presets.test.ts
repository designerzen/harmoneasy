// @vitest-environment happy-dom
import { expect, it } from "vitest"
import { FAMILIES, normalizeOptions } from "audiobus-input-composer"
import { moodForEmotion } from "audiobus-output-chimera/moods"
import { DEFAULT_SETTINGS, sanitizeSettings } from "audiobus-output-chimera/settings"
import {
	DEFAULT_SETTINGS as WORKSHOP_DEFAULTS,
	sanitizeSettings as sanitizeWorkshop
} from "audiobus-output-voice-workshop/settings"
import { getOutputDefinition } from "audiobus/io/output-definitions"
import { PUBLISHED_PRESETS } from "../source/services/preset-files"
import { presetSetup } from "../source/components/graph/preset-catalogue"
import { sanitizeLyricsSettings } from "../source/libs/lyrics/output-lyrics"

const singing = PUBLISHED_PRESETS.filter((entry) => entry.route.startsWith("presets/singing/"))

/** The voice each preset sings with, and for Chimera the mood the feeling that leads it picks. */
const VOICES: Record<string, { type: string; mood?: string }> = {
	"singing:bright-pop-song": { type: "chimera", mood: "joyful" },
	"singing:somber-folk-ballad": { type: "chimera", mood: "somber" },
	"singing:fierce-rock-shout": { type: "chimera", mood: "fierce" },
	"singing:gentle-dream-lullaby": { type: "chimera", mood: "gentle" },
	"singing:sing-what-you-play": { type: "chimera", mood: "playful" },
	"singing:robot-chiptune-singer": { type: "klattsch" },
	"singing:spoken-word-poems": { type: "speech-synthesis" },
	"singing:vocal-tract-aria": { type: "voice-workshop" },
	"singing:pink-trombone-vowels": { type: "pink-trombone" }
}

it("publishes a singing preset for each Chimera mood and each other voice", () => {
	expect(singing.map((entry) => entry.preset.id).sort()).toEqual(Object.keys(VOICES).sort())
	for (const { page, preset } of singing) {
		expect(page.catalogue?.kind).toBe("workspace")
		expect(preset.category).toBe("Singing")
	}
})

it.each(singing)("$preset.name gives its voice the Lyrics node's words", ({ preset }) => {
	const expected = VOICES[preset.id]
	const setup = presetSetup(preset)
	const [chain] = setup.chains
	const device = (id: string) => setup.devices.find((item) => item.id === id)!.definition
	expect(chain.outputs).toEqual(expect.arrayContaining(["voice", "lyrics"]))
	expect(device("voice").type).toBe(expected.type)
	expect(getOutputDefinition(expected.type)).toBeDefined()
	expect(device("lyrics").type).toBe("lyrics")

	// every option is one the outputs take as it is written
	const voice = device("voice").options ?? {}
	if (expected.type === "chimera") {
		expect(sanitizeSettings(voice, DEFAULT_SETTINGS)).toMatchObject(voice)
	}
	if (expected.type === "voice-workshop") {
		expect(sanitizeWorkshop(voice, WORKSHOP_DEFAULTS)).toMatchObject(voice)
	}
	const lyrics = device("lyrics").options ?? {}
	expect(sanitizeLyricsSettings(lyrics)).toMatchObject(lyrics)
	expect(sanitizeLyricsSettings(lyrics).subtitles).toBe(true)

	const composer = chain.inputs.includes("composer")
		? (device("composer").options?.composer as Record<string, unknown>)
		: undefined
	if (composer) {
		// a singing voice sings one line: the melody only (Readout reads whole lines over any part)
		if (expected.type !== "speech-synthesis") {
			expect(composer.parts).toEqual(["melody"])
		}
		expect(() => normalizeOptions(composer)).not.toThrow()
	}
	const emotion = (composer?.emotion ?? lyrics.emotion) as string
	expect(FAMILIES).toContain(emotion)
	if (expected.mood) {
		expect(moodForEmotion(emotion)?.id).toBe(expected.mood)
	}

	for (const surface of chain.options.controlSurfaces ?? []) {
		for (const id of surface.panels ?? []) {
			expect([...chain.inputs, ...chain.outputs]).toContain(id)
		}
	}
})