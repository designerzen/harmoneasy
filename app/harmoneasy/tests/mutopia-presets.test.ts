// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { loadDialogGadget } from "control-surface/dialog"
import { setupWorkspace } from "../source/components/graph/saved-presets"
import { createPresetBrowser } from "../source/components/graph/PresetBrowser"
import {
	filterMutopiaPresets,
	mutopiaPieceToPreset,
	mutopiaPresetSetup,
	resetMutopiaPresetCache
} from "../source/components/graph/mutopia-presets"
import type { MutopiaPiece } from "audiobus/io/mutopia"

beforeAll(loadDialogGadget)

const samplePieces: MutopiaPiece[] = [
	{
		id: 5,
		slug: "wtk1-prelude1-5",
		title: "Das Wohltemperierte Clavier I, Praeludium I",
		composer: "J. S. Bach",
		path: "BachJS/BWV846/wtk1-prelude1",
		lyFile: "wtk1-prelude1.ly",
		midFile: "wtk1-prelude1.mid",
		style: "Baroque",
		instrument: "Harpsichord, Piano",
		opus: "BWV 846",
		license: "Public Domain"
	},
	{
		id: 263,
		slug: "entertainer-263",
		title: "The Entertainer",
		composer: "S. Joplin",
		path: "JoplinS/entertainer",
		lyFile: "entertainer.ly",
		midFile: "entertainer.mid",
		style: "Jazz",
		instrument: "Piano",
		license: "Public Domain"
	},
	{
		id: 931,
		slug: "fur-elise-woo59-931",
		title: "Für Elise",
		composer: "L. V. Beethoven",
		path: "BeethovenLv/WoO59/fur_Elise_WoO59",
		lyFile: "fur_Elise_WoO59.ly",
		midFile: "fur_Elise_WoO59.mid",
		style: "Classical",
		instrument: "Piano",
		opus: "WoO 59",
		license: "Public Domain"
	}
]

let browser: ReturnType<typeof createPresetBrowser> | undefined

afterEach(() => {
	browser?.destroy()
	browser = undefined
	resetMutopiaPresetCache()
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})

describe("Mutopia presets and file search", () => {
	it("filters Mutopia presets by filename, opus, composer, style, and sorts cleanly", () => {
		const presets = samplePieces.map(mutopiaPieceToPreset)
		expect(filterMutopiaPresets(presets, { query: "wtk1-prelude1.ly" })).toHaveLength(1)
		expect(filterMutopiaPresets(presets, { query: "woo 59" })[0]?.mutopia.id).toBe(931)
		expect(filterMutopiaPresets(presets, { style: "Jazz" })[0]?.mutopia.slug).toBe(
			"entertainer-263"
		)
		expect(
			filterMutopiaPresets(presets, { sort: "file" }).map((p) => p.mutopia.lyFile)
		).toEqual(["entertainer.ly", "fur_Elise_WoO59.ly", "wtk1-prelude1.ly"])
		const setup = mutopiaPresetSetup("mutopia:wtk1-prelude1-5")
		expect(setup?.chains[0]?.steps[0]?.type).toBe("MIDI-File-Player")
		expect(setup?.chains[0]?.steps[0]?.config?.midiFileUrl).toContain("wtk1-prelude1.ly")
	})

	it("surfaces matching Mutopia files directly in PresetBrowser search and lets users apply them", async () => {
		vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} })
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({
					source: "https://www.mutopiaproject.org",
					repository: "https://github.com/MutopiaProject/MutopiaProject",
					updatedAt: "2026-01-01T00:00:00.000Z",
					pieces: [
						...samplePieces,
						{
							...samplePieces[0],
							slug: "zipped",
							title: "Zipped sor-unique-etude.ly",
							lyFile: "zipped-lys.zip"
						},
						{
							id: 99999,
							slug: "unique-mutopia-etude-99999",
							title: "Unique Mutopia Etude",
							composer: "F. Sor",
							path: "SorF/etude",
							lyFile: "sor-unique-etude.ly",
							midFile: "sor-unique-etude.mid",
							style: "Classical",
							instrument: "Guitar",
							license: "Public Domain"
						}
					]
				})
			)
		)
		const onChooseSetup = vi.fn()
		browser = createPresetBrowser({ onApply: vi.fn(), onChooseSetup })
		document.body.append(browser.element)
		browser.open()
		const search = document.querySelector<HTMLInputElement>(".preset-search input")!
		search.value = "sor-unique-etude.ly"
		search.dispatchEvent(new Event("input", { bubbles: true }))
		await vi.waitFor(() =>
			expect(document.querySelector("nav")?.textContent).toContain("Unique Mutopia Etude")
		)
		// A score that cannot be opened in the app is not offered.
		expect(document.querySelector("nav")?.textContent).not.toContain("Zipped")
		document.querySelector<HTMLButtonElement>("nav .preset-card-inspect")!.click()
		document.querySelector<HTMLButtonElement>(".preset-apply-button")!.click()
		await vi.waitFor(() => expect(onChooseSetup).toHaveBeenCalledTimes(1))
		expect(() => setupWorkspace(onChooseSetup.mock.calls[0][0])).not.toThrow()
		expect(onChooseSetup.mock.calls[0][0].chains[0].steps[0].config.midiFileUrl).toContain(
			"sor-unique-etude.ly"
		)
	})
})