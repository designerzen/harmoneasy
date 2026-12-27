// @vitest-environment happy-dom
import { runUI } from "./native-ui"
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { isDialogOpen, loadDialogGadget } from "control-surface/dialog"
import { createPresetBrowser } from "../source/components/graph/PresetBrowser"

import { createIOChainManagerUI } from "../source/components/graph/IOChainManagerUI"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import { DEFAULT_PRESET_LIBRARY } from "../../../packages/audiobus/io/transformer-presets"
import { completePresets } from "../source/components/graph/preset-catalogue"
import { writeLibrary } from "../source/components/graph/saved-presets"
import { readPresetUsage } from "../source/services/preset-usage"
import {
	defineDevice,
	type DeviceDefinition
} from "../../../packages/audiobus/io/device-definition"

beforeAll(loadDialogGadget)
const settled = () => new Promise((resolve) => setTimeout(resolve))

let root: ReturnType<typeof createPresetBrowser>
let host: HTMLElement
const applyButton = () => document.querySelector<HTMLButtonElement>(".preset-apply-button")!
const chosenName = () => document.querySelector(".preset-apply-bar strong")!.textContent
const resultCount = () => document.querySelector(".preset-result-count")!.textContent
function findPreset(name: string) {
	const search = document.querySelector<HTMLInputElement>(".preset-search input")!
	search.value = name
	search.dispatchEvent(new Event("input"))
	return [...document.querySelectorAll<HTMLButtonElement>("nav .preset-card-inspect")].find(
		(button) => button.querySelector(".preset-card-title")?.textContent === name
	)!
}

afterEach(() => {
	root?.destroy()
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})

it("lets users inspect grouped presets before applying and keeps saved presets available", () => {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key) => storage.get(key) ?? null,
		setItem: (key, value) => storage.set(key, value)
	})
	host = document.createElement("div")
	document.body.append(host)
	const onApply = vi.fn()
	const saved = {
		id: "mine",
		name: "My lead",
		category: "Saved presets",
		description: "A lead",
		useCase: "Play a lead",
		steps: []
	}
	writeLibrary({
		...structuredClone(DEFAULT_PRESET_LIBRARY),
		presets: [...DEFAULT_PRESET_LIBRARY.presets, saved]
	})
	root = createPresetBrowser({ onApply })
	host.append(root.element)
	const dialog = document.querySelector<HTMLElement>("ag-dialog.preset-browser")!
	const click = (label: string) =>
		runUI(() => {
			const button = [...document.querySelectorAll("button")].find(
				(item) =>
					item.textContent === label ||
					item.querySelector(".preset-card-title")?.textContent === label
			)!
			expect(button).toBeTruthy()
			button.click()
		})
	root.open()
	expect(isDialogOpen(dialog)).toBe(true)
	expect(document.querySelector("nav")?.textContent).toContain("Great places to start")
	findPreset("Triplet Cascade").click()
	expect(onApply).not.toHaveBeenCalled()
	expect(document.querySelector(".preset-details")?.textContent).toContain("Why use it")
	expect(document.querySelector(".preset-details")?.textContent).toContain("triplet spacing")
	expect(chosenName()).toBe("Triplet Cascade")
	click("Apply preset")
	expect(onApply.mock.calls[0][0].name).toBe("Triplet Cascade")
	expect(isDialogOpen(dialog)).toBe(false)
	root.open()
	findPreset("My lead").click()
	expect(chosenName()).toBe("My lead")
	click("Apply preset")
	expect(onApply).toHaveBeenLastCalledWith(saved)
})

it("illustrates every preset, filters by intent and keeps Apply outside the scrolling content", () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	host = document.createElement("div")
	document.body.append(host)
	const onApply = vi.fn()
	root = createPresetBrowser({ onApply })
	host.append(root.element)
	expect(document.querySelectorAll("nav button svg").length).toBeGreaterThan(0)
	const icons = [...document.querySelectorAll("nav .preset-artwork-icon")]
	expect(icons.length).toBeGreaterThan(0)
	expect(icons.every((icon) => icon.getAttribute("href")?.includes("/icons/"))).toBe(true)
	const scores = [...document.querySelectorAll("nav svg")].map((svg) =>
		[...svg.querySelectorAll("rect:not(:first-child)")]
			.map(
				(rect) =>
					`${rect.getAttribute("x")}:${rect.getAttribute("y")}:${rect.getAttribute("fill")}`
			)
			.join("|")
	)
	expect(new Set(scores).size).toBeGreaterThan(1)
	const scroll = document.querySelector(".preset-browser-scroll")!
	const apply = applyButton()
	expect(scroll.contains(apply)).toBe(false)
	expect(isDialogOpen(document.querySelector(".preset-library-dialog")!)).toBe(false)
	const search = document.querySelector<HTMLInputElement>(".preset-search input")!
	runUI(() => {
		search.value = "triplet"
		search.dispatchEvent(new Event("input", { bubbles: true }))
	})
	expect(document.querySelectorAll("nav button").length).toBeGreaterThan(0)
	runUI(() =>
		[...document.querySelectorAll<HTMLButtonElement>("nav button")]
			.find(
				(button) =>
					button.querySelector(".preset-card-title")?.textContent === "Triplet Cascade"
			)!
			.click()
	)
	expect(
		document.querySelector('.preset-preview svg[role="img"]')?.getAttribute("aria-label")
	).toContain("Triplet Cascade")
	expect(chosenName()).toBe("Triplet Cascade")
	expect(onApply).not.toHaveBeenCalled()
	runUI(() => {
		search.value = "no such sound"
		search.dispatchEvent(new Event("input", { bubbles: true }))
	})
	expect(document.querySelector(".preset-no-results")?.textContent).toContain(
		"No matching presets"
	)
	expect(document.querySelector<HTMLElement>(".preset-apply-bar")!.hidden).toBe(true)
})

it("describes every new-chain option before selection and adds only when confirmed", async () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	host = document.createElement("div")
	document.body.append(host)
	const chain = {
		outputs: [defineDevice({}, { factory: "polyphonic" }, "new-synth")],
		options: {},
		isActive: true,
		clearNoteCommands: vi.fn(),
		importConfiguration: vi.fn(),
		setGraphOptions: vi.fn(),
		setName: vi.fn()
	}
	const manager = {
		createChainWithSounds: vi.fn().mockResolvedValue("new-chain"),
		createDefaultChain: vi.fn().mockResolvedValue("new-chain"),
		getChain: vi.fn(() => chain),
		setActiveChain: vi.fn()
	}
	root = createIOChainManagerUI(manager as unknown as IOChainManager)
	host.append(root.element)
	const dialog = document.querySelector<HTMLElement>("ag-dialog.preset-browser")!
	expect(host.querySelector("select")).toBeNull()
	expect(dialog.querySelectorAll(".preset-filter ag-select")).toHaveLength(2)
	runUI(() => document.querySelector<HTMLButtonElement>(".preset-browse")!.click())
	expect(isDialogOpen(dialog)).toBe(true)
	expect(resultCount()).toBe(`${completePresets([]).length} presets`)
	const preset = DEFAULT_PRESET_LIBRARY.presets.find((item) => item.name === "Ratchet Fill")!
	runUI(() => findPreset(preset.name).click())
	expect(document.querySelector(".preset-details")?.textContent).toContain(preset.description)
	expect(manager.createDefaultChain).not.toHaveBeenCalled()
	await runUI(async () =>
		document.querySelector<HTMLButtonElement>(".preset-apply-button")!.click()
	)
	expect(isDialogOpen(dialog)).toBe(false)
	expect(manager.createChainWithSounds).toHaveBeenCalledOnce()
	expect(chain.setGraphOptions).toHaveBeenCalledWith(
		expect.objectContaining({
			controlSurfaces: [
				expect.objectContaining({
					connections: [expect.objectContaining({ componentId: "new-synth" })]
				})
			]
		})
	)
	expect(chain.setName).toHaveBeenCalledWith(preset.name)
	expect(manager.setActiveChain).toHaveBeenCalledWith("new-chain")
})

it("persists new presets and deletions, supports undo, and downloads the selected preset", () => {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key) => storage.get(key) ?? null,
		setItem: (key, value) => storage.set(key, value)
	})
	host = document.createElement("div")
	document.body.append(host)
	writeLibrary({ ...structuredClone(DEFAULT_PRESET_LIBRARY), presets: [] })
	root = createPresetBrowser({ onApply: vi.fn() })
	host.append(root.element)
	const click = (label: string) =>
		runUI(() => {
			const button = [...document.querySelectorAll("button")].find(
				(item) =>
					item.textContent === label ||
					item.querySelector(".preset-card-title")?.textContent === label
			)!
			expect(button).toBeTruthy()
			button.click()
		})
	root.open()
	click("Library options")
	click("New preset")
	runUI(() => document.querySelector<HTMLFormElement>(".preset-editor")!.requestSubmit())
	expect(document.querySelector(".preset-details h3")?.textContent).toBe("New preset")
	runUI(() =>
		document
			.querySelector(".preset-view ui-segmented-control")!
			.dispatchEvent(new CustomEvent("valuechange", { detail: { value: "all" } }))
	)
	expect(document.querySelector("nav")?.textContent).toContain("My presets")
	click("Delete preset")
	expect(document.querySelector(".preset-details h3")?.textContent).not.toBe("New preset")
	click("Library options")
	click("Undo delete")
	document.querySelector<HTMLButtonElement>('[aria-label="Close library options"]')!.click()
	runUI(() => findPreset("New preset").click())
	const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test")
	const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
	click("Save selected to file")
	expect(createObjectURL).toHaveBeenCalledOnce()
	expect(anchorClick).toHaveBeenCalledOnce()
	createObjectURL.mockRestore()
	anchorClick.mockRestore()
}, 30000)

it.each([
	["Write drum and bass", "moog", "breaks", "amen"],
	["Write techno", "moog", "electronic", "disco"],
	["Techno Pulse", "moog", "electronic", "disco"],
	["Acid House", "tb303", "electronic", "disco"],
	["Dub Stabs", "webclap:com.plinken.organ", "reggae", "reggae"],
	["Disco Keys", "webclap:com.plinken.piano", "electronic", "disco"]
])("creates %s with the intended instrument and drums", async (name, instrument, genre, groove) => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	host = document.createElement("div")
	document.body.append(host)
	const chain = {
		outputs: [
			defineDevice({}, { factory: "output", type: instrument }, "test-instrument"),
			defineDevice({}, { factory: "output", type: "drum-accompaniment" }, "test-drums")
		],
		options: {},
		isActive: true,
		clearNoteCommands: vi.fn(),
		importConfiguration: vi.fn(),
		setGraphOptions: vi.fn(),
		setName: vi.fn()
	}
	const manager = {
		createChainWithSounds: vi.fn(async (definitions: DeviceDefinition[]) => {
			chain.outputs = definitions.map((definition, index) =>
				defineDevice({}, definition, `test-output-${index}`)
			)
			return "activity-chain"
		}),
		createDefaultChain: vi.fn(),
		getChain: vi.fn(() => chain),
		setActiveChain: vi.fn()
	}
	root = createIOChainManagerUI(manager as unknown as IOChainManager)
	host.append(root.element)
	runUI(() => findPreset(name).click())
	await runUI(async () =>
		document.querySelector<HTMLButtonElement>(".preset-apply-button")!.click()
	)
	const [outputs] = manager.createChainWithSounds.mock.calls[0]
	expect(outputs.slice(0, 2)).toEqual([
		{ factory: "output", type: instrument },
		{
			factory: "output",
			type: "drum-accompaniment",
			options: expect.objectContaining({ genre, groove })
		}
	])
	expect(
		outputs.slice(2).every((output: { type: string }) => output.type.startsWith("effect:"))
	).toBe(true)
	expect(manager.createDefaultChain).not.toHaveBeenCalled()
	expect(chain.setName).toHaveBeenCalledWith(name)
	expect(manager.setActiveChain).toHaveBeenCalledWith("activity-chain")
})

it("remaps instrument panels when adding a preset as a new chain", async () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	const chain = {
		outputs: [defineDevice({}, { factory: "output", type: "rompler" }, "new-guitar")],
		options: {},
		isActive: true,
		clearNoteCommands: vi.fn(),
		importConfiguration: vi.fn(),
		setGraphOptions: vi.fn(),
		setName: vi.fn()
	}
	const manager = {
		createChainWithSounds: vi.fn().mockResolvedValue("new-chain"),
		getChain: vi.fn(() => chain),
		setActiveChain: vi.fn()
	}
	root = createIOChainManagerUI(manager as unknown as IOChainManager)
	document.body.append(root.element)
	runUI(() => findPreset("Gentle Strummed Chords").click())
	await runUI(async () =>
		document.querySelector<HTMLButtonElement>(".preset-apply-button")!.click()
	)
	expect(manager.createChainWithSounds).toHaveBeenCalledWith([
		expect.objectContaining({ factory: "output", type: "rompler" })
	])
	expect(chain.setGraphOptions.mock.calls.at(-1)![0].controlSurfaces[0].panels).toEqual([
		"new-guitar"
	])
})

it("finds presets by misspelled transformer names and combines transformer and category filters", () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	root = createPresetBrowser({ onApply: vi.fn(), startup: true })
	document.body.append(root.element)
	const search = document.querySelector<HTMLInputElement>(".preset-search input")!
	search.value = "revrb"
	search.dispatchEvent(new Event("input"))
	expect(document.querySelector("nav")!.textContent).toContain("Soft Echo Trail")
	const selects = [...document.querySelectorAll<HTMLElement>(".preset-filter ui-select")]
	const transformer = selects[1]
	search.value = ""
	transformer.dispatchEvent(
		new CustomEvent("valuechange", { detail: { value: "Melody-Shadow" } })
	)
	expect(document.querySelector("nav")!.textContent).toContain("Pentatonic Shadow")
	expect(document.querySelector("nav")!.textContent).not.toContain("Soft Echo Trail")
	selects[0].dispatchEvent(new CustomEvent("valuechange", { detail: { value: "Play in key" } }))
	expect(document.querySelectorAll("nav .preset-card")).toHaveLength(1)
	expect(document.querySelector("nav")!.textContent).toContain("Pentatonic Shadow")
	;[...document.querySelectorAll<HTMLButtonElement>("button")]
		.find((node) => node.textContent === "Clear all")!
		.click()
	expect(resultCount()).toBe(`${completePresets([]).length} presets`)
})

it("keeps reset inside search and opens library management without changing the browser layout", async () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	root = createPresetBrowser({ onApply: vi.fn(), startup: true })
	document.body.append(root.element)
	const toolbar = root.element.querySelector(".preset-browser-toolbar")!
	const search = toolbar.querySelector<HTMLInputElement>('input[type="search"]')!
	const reset = toolbar.querySelector<HTMLButtonElement>(
		'.search-field [aria-label="Clear search"]'
	)!
	expect(reset.hidden).toBe(true)
	expect(toolbar.querySelector(":scope > button")).toBeNull()
	expect(toolbar.children).toHaveLength(3)
	expect(toolbar.querySelector("ag-popover .preset-tag-groups")).toBeTruthy()
	expect(
		root.element.querySelector<HTMLElement>(".preset-browser-scroll > .preset-library-note")!
			.hidden
	).toBe(true)
	search.value = "s"
	search.dispatchEvent(new Event("input"))
	expect(
		root.element
			.querySelector("nav .preset-card-title")!
			.firstChild!.textContent!.toLowerCase()
			.startsWith("s")
	).toBe(true)
	search.value = "shadow"
	search.dispatchEvent(new Event("input"))
	expect(reset.hidden).toBe(false)
	const itemsBefore = root.element.querySelector("nav")!.textContent
	const libraryDialog = document.querySelector<HTMLElement>(".preset-library-dialog")!
	const open = root.element.querySelector<HTMLButtonElement>(".preset-library-trigger")!
	expect(open.getAttribute("aria-haspopup")).toBe("dialog")
	expect(root.element.contains(libraryDialog)).toBe(false)
	open.click()
	expect(isDialogOpen(libraryDialog)).toBe(true)
	expect(libraryDialog.querySelector(".preset-library-actions")?.textContent).toContain(
		"Import JSON file"
	)
	expect(toolbar.children).toHaveLength(3)
	expect(root.element.querySelector("nav")!.textContent).toBe(itemsBefore)
	await settled()
	document.querySelector<HTMLButtonElement>('[aria-label="Close library options"]')!.click()
	await settled()
	expect(isDialogOpen(libraryDialog)).toBe(false)
	reset.click()
	expect(search.value).toBe("")
	expect(reset.hidden).toBe(true)
	expect(document.activeElement).toBe(search)
	open.click()
	root.destroy()
	expect(document.querySelector(".preset-library-dialog")).toBeNull()
})
it("shows situation shelves first, then remembers favourites and plays", async () => {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	})
	const chosen = vi.fn()
	const applied = vi.fn()
	root = createPresetBrowser({ onApply: applied, startup: true, onChooseSetup: chosen })
	document.body.append(root.element)
	const shelves = () =>
		[...document.querySelectorAll("nav .preset-shelf > h3")].map((node) => node.textContent)
	expect(shelves()).toContain("Great places to start")
	expect(shelves()).not.toContain("Your favourites")
	expect(shelves()).not.toContain("Play again")
	const card = document.querySelector<HTMLElement>("nav .preset-card")!
	expect(card.querySelector("svg")).toBeTruthy()
	expect(card.querySelector(".preset-card-blurb")!.textContent).toBeTruthy()
	expect(card.querySelector(".preset-audience-summary")!.textContent).toContain("player")
	const name = card.querySelector(".preset-card-title")!.textContent!
	const star = card.querySelector<HTMLButtonElement>(".preset-favourite")!
	expect(star.getAttribute("aria-pressed")).toBe("false")
	runUI(() => star.click())
	expect(shelves()[0]).toBe("Your favourites")
	expect(
		document.querySelector<HTMLButtonElement>(".preset-favourite")!.getAttribute("aria-pressed")
	).toBe("true")
	await runUI(async () => document.querySelector<HTMLButtonElement>(".preset-card-play")!.click())
	expect(chosen.mock.calls.length + applied.mock.calls.length).toBe(1)
	expect(shelves()).toContain("Play again")
	expect(
		document.querySelector(".preset-shelf:nth-child(2) .preset-card-title")!.textContent
	).toBe(name)
})

it("narrows by audience chips with OR inside a group and keeps type filters under More filters", () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	root = createPresetBrowser({ onApply: vi.fn(), startup: true })
	document.body.append(root.element)
	const chip = (id: string, value = true) =>
		runUI(() =>
			document
				.querySelector<HTMLElement>(`[data-audience-filter="${id}"]`)!
				.dispatchEvent(new CustomEvent("checkedchange", { detail: { value } }))
		)
	const count = () => document.querySelectorAll("nav .preset-card").length
	expect(
		document.querySelector(".preset-more-filters")!.querySelectorAll(".preset-filter")
	).toHaveLength(2)
	chip("devices:gamepad")
	const gamepads = count()
	expect(gamepads).toBeGreaterThan(0)
	chip("devices:camera")
	expect(count()).toBeGreaterThanOrEqual(gamepads)
	chip("players:2+")
	expect(count()).toBeLessThanOrEqual(gamepads + 1)
	chip("devices:gamepad", false)
	chip("devices:camera", false)
	chip("players:2+", false)
	expect(document.querySelector("nav")!.textContent).toContain("Great places to start")
})
it("lists saved presets and setups on a My presets shelf, newest first, with favourites and plays", async () => {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	})
	host = document.createElement("div")
	document.body.append(host)
	const restoreWorkspace = vi.fn(async () => {})
	writeLibrary({
		...structuredClone(DEFAULT_PRESET_LIBRARY),
		presets: [
			...DEFAULT_PRESET_LIBRARY.presets,
			{
				id: "mine",
				name: "My lead",
				category: "Saved presets",
				description: "A lead",
				useCase: "Play a lead",
				steps: [],
				savedAt: 1
			} as never
		],
		setups: [
			{
				id: "rig",
				name: "My rig",
				description: "",
				activeChainId: null,
				devices: [],
				chains: [],
				savedAt: 2
			} as never
		]
	})
	root = createPresetBrowser({ onApply: vi.fn(), manager: { restoreWorkspace } as never })
	host.append(root.element)
	const shelves = () =>
		[...document.querySelectorAll("nav .preset-shelf")].map((shelf) => ({
			title: shelf.querySelector("h3")!.textContent,
			cards: [...shelf.querySelectorAll(".preset-card-title")].map((node) => node.textContent)
		}))
	const mine = shelves().find((shelf) => shelf.title === "My presets")!
	expect(mine.cards).toEqual(["My rig", "My lead"])
	const titles = shelves().map((shelf) => shelf.title)
	expect(titles.indexOf("My presets")).toBeLessThan(titles.indexOf("Great places to start"))
	const press = (label: string) =>
		runUI(() => {
			const control = document.querySelector<HTMLButtonElement>(
				`.preset-shelf [aria-label="${label}"]`
			)!
			expect(control).toBeTruthy()
			control.click()
		})
	press("Favourite My lead")
	expect(readPresetUsage().favourites).toEqual(["saved:mine"])
	expect(shelves()[0]).toEqual({ title: "Your favourites", cards: ["My lead"] })
	press("Play My rig")
	await vi.waitFor(() => expect(readPresetUsage().playCounts).toEqual({ "setup:rig": 1 }))
	expect(restoreWorkspace).toHaveBeenCalledTimes(1)
	expect(shelves().find((shelf) => shelf.title === "Play again")!.cards).toEqual(["My rig"])
})

it("hides the My presets shelf when nothing is saved", () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	host = document.createElement("div")
	document.body.append(host)
	root = createPresetBrowser({ onApply: vi.fn() })
	host.append(root.element)
	expect(document.querySelector("nav")?.textContent).not.toContain("My presets")
})

const browse = () => {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	})
	root = createPresetBrowser({ onApply: vi.fn(), startup: true })
	document.body.append(root.element)
}
const filter = (selector: string, value = true) =>
	document
		.querySelector(selector)!
		.dispatchEvent(new CustomEvent("checkedchange", { detail: { value } }))

it("names each filter in use and drops them one at a time", () => {
	browse()
	const chips = () =>
		[...document.querySelectorAll<HTMLButtonElement>(".preset-active-filter")].map(
			(chip) => chip.textContent
		)
	const total = resultCount()
	expect(document.querySelector<HTMLElement>(".preset-active-filters")!.hidden).toBe(true)
	filter('[data-audience-filter="devices:gamepad"]')
	filter('[data-tag="styles:chords"]')
	expect(chips()).toEqual(["Gamepad", "Chords"])
	expect(resultCount()).not.toBe(total)
	document.querySelector<HTMLButtonElement>(".preset-active-filter")!.click()
	expect(chips()).toEqual(["Chords"])
	// Focus stays with the filters while any are left, then returns to the search.
	expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove filter: Chords")
	document.querySelector<HTMLButtonElement>(".preset-active-filter")!.click()
	expect(resultCount()).toBe(total)
	expect(document.activeElement).toBe(document.querySelector(".preset-search input"))
})

it("starts on a card that is on show and keeps focus when choosing or starring one", () => {
	browse()
	const cards = () => [...document.querySelectorAll<HTMLButtonElement>(".preset-card-inspect")]
	expect(cards()[0].getAttribute("aria-current")).toBe("true")
	expect(cards()[0].querySelector(".preset-card-title")!.textContent).toBe(chosenName())
	const second = cards()[1]
	second.focus()
	second.click()
	expect(document.activeElement).toBe(second)
	expect(second.getAttribute("aria-current")).toBe("true")
	expect(second.querySelector(".preset-card-title")!.textContent).toBe(chosenName())
	const star = document.querySelectorAll<HTMLButtonElement>(".preset-favourite")[1]
	const label = star.getAttribute("aria-label")
	star.focus()
	star.click()
	expect(star.isConnected).toBe(false)
	expect(document.activeElement?.getAttribute("aria-label")).toBe(label)
	expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true")
})