import { PUBLISHED_PRESETS } from "../source/services/preset-files"
// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { runUI } from "./native-ui"
import { EVENT_SUBMIT } from "audiobus/events/event-constants"
import { createStateURL } from "../source/libs/location"
import {
	completePresets,
	presetSetup,
	ACTIVITY_PRESETS
} from "../source/components/graph/preset-catalogue"
import startPage from "../index.html?raw"
import arcanaPreset from "../presets/hardware/arcana/strum.json?raw"
import songPreset from "../presets/songs/twinkle-twinkle-little-star.json?raw"
import { createEmptySetup } from "../source/services/empty-setup"
import { parsePresetPage } from "../source/services/preset-page"
import { DEFAULT_PRESET_LIBRARY } from "../../../packages/audiobus/io/transformer-presets"
import { parsePresetLibrary } from "../../../packages/audiobus/io/preset-library"
import { DRUM_GENRES } from "../../../packages/audiobus/io/outputs/drum-accompaniment-settings"
import { DRUM_GROOVES } from "../../../packages/audiobus/timing/drum-patterns"
import { EFFECT_REGISTRY } from "../../../packages/audiobus/effects/effect-registry"
import {
	createContextSetup,
	createStartContexts,
	START_CONTEXTS,
	START_SUGGESTIONS
} from "../source/services/start-contexts"

/** Finds a card the way a person would: by searching, then reading the result cards. */
async function findCard(scope: ParentNode, text: string) {
	const search = scope.querySelector<HTMLInputElement>(".preset-search input")!
	await runUI(async () => {
		search.value = text
		search.dispatchEvent(new Event("input", { bubbles: true }))
	})
	return [...scope.querySelectorAll<HTMLButtonElement>("nav .preset-card-inspect")].find(
		(button) => button.querySelector(".preset-card-title")?.textContent === text
	)!
}

const views: ReturnType<typeof createStartContexts>[] = []
it("loads every Write genre with connected effects and supported parameter values", () => {
	for (const context of START_CONTEXTS.filter((context) => context.name.startsWith("Write "))) {
		const setup = createContextSetup(context)
		const effects = setup.devices.filter((device) =>
			device.definition.type?.startsWith("effect:")
		)
		expect(effects.length, context.name).toBeGreaterThan(0)
		for (const device of effects) {
			const effect = EFFECT_REGISTRY.find(
				(effect) => `effect:${effect.id}` === device.definition.type
			)!
			expect(effect, context.name).toBeDefined()
			expect(
				setup.chains.some((chain) => chain.outputs.includes(device.id)),
				`${context.name}: ${device.id}`
			).toBe(true)
			for (const [id, value] of Object.entries(device.definition.options!)) {
				if (id === "mix") {
					expect(value).toBeGreaterThan(0)
					expect(value).toBeLessThanOrEqual(1)
					continue
				}
				const parameter = effect.parameters.find((parameter) => parameter.id === id)!
				expect(parameter, `${context.name}: ${id}`).toBeDefined()
				if (parameter.choices) {
					expect(parameter.choices.map((choice) => choice.value)).toContain(value)
				} else {
					expect(value).toBeGreaterThanOrEqual(parameter.min!)
					expect(value).toBeLessThanOrEqual(parameter.max!)
				}
			}
		}
		const published = ACTIVITY_PRESETS.find((preset) => preset.id === `activity:${context.id}`)!
		expect(presetSetup(published).devices).toEqual(setup.devices)
	}
})

const mountStartContexts: typeof createStartContexts = (...args) => {
	const view = createStartContexts(...args)
	views.push(view)
	return view
}
beforeEach(() => {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	})
})
afterEach(() => {
	views.splice(0).forEach((view) => view.destroy())
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})

it("shares every activity and factory preset with the browser, including older saved libraries", () => {
	const presets = completePresets([])
	expect(presets).toHaveLength(PUBLISHED_PRESETS.length)
	for (const context of START_CONTEXTS) {
		const preset = presets.find((item) => item.id === `activity:${context.id}`)!
		expect(preset.description).toBe(context.description)
		expect(preset.useCase).toBe(context.next)
		expect(presetSetup(preset)).toMatchObject(createContextSetup(context))
	}
	expect(
		ACTIVITY_PRESETS.find((item) => item.id === "activity:drum-and-bass")!.useCase
	).toContain("170 BPM")
})

it("uses the same preset browser on the splash and retains the selected sound setup", async () => {
	document.body.innerHTML = startPage.match(
		/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
	)![0]
	const root = document.querySelector<HTMLElement>("#start-dialog")!
	let picker: ReturnType<typeof createStartContexts>
	const onStart = vi.fn()
	await runUI(async () => {
		picker = mountStartContexts(root, onStart)
	})
	const browser = root.querySelector<HTMLElement>(".preset-browser-inline")!
	expect(browser).toBeTruthy()
	expect(document.querySelector("dialog.preset-browser")).toBeNull()
	expect(root.querySelector(".preset-browse")).toBeNull()
	const card = await findCard(browser, "Write drum and bass")
	await runUI(async () => {
		card.click()
	})
	expect(browser.querySelector(".preset-preview")!.textContent).toContain("170 BPM")
	expect(browser.querySelector(".preset-preview")!.textContent).toContain(
		"Moog + Drum Accompaniment"
	)
	expect(browser.querySelector<HTMLButtonElement>(".preset-apply-button")!.disabled).toBe(false)
	await runUI(async () => {
		browser.querySelector<HTMLButtonElement>(".preset-apply-button")!.click()
	})
	expect(picker!.getSetup()?.id).toBe("drum-and-bass")
	expect(onStart).toHaveBeenCalledExactlyOnceWith(picker!.getSetup())
	expect(root.querySelector(".start-preset-actions")).toBeNull()
})

it("preloads URL presets as the main start choice and keeps other presets available", async () => {
	document.body.innerHTML = startPage.match(
		/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
	)![0]
	const root = document.querySelector<HTMLElement>("#start-dialog")!
	const onStart = vi.fn()
	const picker = mountStartContexts(root, onStart)
	const preset = parsePresetPage(arcanaPreset)
	picker.setPresetPage(preset)
	expect(root.querySelector<HTMLElement>("#start-room-context")!.hidden).toBe(true)
	expect(root.querySelector<HTMLElement>("#start-preset-context")!.hidden).toBe(false)
	expect(root.querySelector("#start-preset-name")!.textContent).toBe(preset.name)
	expect(root.querySelector("#start-preset-description")!.textContent).toBe(preset.description)
	const start = root.querySelector<HTMLButtonElement>(".btn-continue-session")!
	expect(start.textContent?.trim()).toBe("Start this preset")
	expect(start.disabled).toBe(false)
	const submit = vi.fn((event: Event) => event.preventDefault())
	start.form!.addEventListener(EVENT_SUBMIT, submit)
	start.click()
	expect(submit).toHaveBeenCalledOnce()
	expect(onStart).not.toHaveBeenCalled()
	const toggle = root.querySelector<HTMLButtonElement>("#show-start-presets")!
	expect(toggle.textContent?.trim()).toBe("Load another preset")
	toggle.click()
	expect(root.querySelector<HTMLElement>("#start-presets-content")!.hidden).toBe(false)
	const another = await findCard(root, "Write drum and bass")
	another.click()
	await runUI(async () => {
		root.querySelector<HTMLButtonElement>(".preset-apply-button")!.click()
	})
	expect(onStart).toHaveBeenCalledExactlyOnceWith(picker.getSetup())
	expect(picker.getSetup()?.id).toBe("drum-and-bass")
	toggle.click()
	expect(toggle.textContent?.trim()).toBe("Load another preset")
	expect(
		root
			.querySelector<HTMLAnchorElement>('.start-footer a[href$="presets/"]')!
			.getAttribute("href")
	).toBe("%BASE_URL%presets/")
})

it("presents the selected song as a focused click-to-start page", () => {
	document.body.innerHTML = startPage.match(
		/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
	)![0]
	const root = document.querySelector<HTMLElement>("#start-dialog")!
	const onStart = vi.fn()
	const picker = mountStartContexts(root, onStart)
	const song = parsePresetPage(songPreset)
	picker.setPresetPage(song)
	expect(root.dataset.startContext).toBe("song")
	expect(root.getAttribute("aria-labelledby")).toBe("start-preset-name")
	expect(root.querySelector("#start-preset-name")?.textContent).toBe(song.name)
	expect(root.querySelector("#start-preset-label")?.textContent).toBe("Ready to play")
	expect(root.querySelector(".btn-continue-session span")?.textContent).toBe("Start playing")
	expect(root.querySelector<HTMLElement>("#start-wizard")?.hidden).toBe(true)
	expect(root.querySelector<HTMLElement>("#show-start-presets")?.hidden).toBe(true)
	const choices = [...root.querySelectorAll<HTMLElement>(".start-footer > *")].filter(
		(item) => !item.hidden
	)
	expect(choices).toHaveLength(1)
	expect(choices[0].textContent).toBe("Choose another song")
	expect(onStart).not.toHaveBeenCalled()
})

it("covers the percussion genres with valid grooves and connected sound outputs", () => {
	const covered = new Set<string>()
	for (const context of START_CONTEXTS.filter(
		(context) => context.category === "Genres" && context.id !== "ambient"
	)) {
		const setup = createContextSetup(context)
		const drums = setup.devices.find(
			(device) =>
				device.definition.type === "drum-accompaniment" ||
				device.definition.type === "tr808"
		)!
		expect(drums, context.name).toBeDefined()
		if (drums.definition.type === "drum-accompaniment") {
			const { genre, groove } = drums.definition.options!
			expect(
				DRUM_GENRES[genre as keyof typeof DRUM_GENRES].grooves as readonly string[]
			).toContain(groove)
			expect(DRUM_GROOVES[groove]).toBeDefined()
			expect(setup.chains[0].outputs).toContain(drums.id)
			if (genre !== "percussion") {
				expect(
					setup.devices.some((device) => device.id === "synth" && device.id !== drums.id)
				).toBe(true)
			}
			covered.add(genre)
		} else {
			expect(
				setup.chains.some((chain) => chain.outputs.includes(drums.id)),
				context.name
			).toBe(true)
			expect(
				setup.devices.some((device) => device.id === "synth" && device.id !== drums.id)
			).toBe(true)
		}
	}
	expect([...covered].sort()).toEqual(
		Object.keys(DRUM_GENRES)
			.filter((genre) => genre !== "transitions")
			.sort()
	)
})

it("starts saved setups directly and disables the primary action while starting", async () => {
	const setup = createContextSetup(
		START_CONTEXTS.find((context) => context.id === "drum-and-bass")!
	)
	localStorage.setItem(
		"harmoneasy.preset-library.v1",
		JSON.stringify({ ...DEFAULT_PRESET_LIBRARY, setups: [setup] })
	)
	document.body.innerHTML = startPage.match(
		/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
	)![0]
	const dialog = document.querySelector<HTMLElement>("#start-dialog")!
	let finish!: () => void
	const onStart = vi.fn(
		() =>
			new Promise<void>((resolve) => {
				finish = resolve
			})
	)
	await runUI(async () => {
		mountStartContexts(dialog, onStart)
	})
	const saved = [...dialog.querySelectorAll<HTMLButtonElement>("nav .preset-card-inspect")].find(
		(button) => button.querySelector(".preset-card-title")!.textContent === setup.name
	)!
	await runUI(async () => {
		saved.click()
	})
	const start = dialog.querySelector<HTMLButtonElement>(".preset-apply-button")!
	await runUI(async () => {
		start.click()
	})
	expect(onStart).toHaveBeenCalledExactlyOnceWith(setup)
	expect(start.disabled).toBe(true)
	expect(start.textContent).toBe("Starting…")
	await runUI(async () => {
		start.click()
	})
	expect(onStart).toHaveBeenCalledOnce()
	await runUI(async () => {
		finish()
	})
})

it("combines type, tags and search filters without a genre dropdown", async () => {
	localStorage.setItem(
		"harmoneasy.preset-library.v1",
		JSON.stringify({ ...DEFAULT_PRESET_LIBRARY, presets: [] })
	)
	document.body.innerHTML = startPage.match(
		/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
	)![0]
	const dialog = document.querySelector<HTMLElement>("#start-dialog")!
	mountStartContexts(dialog)
	const filters = [...document.querySelectorAll<HTMLElement>(".preset-filter ui-select")]
	expect(filters).toHaveLength(2)
	expect(
		[...document.querySelectorAll(".preset-filter")].some((label) =>
			label.textContent?.includes("All genres")
		)
	).toBe(false)
	filters[0].dispatchEvent(new CustomEvent("valuechange", { detail: { value: "Genres" } }))
	const tag = () => document.querySelector<HTMLElement>('[data-tag="sounds:moog"]')!
	tag().dispatchEvent(new CustomEvent("checkedchange", { detail: { value: true } }))
	expect(
		[...dialog.querySelectorAll(".preset-active-filter")].map((chip) => chip.textContent)
	).toEqual(["Genres", "Moog"])
	const names = () =>
		[...dialog.querySelectorAll("nav .preset-card-title")].map((title) => title.textContent)
	expect(names()).toContain("Write drum and bass")
	expect(names()).not.toContain("Write disco")
	const search = dialog.querySelector<HTMLInputElement>(".preset-search input")!
	search.value = "170"
	search.dispatchEvent(new Event("input"))
	expect(names()).toEqual(["Write drum and bass"])
	dialog.querySelector<HTMLButtonElement>(".preset-clear-filters")!.click()
	expect(dialog.querySelector(".preset-result-count")?.textContent).toBe(
		`${completePresets([]).length} presets`
	)
})
it("starts each genre with its sound output and independent settings", () => {
	for (const [id, type, drumType] of [
		["acid-house", "tb303", "tr808"],
		["acid-techno", "tb303", "tr808"],
		["techno", "moog", "tr808"],
		["dub", "webclap:com.plinken.organ", "drum-accompaniment"],
		["disco", "webclap:com.plinken.piano", "drum-accompaniment"]
	]) {
		const setup = createContextSetup(START_CONTEXTS.find((context) => context.id === id)!)
		expect(setup.devices.find((device) => device.id === "synth")!.definition).toEqual({
			factory: "output",
			type
		})
		expect(setup.chains[0].outputs).toContain("synth")
		const drums = setup.devices.find((device) => device.definition.type === drumType)!
		expect(drums, id).toBeDefined()
		if (drumType === "drum-accompaniment") {
			expect(drums.definition).toEqual({
				factory: "output",
				type: "drum-accompaniment",
				options:
					id === "dub"
						? { genre: "reggae", groove: "reggae" }
						: { genre: "electronic", groove: "disco" }
			})
			expect(setup.chains[0].outputs).toContain(drums.id)
		} else {
			expect(setup.chains.some((chain) => chain.outputs.includes(drums.id))).toBe(true)
		}
	}
	const ambient = START_CONTEXTS.find((context) => context.id === "ambient")!
	const pad = createContextSetup(ambient).devices.find(
		(device) => device.id === "synth"
	)!.definition
	expect(pad.factory).toBe("polyphonic")
	expect(
		createContextSetup(ambient).devices.some(
			(device) => device.definition.type === "drum-accompaniment"
		)
	).toBe(false)
	expect(pad.options).toMatchObject({
		shape: "triangle",
		attack: 0.8,
		release: 3,
		filterCutOff: 1200
	})
	pad.options!.release = 0
	expect(
		createContextSetup(ambient).devices.find((device) => device.id === "synth")!.definition
			.options!.release
	).toBe(3)
	expect(createEmptySetup().devices.find((device) => device.id === "synth")!.definition).toEqual({
		factory: "polyphonic"
	})
})

it("hides the browser until Presets is clicked and retains session actions", async () => {
	document.body.innerHTML = startPage.match(
		/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
	)![0]
	const dialog = document.querySelector<HTMLElement>("#start-dialog")!
	await runUI(async () => {
		mountStartContexts(dialog)
	})
	const content = dialog.querySelector<HTMLElement>("#start-presets-content")!
	const toggle = dialog.querySelector<HTMLButtonElement>("#show-start-presets")!
	expect(content.hidden).toBe(true)
	expect(toggle.textContent?.trim()).toBe("Presets")
	expect(toggle.getAttribute("aria-expanded")).toBe("false")
	expect(toggle.type).toBe("button")
	toggle.click()
	expect(content.hidden).toBe(false)
	expect(toggle.textContent?.trim()).toBe("Close presets")
	expect(toggle.getAttribute("aria-expanded")).toBe("true")
	expect(document.activeElement).toBe(dialog.querySelector(".preset-search input"))
	toggle.click()
	expect(content.hidden).toBe(true)
	expect(toggle.textContent?.trim()).toBe("Presets")
	expect(dialog.querySelector("#start-contexts")).toBeNull()
	expect(dialog.querySelector(".preset-browse")).toBeNull()
	expect(dialog.querySelector(".start-preset-actions")).toBeNull()
	expect(dialog.querySelectorAll(".preset-apply-button")).toHaveLength(1)
	expect(dialog.querySelector(".preset-apply-button")!.textContent).toBe("Start preset")
	expect(dialog.textContent).not.toContain("Choose this preset, then")
	expect(dialog.querySelector(".preset-search input")).toBeTruthy()
	expect(document.querySelectorAll(".preset-filter ui-select")).toHaveLength(2)
	const empty = dialog.querySelector<HTMLButtonElement>(".btn-start-empty")!
	const session = dialog.querySelector<HTMLButtonElement>(".btn-continue-session")!
	expect(empty.textContent?.trim()).toBe("Start empty")
	expect(empty.value).toBe("empty")
	expect(session.textContent?.trim()).toBe("Continue session")
	expect(session.value).toBe("session")
	expect(session.hidden).toBe(false)
	expect(session.closest("[hidden], details")).toBeNull()
	const wizard = dialog.querySelector<HTMLButtonElement>("#start-wizard")!
	expect(wizard.textContent?.trim()).toBe("Help me choose")
	expect(wizard.closest("[hidden], details")).toBeNull()
	expect(dialog.querySelector('.start-footer a[href$="presets/"]')?.textContent).toBe(
		"Browse preset pages"
	)
	expect(empty.form?.id).toBe("start-form")
	expect(session.form).toBe(empty.form)
	const submit = vi.fn((event: SubmitEvent) => event.preventDefault())
	session.form!.addEventListener(EVENT_SUBMIT, submit)
	session.click()
	expect(submit).toHaveBeenCalledOnce()
	expect((submit.mock.calls[0][0].submitter as HTMLButtonElement).value).toBe("session")
	expect(dialog.querySelector("form form")).toBeNull()
	expect(createEmptySetup().chains[0].steps).toEqual([])
	// Nothing to perform yet, so the empty start must not open a control surface.
	expect(createEmptySetup().chains[0].options.controlSurfaces).toBeUndefined()
})

it("provides restorable contexts with valid routing and independent transformer settings", () => {
	expect(START_CONTEXTS.length).toBeGreaterThanOrEqual(40)
	expect(new Set(START_CONTEXTS.map((context) => context.id)).size).toBe(START_CONTEXTS.length)
	for (const context of START_CONTEXTS) {
		const setup = createContextSetup(context)
		expect(() =>
			parsePresetLibrary(JSON.stringify({ ...DEFAULT_PRESET_LIBRARY, setups: [setup] }))
		).not.toThrow()
		expect(setup.chains[0].inputs).toEqual(["computer-keyboard", "keyboard"])
		expect(setup.chains[0].outputs).toContain("synth")
	}
	const live = START_CONTEXTS.find((context) => context.id === "live")!
	const first = createContextSetup(live)
	first.chains[0].steps[0].config.root = 9
	expect(createContextSetup(live).chains[0].steps[0].config.root).toBe(0)
	expect(
		createContextSetup(START_CONTEXTS.find((context) => context.id === "convert")!).chains[0]
			.steps
	).toEqual([])
})

it("offers Continue for a saved workspace without replacing its bookmark", () => {
	const originalHash = window.location.hash
	try {
		window.location.hash = createStateURL({ io: "saved-workspace" }, "http://localhost/").hash
		const bookmark = window.location.hash
		document.body.innerHTML = startPage.match(
			/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
		)![0]
		const dialog = document.querySelector<HTMLElement>("#start-dialog")!
		mountStartContexts(dialog)
		expect(dialog.querySelector<HTMLButtonElement>(".btn-continue-session")!.hidden).toBe(false)
		expect(dialog.querySelector(".btn-start-empty")!.classList.contains("primary")).toBe(false)
		expect(window.location.hash).toBe(bookmark)
	} finally {
		window.location.hash = originalHash
	}
})

it("keeps every goal suggestion mapped to available activity presets", () => {
	for (const suggestion of START_SUGGESTIONS) {
		expect(
			suggestion.contexts.every((id) =>
				ACTIVITY_PRESETS.some((preset) => preset.id === `activity:${id}`)
			)
		).toBe(true)
	}
})

it("searches the shared browser by activity descriptions and next actions", async () => {
	document.body.innerHTML = startPage.match(
		/<ag-dialog id="start-dialog"[\s\S]*?<\/ag-dialog>/
	)![0]
	const root = document.querySelector<HTMLElement>("#start-dialog")!
	let picker: ReturnType<typeof createStartContexts>
	await runUI(async () => {
		picker = mountStartContexts(root)
	})
	expect(picker!.getSetup()).toBeUndefined()
	const search = document.querySelector<HTMLInputElement>(".preset-search input")!
	await runUI(async () => {
		search.value = "classroom"
		search.dispatchEvent(new Event("input", { bubbles: true }))
	})
	const cards = [...document.querySelectorAll<HTMLElement>(".preset-browser nav .preset-card")]
	expect(cards.length).toBeGreaterThan(0)
	expect(cards.every((card) => card.textContent!.toLowerCase().includes("classroom"))).toBe(true)
	const classroom = cards
		.map((card) => card.querySelector<HTMLButtonElement>(".preset-card-inspect")!)
		.find((card) => card.textContent!.includes("Synchronise a classroom"))!
	await runUI(async () => {
		classroom.click()
	})
	expect(document.querySelector(".preset-preview")!.textContent).toContain("use Shared room")
	await runUI(async () => {
		document.querySelector<HTMLButtonElement>(".preset-apply-button")!.click()
	})
	expect(picker!.getSetup()?.id).toBe("classroom")
})

it("starts factory genre presets with the same sound outputs as their activity presets", () => {
	for (const preset of DEFAULT_PRESET_LIBRARY.presets.filter(
		(item) => item.category === "Genres"
	)) {
		const context = START_CONTEXTS.find(
			(item) => item.category === "Genres" && item.presets.includes(preset.id)
		)!
		expect(context, preset.name).toBeDefined()
		const setup = presetSetup(preset)
		const expected = createContextSetup(context)
		expect(setup.devices).toEqual(expected.devices)
		expect(setup.chains[0].outputs).toEqual(expected.chains[0].outputs)
		expect(setup.chains[0].steps).toEqual(preset.steps)
		expect(setup.chains[0].options.name).toBe(preset.name)
	}
})

it("keeps accessibility presets focused and free of instrument outputs", () => {
	const presets = completePresets([]).filter((preset) => preset.category === "Accessibility")
	expect(presets.map((preset) => preset.name)).toEqual([
		"Describe and read out",
		"Show notation",
		"Vibrate on notes",
		"Describe chords in text",
		"See and feel notes"
	])
	for (const preset of presets) {
		const setup = presetSetup(preset)
		const outputs = setup.devices.filter(
			(device) => device.direction === "output" && device.definition.factory !== "external"
		)
		expect(outputs.length).toBeGreaterThan(0)
		expect(outputs.length).toBeLessThanOrEqual(2)
		expect(outputs.every((device) => device.definition.factory === "output")).toBe(true)
		expect(
			outputs.some((device) =>
				["polyphonic", "instrument"].includes(device.definition.factory)
			)
		).toBe(false)
		expect(setup.chains[0].outputs).toEqual([...outputs.map((device) => device.id), "ui"])
	}
	expect(
		presetSetup(presets[0])
			.devices.filter((device) => device.direction === "output")
			.map((device) => device.definition.type)
	).toEqual(["describe", "speech-synthesis", "ui"])
})