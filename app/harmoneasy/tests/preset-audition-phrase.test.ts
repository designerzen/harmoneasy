import { expect, it } from "vitest"
import type { PresetSetup } from "audiobus/io/preset-library"
import {
	auditionKeys,
	auditionPhrase,
	auditionSong,
	audibleSetup,
	silentReason
} from "../source/services/preset-audition-phrase"
import { completePresets, presetSetup } from "../source/components/graph/preset-catalogue"

const setup = (
	outputs: string[],
	steps: PresetSetup["chains"][0]["steps"] = [],
	inputs = ["keyboard"]
): PresetSetup => ({
	id: "test",
	name: "Test",
	description: "",
	activeChainId: "chain",
	devices: [
		...inputs.map((type) => ({
			id: type,
			direction: "input" as const,
			definition: { factory: "input" as const, type }
		})),
		...outputs.map((type) => ({
			id: type,
			direction: "output" as const,
			definition: { factory: "output" as const, type }
		}))
	],
	chains: [{ id: "chain", options: {}, steps, inputs, outputs }]
})

it("keeps what sounds and leaves out anything that needs a person, a screen or a cable", () => {
	const heard = audibleSetup(
		setup(["piano", "effect:reverb", "notation"], [], ["camera", "composer"])
	)!
	expect(heard.devices.map(({ id }) => id).sort()).toEqual(["composer", "effect:reverb", "piano"])
	expect(heard.chains[0].inputs).toEqual(["composer"])
	expect(heard.chains[0].outputs).toEqual(["piano", "effect:reverb"])
})

it("says why a preset has nothing to hear", () => {
	expect(silentReason(setup(["piano"]))).toBe("")
	expect(silentReason(setup(["notation"]))).toContain("no sound of its own")
	expect(
		silentReason(
			setup(
				["piano"],
				[{ type: "Ensemble", config: { type: "Ensemble" }, summary: "" } as never]
			)
		)
	).toContain("a song you choose")
	expect(silentReason(undefined)).not.toBe("")
})

it("plays whole bars of about eight seconds at any tempo", () => {
	const { chains, devices } = setup(["piano"])
	for (const bpm of [60, 110, 174]) {
		const phrase = auditionPhrase(chains[0], devices, bpm)
		const bars = (phrase.duration * bpm) / 60 / 4
		expect(bars).toBeCloseTo(Math.round(bars))
		expect(phrase.duration).toBeGreaterThan(5)
		expect(phrase.duration).toBeLessThan(10)
		expect(phrase.notes[0].at).toBe(0)
		expect(phrase.notes.every(({ at }) => at < phrase.duration)).toBe(true)
	}
})

it("plays drums as a groove and offers the parts of the kit as keys", () => {
	const drums = setup(["drum-kit"])
	const numbers = auditionPhrase(drums.chains[0], drums.devices, 120).notes.map((n) => n.number)
	expect(numbers).toEqual(expect.arrayContaining([36, 38, 42]))
	expect(auditionKeys(drums)[0]).toEqual({ number: 36, name: "Kick" })
	expect(
		auditionKeys(setup(["piano"]))
			.map(({ name }) => name)
			.join("")
	).toBe("CDEFGABC")
})

it("plays a preset's own song when it has one", () => {
	const step = (config: object) => [{ type: "MIDI-File-Player", config, summary: "" }] as never
	expect(auditionSong(step({ midiFileUrl: "a.mid", playbackMode: "file" }))).toMatchObject({
		url: "a.mid",
		oneKey: true,
		whole: false
	})
	expect(auditionSong(step({}))).toBeUndefined()
})

it("can play nearly every preset, and explains each of the others", () => {
	const silent = completePresets([])
		.map((preset) => ({ name: preset.name, reason: silentReason(presetSetup(preset)) }))
		.filter(({ reason }) => reason)
	expect(silent.length).toBeLessThan(12)
	expect(silent.every(({ reason }) => reason.endsWith("."))).toBe(true)
})