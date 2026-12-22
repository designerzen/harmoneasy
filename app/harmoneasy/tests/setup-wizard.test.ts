// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { isDialogOpen, loadDialogGadget } from "control-surface/dialog"
import { createSetupWizard } from "../source/services/setup-wizard"
import { PUBLISHED_PRESETS } from "../source/services/preset-files"
import {
	accessForPeople,
	accessNeeds,
	ACCESS_TOGGLES,
	DEFAULT_PEOPLE,
	rankPresets,
	type WizardPeople
} from "../source/services/setup-people"
import { parseAccessProfile } from "../source/services/access-profile"
import type { PresetAudience } from "../source/services/preset-audience"
import {
	designSetup,
	validateWizardAnswers,
	WIZARD_GOALS,
	WIZARD_FEEDBACK,
	WIZARD_INPUTS,
	wizardContexts,
	type WizardAnswers
} from "../source/services/setup-designer"
import { parsePresetLibrary } from "../../../packages/audiobus/io/preset-library"
import { START_CONTEXTS, createContextSetup } from "../source/services/start-context-catalogue"

const defaults: WizardAnswers = {
	goal: "play",
	contextId: "first-notes",
	inputs: ["screen"],
	feedback: "sound",
	pace: "suggested"
}
// happy-dom rejects the accessible-gadgets feedback pulse when it cancels a running animation.
Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [] })
beforeAll(loadDialogGadget)
const settled = () => new Promise((resolve) => setTimeout(resolve))

let wizard: ReturnType<typeof createSetupWizard> | undefined
afterEach(() => {
	wizard?.destroy()
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})

it("builds valid routing and controls for every offered activity and feedback choice", () => {
	for (const goal of WIZARD_GOALS) {
		for (const context of wizardContexts(goal.id)) {
			for (const feedback of WIZARD_FEEDBACK) {
				const { setup } = designSetup({
					...defaults,
					goal: goal.id,
					contextId: context.id,
					feedback: feedback.id,
					inputs: ["gamepad"]
				})
				expect(() =>
					parsePresetLibrary(
						JSON.stringify({
							format: "harmoneasy-preset-library",
							version: 1,
							presets: [],
							setups: [setup]
						})
					)
				).not.toThrow()
				for (const chain of setup.chains) {
					for (const surface of chain.options.controlSurfaces ?? []) {
						for (const connection of surface.connections) {
							expect(chain.outputs).toContain(connection.componentId)
						}
					}
				}
			}
		}
	}
})

it("changes instruments, patterns, drums and tempo with the selected activity", () => {
	const bass = designSetup({ ...defaults, goal: "write", contextId: "bass", pace: "slow" }).setup
	const techno = designSetup({ ...defaults, goal: "genre", contextId: "techno" }).setup
	expect(bass.chains[0].steps).not.toEqual(techno.chains[0].steps)
	expect(bass.clock?.bpm).toBe(75)
	expect(techno.clock?.bpm).toBe(134)
	expect(techno.devices.some((device) => device.definition.type === "drum-accompaniment")).toBe(
		true
	)
	expect(bass.devices).not.toEqual(techno.devices)
})

it("removes all musical sound for silent feedback and preserves accessibility activities", () => {
	const silent = designSetup({
		...defaults,
		goal: "genre",
		contextId: "techno",
		feedback: "text"
	}).setup
	expect(
		silent.devices
			.filter((device) => device.direction === "output")
			.map((device) => device.definition.type)
	).toEqual(["ui", "describe"])
	expect(silent.chains[0].options.controlSurfaces).toBeUndefined()
	const tactile = designSetup({ ...defaults, goal: "access", contextId: "notation-touch" })
	expect(tactile.setup.devices.some((device) => device.definition.type === "vibrator")).toBe(true)
	expect(tactile.instructions.join(" ")).toContain("Some devices cannot vibrate")
})

it("adds real gamepad routing, leaves MIDI connection explicit, and shows notation for score workflows", () => {
	const gamepad = designSetup({ ...defaults, inputs: ["gamepad"] }).setup
	expect(gamepad.chains[0].inputs).toContain("wizard-gamepad")
	expect(gamepad.devices.find((device) => device.id === "wizard-gamepad")?.definition.type).toBe(
		"gamepad-music"
	)
	expect(designSetup({ ...defaults, inputs: ["midi"] }).instructions[0]).toContain(
		"choose it in MIDI Devices"
	)
	const score = designSetup({
		...defaults,
		goal: "file",
		contextId: "midi-to-score",
		inputs: ["gamepad"]
	})
	expect(score.setup.devices.some((device) => device.definition.type === "notation")).toBe(true)
	expect(score.setup.devices.some((device) => device.id === "wizard-gamepad")).toBe(false)
})

it("rejects invented or mismatched AI answers without altering the factory setup", () => {
	const before = createContextSetup(START_CONTEXTS.find((context) => context.id === "techno")!)
	expect(() => validateWizardAnswers({ ...defaults, contextId: "techno" })).toThrow(
		"supported setup"
	)
	expect(() => validateWizardAnswers({ ...defaults, inputs: ["invented-device"] })).toThrow(
		"supported setup"
	)
	expect(() => validateWizardAnswers(null)).toThrow()
	expect(() => validateWizardAnswers({ ...defaults, inputs: [] })).toThrow()
	expect(() => validateWizardAnswers({ ...defaults, inputs: ["screen", "screen"] })).toThrow()
	designSetup({ ...defaults, goal: "genre", contextId: "techno", feedback: "text" })
	expect(createContextSetup(START_CONTEXTS.find((context) => context.id === "techno")!)).toEqual(
		before
	)
})

it("routes all selected inputs together through a valid setup", () => {
	const { setup, instructions } = designSetup({
		...defaults,
		inputs: WIZARD_INPUTS.map((item) => item.id)
	})
	for (const input of WIZARD_INPUTS.filter((item) => !["screen", "midi"].includes(item.id))) {
		const id = `wizard-${input.id}`
		expect(setup.devices.find((device) => device.id === id)?.definition.type).toBe(
			input.id === "gamepad" ? "gamepad-music" : input.id
		)
		for (const chain of setup.chains) {
			expect(chain.inputs).toContain(id)
		}
	}
	expect(instructions.join(" ")).toContain("choose it in MIDI Devices")
	expect(instructions.join(" ")).toContain("Allow camera access")
	expect(() =>
		parsePresetLibrary(
			JSON.stringify({
				format: "harmoneasy-preset-library",
				version: 1,
				presets: [],
				setups: [setup]
			})
		)
	).not.toThrow()
})

const people = (patch: Partial<WizardPeople> = {}): WizardPeople => ({
	...DEFAULT_PEOPLE,
	...patch
})
const audience = (patch: PresetAudience): { audience: PresetAudience } => ({ audience: patch })

it("ranks a young child with a game controller and one player by fit, hiding unplayable presets", () => {
	const entries = [
		{ id: "bands", ...audience({ players: { min: 10, max: 30 }, ages: ["adult"] }) },
		{ id: "teen-solo", ...audience({ players: { min: 1, max: 1 }, ages: ["teen"] }) },
		{
			id: "hard-pad",
			...audience({
				worksWith: ["gamepad"],
				players: { min: 1, max: 1 },
				ages: ["young-child"],
				difficulty: 3
			})
		},
		{ id: "needs-piano", ...audience({ requires: ["midi"], ages: ["young-child"] }) },
		{
			id: "easy-pad",
			...audience({
				requires: ["gamepad"],
				players: { min: 1, max: 1 },
				ages: ["young-child"],
				difficulty: 1
			})
		}
	]
	const ranked = rankPresets(
		entries,
		people({ who: "young-child", group: "solo", devices: ["screen", "gamepad"] })
	)
	expect(ranked.map(({ entry }) => entry.id)).toEqual([
		"easy-pad",
		"hard-pad",
		"teen-solo",
		"bands"
	])
	// Without the controller the pad-only preset can no longer be played.
	expect(
		rankPresets(entries, people({ who: "young-child", devices: ["screen"] })).map(
			({ entry }) => entry.id
		)
	).not.toContain("easy-pad")
})

it("lets a group or a teenager change the order, and keeps catalogue order on ties", () => {
	const entries = [
		{ id: "first", ...audience({ players: { min: 1, max: 1 } }) },
		{ id: "class", ...audience({ players: { min: 6, max: 30 } }) },
		{ id: "second", ...audience({ players: { min: 1, max: 1 } }) }
	]
	expect(rankPresets(entries, people({ group: "group" })).map(({ entry }) => entry.id)).toEqual([
		"class",
		"first",
		"second"
	])
	expect(rankPresets(entries, people()).map(({ entry }) => entry.id)).toEqual([
		"first",
		"second",
		"class"
	])
	const ages = [
		{ id: "adult-only", ...audience({ ages: ["adult"] }) },
		{ id: "kids", ...audience({ ages: ["child"] }) }
	]
	expect(rankPresets(ages, people({ who: "grown" })).map(({ entry }) => entry.id)).toEqual([
		"adult-only",
		"kids"
	])
})

it("ranks the published presets for a young child with a game controller, playable and age-fit first", () => {
	const published = PUBLISHED_PRESETS.map(({ preset, page }) => ({
		preset,
		audience: page.catalogue?.audience
	}))
	const ranked = rankPresets(
		published,
		people({ who: "young-child", group: "solo", devices: ["screen", "gamepad"] })
	)
	expect(ranked.length).toBeGreaterThan(3)
	for (const { entry } of ranked) {
		expect(entry.audience?.requires ?? []).not.toEqual(expect.arrayContaining(["midi"]))
	}
	const top = ranked.slice(0, 3).map(({ entry }) => entry.audience)
	for (const fit of top) {
		// Omitted ages mean every age; a narrower list must still include young children.
		if (fit?.ages?.length) {
			expect(fit.ages).toContain("young-child")
		}
		expect(fit?.difficulty).toBe(1)
		expect((fit?.players?.min ?? 1) <= 1).toBe(true)
	}
	expect(ranked[0].score).toBeGreaterThanOrEqual(ranked[ranked.length - 1].score)
})

it("ranks true multiplayer presets first for a few people, and one-switch presets for switch users", () => {
	const published = PUBLISHED_PRESETS.map(({ preset, page }) => ({
		preset,
		audience: page.catalogue?.audience
	}))
	const few = rankPresets(
		published,
		people({ who: "grown", group: "few", devices: ["screen", "gamepad"] })
	)
	for (const { entry } of few.slice(0, 3)) {
		expect(entry.audience?.players?.min).toBeGreaterThan(1)
	}
	const switchUsers = rankPresets(
		published,
		people({ who: "needs-help", toggles: ["one-switch"], group: "solo" })
	)
	for (const { entry } of switchUsers.slice(0, 3)) {
		expect(entry.audience?.access).toContain("one-switch")
	}
})

it("does not penalise a solo preset that two people can share when two people play", () => {
	const entries = [
		{ id: "solo", ...audience({ players: { min: 1, max: 1 } }) },
		{ id: "shared", ...audience({ players: { min: 1, max: 2 } }) },
		{ id: "band", ...audience({ players: { min: 2, max: 8 } }) }
	]
	expect(rankPresets(entries, people({ group: "few" })).map(({ entry }) => entry.id)).toEqual([
		"band",
		"shared",
		"solo"
	])
})

it("maps every access toggle to a preset access need, and only for people who need help", () => {
	expect(
		ACCESS_TOGGLES.map(({ id }) => accessNeeds({ who: "needs-help", toggles: [id] })[0])
	).toEqual([
		"low-vision",
		"blind",
		"hard-of-hearing",
		"deaf",
		"one-switch",
		"limited-reach",
		"cognitive"
	])
	expect(accessNeeds({ who: "child", toggles: ["cant-see"] })).toEqual([])
})

it("turns access toggles into access-profile settings the app already understands", () => {
	expect(accessForPeople(people({ who: "grown" })).profile).toBeUndefined()
	const sight = accessForPeople(
		people({ who: "needs-help", toggles: ["hard-to-see", "one-switch"] })
	)
	expect(sight.sensory).toBe("none")
	expect(sight.profile).toMatchObject({
		contrast: "high",
		targetSize: "xlarge",
		fontScale: "xlarge",
		focusIndicator: "maximum",
		scanMode: "auto-1-switch",
		auditoryCue: "tone"
	})
	expect(accessForPeople(people({ who: "needs-help", toggles: ["cant-see"] })).sensory).toBe(
		"low-vision"
	)
	const deaf = accessForPeople(people({ who: "needs-help", toggles: ["cant-hear"] }))
	expect(deaf.sensory).toBe("deaf-tactile")
	expect(deaf.profile?.beatFlash).toBe(true)
	expect(
		accessForPeople(people({ who: "needs-help", toggles: ["hard-to-reach", "keep-simple"] }))
			.profile
	).toMatchObject({ dwellMs: 900, reducedMotion: "reduce", padCount: 4, targetSize: "xlarge" })
	expect(accessForPeople(people({ who: "young-child" })).profile).toMatchObject({
		targetSize: "large",
		fontScale: "large",
		padCount: 4
	})
	for (const toggle of ACCESS_TOGGLES) {
		const { profile } = accessForPeople(people({ who: "needs-help", toggles: [toggle.id] }))
		expect(parseAccessProfile(profile)).toEqual(profile)
	}
})

// --- The dialog ---------------------------------------------------------------------------

const fire = (node: Element | null | undefined, type: string, value: unknown) =>
	node!.dispatchEvent(new CustomEvent(type, { detail: { value }, bubbles: true }))

function mount(options?: Parameters<typeof createSetupWizard>[2]) {
	const trigger = document.createElement("button")
	document.body.append(trigger)
	const start = vi.fn()
	wizard = createSetupWizard(trigger, start, options)
	const host = wizard.element
	// The open panel can leave its host, so look in the whole document.
	const dialog = document
	trigger.click()
	const next = () => dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	const back = () => dialog.querySelector<HTMLButtonElement>("[data-back]")!.click()
	const pick = (id: string) =>
		fire(
			dialog.querySelector(`[data-choice="${id}"] ui-radio`)!.closest("ui-radio-group"),
			"valuechange",
			id
		)
	const toggle = (id: string, on: boolean) =>
		fire(dialog.querySelector(`[data-toggle="${id}"] ui-switch`), "checkedchange", on)
	const tick = (id: string, on: boolean) =>
		fire(
			dialog
				.querySelector(`[data-choice="${id}"]`)!
				.parentElement!.querySelector("ui-checkbox"),
			"checkedchange",
			on
		)
	const ticked = (id: string) =>
		dialog
			.querySelector(`[data-choice="${id}"]`)!
			.parentElement!.querySelector("ui-checkbox")!
			.hasAttribute("default-checked")
	const title = () => dialog.querySelector("h3")!.textContent
	const names = () =>
		[...dialog.querySelectorAll(".wizard-result h4")].map((heading) => heading.textContent)
	const press = (text: string) =>
		[...dialog.querySelectorAll("button")]
			.find((button) => button.textContent === text)!
			.click()
	return {
		trigger,
		host,
		dialog,
		start,
		next,
		back,
		pick,
		toggle,
		tick,
		ticked,
		title,
		names,
		press
	}
}

it("asks three plain questions with defaults, then offers three big results", () => {
	const ui = mount()
	expect(ui.title()).toBe("How many people are playing?")
	expect(
		ui.dialog.querySelector("[data-back]")!.closest("ag-button")!.hasAttribute("hidden")
	).toBe(true)
	expect(
		[...ui.dialog.querySelectorAll(".wizard-card-title")].map((item) => item.textContent)
	).toEqual(["Just me", "2–4 of us", "A group or class"])
	expect(ui.dialog.querySelector<HTMLButtonElement>("[data-next]")!.disabled).toBe(false)
	ui.next()
	expect(ui.title()).toBe("Who is playing?")
	expect(
		[...ui.dialog.querySelectorAll(".wizard-card-title")].map((item) => item.textContent)
	).toEqual([
		"A young child",
		"An older child",
		"A teenager or adult",
		"Someone who needs things easier to see, hear or reach"
	])
	expect(ui.dialog.querySelector<HTMLElement>(".wizard-access")!.hidden).toBe(true)
	ui.next()
	expect(ui.title()).toBe("What will you play with?")
	expect(ui.dialog.querySelector(".wizard-found")!.textContent).toBe(
		"You can play on the screen."
	)
	ui.next()
	expect(ui.title()).toBe("Here is some music to try")
	expect(ui.names()).toHaveLength(3)
	expect(ui.dialog.querySelectorAll(".wizard-result .preset-artwork")).toHaveLength(3)
	expect(ui.dialog.querySelectorAll(".wizard-result .wizard-blurb")).toHaveLength(3)
	expect(ui.dialog.querySelectorAll(".wizard-dots li")).toHaveLength(4)
	expect(ui.start).not.toHaveBeenCalled()
	const first = ui.names()
	ui.press("Show me more")
	expect(ui.names()).toHaveLength(6)
	expect(ui.names().slice(0, 3)).toEqual(first)
	ui.back()
	expect(ui.title()).toBe("What will you play with?")
})

it("starts the chosen preset as a setup, closes the wizard and keeps the player's answers", () => {
	const onAccess = vi.fn()
	const ui = mount({ onAccess })
	ui.pick("few")
	ui.next()
	ui.pick("young-child")
	ui.next()
	ui.next()
	ui.dialog.querySelector<HTMLButtonElement>(".wizard-play button")!.click()
	expect(ui.start).toHaveBeenCalledOnce()
	const setup = ui.start.mock.calls[0][0]
	expect(setup.chains.length).toBeGreaterThan(0)
	expect(setup.devices.length).toBeGreaterThan(0)
	expect(isDialogOpen(ui.host)).toBe(false)
	// A young child gets larger targets, so the app is told before the music starts.
	expect(onAccess).toHaveBeenCalledOnce()
	expect(onAccess.mock.calls[0][0]).toMatchObject({ targetSize: "large", padCount: 4 })
	expect(onAccess.mock.invocationCallOrder[0]).toBeLessThan(ui.start.mock.invocationCallOrder[0])
})

it("reveals yes/no access toggles for someone who needs help and applies them on play", () => {
	const onAccess = vi.fn()
	const ui = mount({ onAccess })
	ui.next()
	ui.pick("needs-help")
	expect(ui.dialog.querySelector<HTMLElement>(".wizard-access")!.hidden).toBe(false)
	expect(
		[...ui.dialog.querySelectorAll(".wizard-toggles .choice-label span")].map(
			(item) => item.textContent
		)
	).toEqual([
		"Hard to see the screen",
		"Can't see the screen",
		"Hard to hear",
		"Can't hear",
		"Uses one button or switch",
		"Finds reaching hard",
		"Likes things simple"
	])
	ui.toggle("hard-to-see", true)
	ui.toggle("one-switch", true)
	ui.next()
	// A switch user has a switch ticked for them.
	expect(ui.ticked("switch")).toBe(true)
	ui.next()
	ui.dialog.querySelector<HTMLButtonElement>(".wizard-play button")!.click()
	expect(onAccess).toHaveBeenCalledWith(
		expect.objectContaining({
			contrast: "high",
			scanMode: "auto-1-switch",
			fontScale: "xlarge"
		}),
		"none"
	)
	expect(ui.start).toHaveBeenCalledOnce()
})

it("does not touch the player's accessibility settings for an ordinary start", () => {
	const onAccess = vi.fn()
	const ui = mount({ onAccess })
	ui.next()
	ui.pick("grown")
	ui.next()
	ui.next()
	ui.dialog.querySelector<HTMLButtonElement>(".wizard-play button")!.click()
	expect(onAccess).not.toHaveBeenCalled()
	expect(ui.start).toHaveBeenCalledOnce()
})

it("shows the calibration entry inside More options only", () => {
	const onCalibrate = vi.fn()
	const ui = mount({ onCalibrate })
	expect(ui.dialog.querySelector("[data-wizard-calibrate]")).toBeNull()
	ui.next()
	ui.next()
	ui.next()
	const panel = ui.dialog.querySelector<HTMLElement>("#wizard-more-options")!
	expect(panel.hidden).toBe(true)
	ui.press("More options")
	expect(panel.hidden).toBe(false)
	ui.dialog.querySelector<HTMLButtonElement>("[data-wizard-calibrate]")!.click()
	expect(onCalibrate).toHaveBeenCalledOnce()
	expect(isDialogOpen(ui.host)).toBe(false)
})

function openMoreOptions(ui: ReturnType<typeof mount>) {
	ui.next()
	ui.next()
	ui.next()
	ui.press("More options")
}
function describe(ui: ReturnType<typeof mount>, text: string) {
	const field = ui.dialog.querySelector<HTMLInputElement>(".wizard-options input")!
	field.value = text
	field.dispatchEvent(new Event("input"))
	ui.dialog.querySelector<HTMLButtonElement>("[data-describe]")!.click()
}

it("builds a setup from words without local AI and plays it with the chosen devices", () => {
	vi.stubGlobal("LanguageModel", undefined)
	const ui = mount()
	openMoreOptions(ui)
	describe(ui, "Something nobody could match")
	expect(ui.dialog.querySelector(".wizard-status")!.textContent).toContain("did not match")
	describe(ui, "Latin music on my game controller, not too fast")
	expect(ui.dialog.querySelector(".wizard-described h4")!.textContent).toContain("salsa")
	ui.dialog.querySelector<HTMLButtonElement>(".wizard-described .wizard-play button")!.click()
	expect(ui.start).toHaveBeenCalledOnce()
	expect(ui.start.mock.calls[0][0].id).toMatch(/^wizard:/)
	expect(ui.start.mock.calls[0][0].chains[0].inputs).toContain("wizard-gamepad")
})

it("applies speed and note-display fine-tuning to the preset that is played", () => {
	const ui = mount()
	openMoreOptions(ui)
	const choose = (label: string, value: string) =>
		fire(
			[...ui.dialog.querySelectorAll("ag-select")]
				.find((select) => select.textContent!.includes(label))!
				.querySelector("ui-select"),
			"valuechange",
			value
		)
	choose("How fast?", "slow")
	choose("How should the notes show?", "text")
	ui.dialog.querySelector<HTMLButtonElement>(".wizard-play button")!.click()
	const setup = ui.start.mock.calls[0][0]
	expect(setup.clock.bpm).toBe(75)
	expect(
		setup.devices
			.filter((device: { direction: string }) => device.direction === "output")
			.map((device: { definition: { type: string } }) => device.definition.type)
	).toContain("describe")
})

it("asks local AI with the phrase reading as a hint and plays what it suggests", async () => {
	const prompt = vi.fn().mockResolvedValue(
		JSON.stringify({
			contextId: "samba",
			inputs: ["gamepad"],
			feedback: "sound",
			pace: "medium",
			explanation: "Samba suits a Brazilian carnival feel."
		})
	)
	const create = vi.fn().mockResolvedValue({ prompt, destroy: vi.fn() })
	vi.stubGlobal("LanguageModel", {
		availability: vi.fn().mockResolvedValue("available"),
		create
	})
	const ui = mount()
	openMoreOptions(ui)
	describe(ui, "Latin carnival music on my game controller, not too fast")
	await vi.waitFor(() => expect(ui.dialog.querySelector(".wizard-described h4")).not.toBeNull())
	expect(prompt.mock.calls[0][0]).toContain("keyword reader")
	expect(ui.dialog.querySelector(".wizard-described")!.textContent).toContain(
		"Samba suits a Brazilian carnival feel."
	)
	ui.dialog.querySelector<HTMLButtonElement>(".wizard-described .wizard-play button")!.click()
	expect(ui.start.mock.calls[0][0].id).toBe("wizard:samba")
})

it("falls back to the phrase reading when AI fails, and ignores AI after closing", async () => {
	let finish!: (value: string) => void
	const destroy = vi.fn()
	const prompt = vi.fn().mockResolvedValue(JSON.stringify({ contextId: "invented" }))
	vi.stubGlobal("LanguageModel", {
		availability: vi.fn().mockResolvedValue("available"),
		create: vi.fn().mockResolvedValue({ prompt, destroy })
	})
	const ui = mount()
	openMoreOptions(ui)
	describe(ui, "Write a bass line")
	await vi.waitFor(() =>
		expect(ui.dialog.querySelector(".wizard-described h4")?.textContent).toBe(
			"Build a bass line"
		)
	)
	prompt.mockImplementation(
		() =>
			new Promise<string>((resolve) => {
				finish = resolve
			})
	)
	ui.dialog.querySelector<HTMLButtonElement>('[slot="close"] button')!.click()
	await settled()
	ui.trigger.click()
	openMoreOptions(ui)
	describe(ui, "Some dnb please")
	await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
	ui.dialog.querySelector<HTMLButtonElement>('[slot="close"] button')!.click()
	await settled()
	finish(
		JSON.stringify({
			contextId: "samba",
			inputs: ["screen"],
			feedback: "sound",
			pace: "suggested"
		})
	)
	await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(2))
	ui.trigger.click()
	expect(ui.title()).toBe("How many people are playing?")
	expect(ui.start).not.toHaveBeenCalled()
})

it("adds held speech to the description and stops listening when the dialog closes", async () => {
	const recognition = {
		start: vi.fn(),
		stop: vi.fn(() => recognition.onend?.()),
		abort: vi.fn(),
		onresult: null as ((event: unknown) => void) | null,
		onend: null as (() => void) | null
	}
	vi.stubGlobal(
		"webkitSpeechRecognition",
		class {
			constructor() {
				return recognition
			}
		}
	)
	const ui = mount()
	openMoreOptions(ui)
	const speak = [...ui.dialog.querySelectorAll("button")].find(
		(button) => button.textContent === "Hold to speak"
	)!
	await vi.waitFor(() => expect(speak.closest("ag-button")!.hidden).toBe(false))
	const field = ui.dialog.querySelector<HTMLInputElement>(".wizard-options input")!
	field.value = "Fast jazz"
	field.dispatchEvent(new Event("input"))
	speak.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1 }))
	recognition.onresult!({
		resultIndex: 0,
		results: [{ isFinal: true, 0: { transcript: "with my game controller" } }]
	})
	speak.dispatchEvent(new PointerEvent("pointerup", { button: 0, pointerId: 1 }))
	expect(field.value).toBe("Fast jazz with my game controller")
	speak.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 2 }))
	ui.dialog.querySelector<HTMLButtonElement>('[slot="close"] button')!.click()
	await settled()
	expect(recognition.abort).toHaveBeenCalled()
})