import { expect, it } from "vitest"
import { readFileSync } from "node:fs"
import OutputManager from "audiobus/io/output-manager"
import { OUTPUT_DEFINITIONS } from "audiobus/io/output-definitions"
import { choiceMatches } from "../source/components/graph/device-filters"
import { faustInstruments, registerFaustOutputs } from "../source/libs/faust-outputs"

it("lists each Faust voice once in the Output picker and supports category and name search", async () => {
	registerFaustOutputs()
	const factories = (await new OutputManager().getFactories()).filter((factory) =>
		factory.id.startsWith("faust:")
	)
	expect(factories.map((factory) => factory.id).sort()).toEqual(
		faustInstruments.map((entry) => "faust:" + entry.id).sort()
	)
	for (const factory of factories) {
		expect(choiceMatches(factory, "faust", "category:faust")).toBe(true)
		expect(OUTPUT_DEFINITIONS[factory.id].name).toBe(factory.name)
		expect(factory.requires).toEqual(["audioWorklet", "webAssembly"])
	}
	expect(
		factories
			.filter((factory) => choiceMatches(factory, "arcturus", ""))
			.map((factory) => factory.id)
	).toEqual(["faust:arcturus"])
})

it("ships complete standard assets without local-only engines", () => {
	const read = (file: string) => readFileSync(new URL("../public/faust/" + file, import.meta.url))
	const shipped = JSON.parse(
		read("catalog.js")
			.toString()
			.replace(/^export const instruments = /, "")
	)
	expect(shipped).toEqual(faustInstruments.filter((entry) => !entry.optional))
	expect(shipped).toHaveLength(168)
	for (const id of [
		...shipped.map((entry: { id: string }) => entry.id),
		"cabinet",
		"amplifier",
		"wurli-amp"
	]) {
		expect(JSON.parse(read(id + ".json").toString()).outputs).toBeGreaterThan(0)
		expect(WebAssembly.validate(new Uint8Array(read(id + ".wasm")))).toBe(true)
	}
	expect(read("wavetables.f32").length).toBe(16 * 59985 * 4)
})