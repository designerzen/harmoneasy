// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { createSetupWizard } from "../source/services/setup-wizard"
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

function mount() {
	const trigger = document.createElement("button")
	document.body.append(trigger)
	const start = vi.fn()
	wizard = createSetupWizard(trigger, start)
	const dialog = wizard.element
	dialog.showModal = vi.fn(() => {
		dialog.setAttribute("open", "")
	})
	dialog.close = vi.fn(() => {
		dialog.removeAttribute("open")
		dialog.dispatchEvent(new Event("close"))
	})
	trigger.click()
	const next = () => dialog.querySelector<HTMLButtonElement>("[data-next]")!.click()
	const back = () => dialog.querySelector<HTMLButtonElement>("[data-back]")!.click()
	const choose = (value: string) =>
		dialog.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click()
	const title = () => dialog.querySelector("h3")!.textContent
	return { trigger, dialog, start, next, back, choose, title }
}

it("requires an answer, connects before choosing inputs, and waits for explicit creation", () => {
	const ui = mount()
	expect(ui.dialog.querySelector<HTMLButtonElement>("[data-next]")!.disabled).toBe(true)
	ui.choose("play")
	ui.next()
	ui.choose("one-finger")
	ui.next()
	expect(ui.title()).toBe("Get your instruments ready")
	expect(ui.dialog.querySelector(".wizard-devices")).not.toBeNull()
	ui.next()
	expect(ui.title()).toBe("What will you play with?")
	expect(ui.dialog.querySelector(".wizard-devices")).toBeNull()
	ui.choose("gamepad")
	ui.next()
	expect(ui.title()).toBe("How would you like to follow the notes?")
	ui.next()
	ui.next()
	expect(ui.title()).toBe("Your setup is ready to create")
	expect(ui.start).not.toHaveBeenCalled()
	expect(ui.dialog.textContent).toContain("replaces the workspace")
	ui.next()
	expect(ui.start).toHaveBeenCalledOnce()
	expect(ui.start.mock.calls[0][0].id).toBe("wizard:one-finger")
	expect(ui.dialog.open).toBe(false)
})

it("branches for files and accessibility without irrelevant controller or speed questions", () => {
	const ui = mount()
	ui.choose("file")
	ui.next()
	ui.next()
	expect(ui.title()).toBe("Your file comes next")
	ui.next()
	ui.next()
	expect(ui.title()).toBe("Your setup is ready to create")
	ui.dialog.querySelector<HTMLButtonElement>("header button")!.click()
	ui.trigger.click()
	ui.choose("access")
	ui.next()
	ui.choose("describe-silently")
	ui.next()
	ui.next()
	ui.next()
	expect(ui.title()).toBe("Your setup is ready to create")
	expect(ui.start).not.toHaveBeenCalled()
})

it("requires at least one checkbox and preserves multiple inputs through review and creation", () => {
	const ui = mount()
	ui.choose("play")
	ui.next()
	ui.next()
	ui.next()
	expect(ui.dialog.querySelectorAll('input[name="wizard-input"][type="checkbox"]')).toHaveLength(
		WIZARD_INPUTS.length
	)
	ui.choose("screen")
	expect(ui.dialog.querySelector<HTMLButtonElement>("[data-next]")!.disabled).toBe(true)
	ui.choose("pads")
	ui.choose("gamepad")
	ui.choose("camera-gestures")
	ui.next()
	ui.back()
	for (const id of ["pads", "gamepad", "camera-gestures"]) {
		expect(ui.dialog.querySelector<HTMLInputElement>(`input[value="${id}"]`)!.checked).toBe(
			true
		)
	}
	ui.next()
	ui.next()
	ui.next()
	expect(ui.title()).toBe("Your setup is ready to create")
	expect(ui.dialog.textContent).toContain("Connect a game controller")
	expect(ui.dialog.textContent).toContain("Allow camera access")
	expect(ui.dialog.querySelector(".wizard-review")!.textContent).toContain(
		"Onscreen chord or drum pads"
	)
	ui.next()
	expect(ui.start.mock.calls[0][0].chains[0].inputs).toEqual(
		expect.arrayContaining(["wizard-pads", "wizard-gamepad", "wizard-camera-gestures"])
	)
})

it("keeps manual setup available when local AI is unsupported", () => {
	vi.stubGlobal("LanguageModel", undefined)
	const ui = mount()
	expect(ui.dialog.textContent).toContain("Local AI is not available")
	expect(
		[...ui.dialog.querySelectorAll("button")].find(
			(button) => button.textContent === "Build from description"
		)?.disabled
	).toBe(false)
	expect(
		ui.dialog
			.querySelector<HTMLInputElement>(".wizard-describe-actions input")!
			.closest("label")!.hidden
	).toBe(true)
	ui.choose("together")
	ui.next()
	ui.next()
	ui.next()
	ui.next()
	expect(ui.title()).toBe("Help everyone play together")
})

it("can switch to a file workflow after clearing all inputs", () => {
	const ui = mount()
	ui.choose("play")
	ui.next()
	ui.next()
	ui.next()
	ui.choose("screen")
	ui.back()
	ui.back()
	ui.back()
	ui.choose("file")
	ui.next()
	ui.next()
	ui.next()
	ui.next()
	expect(ui.title()).toBe("Your setup is ready to create")
	ui.next()
	expect(ui.start).toHaveBeenCalledOnce()
})

it("reviews AI suggestions and destroys the local model session", async () => {
	const destroy = vi.fn()
	vi.stubGlobal("LanguageModel", {
		availability: vi.fn().mockResolvedValue("available"),
		create: vi.fn().mockResolvedValue({
			prompt: vi.fn().mockResolvedValue(
				JSON.stringify({
					...defaults,
					goal: "write",
					contextId: "bass",
					pace: "slow"
				})
			),
			destroy
		})
	})
	const ui = mount()
	const textarea = ui.dialog.querySelector("textarea")!
	textarea.value = "A slow bass line"
	textarea.dispatchEvent(new Event("input"))
	;[...ui.dialog.querySelectorAll("button")]
		.find((button) => button.textContent === "Build from description")!
		.click()
	await vi.waitFor(() => expect(ui.title()).toBe("Your setup is ready to create"))
	expect(ui.start).not.toHaveBeenCalled()
	expect(ui.dialog.textContent).toContain("75 beats per minute")
	expect(destroy).toHaveBeenCalledOnce()
	ui.back()
	expect(ui.title()).toBe("How fast should the music go?")
})

it("ignores AI results after closing and lets the questions recover from invalid results", async () => {
	let finish!: (value: string) => void
	const destroy = vi.fn()
	const prompt = vi.fn().mockImplementation(
		() =>
			new Promise<string>((resolve) => {
				finish = resolve
			})
	)
	vi.stubGlobal("LanguageModel", {
		availability: vi.fn().mockResolvedValue("available"),
		create: vi.fn().mockResolvedValue({ prompt, destroy })
	})
	const ui = mount()
	const textarea = ui.dialog.querySelector("textarea")!
	textarea.value = "Something musical"
	textarea.dispatchEvent(new Event("input"))
	const suggest = () =>
		[...ui.dialog.querySelectorAll("button")]
			.find((button) => button.textContent === "Build from description")!
			.click()
	suggest()
	await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce())
	ui.dialog.querySelector<HTMLButtonElement>("header button")!.click()
	finish(JSON.stringify(defaults))
	await vi.waitFor(() => expect(destroy).toHaveBeenCalled())
	ui.trigger.click()
	expect(ui.title()).toBe("What would you like to do?")
	prompt.mockResolvedValue(JSON.stringify({ ...defaults, contextId: "invented" }))
	suggest()
	await vi.waitFor(() =>
		expect(ui.dialog.querySelector(".wizard-status")!.textContent).toContain("supported setup")
	)
	ui.choose("play")
	ui.next()
	expect(ui.title()).toBe("What would you like to try?")
})

it("builds a reviewed setup from a description without local AI", () => {
	vi.stubGlobal("LanguageModel", undefined)
	const ui = mount()
	const textarea = ui.dialog.querySelector("textarea")!
	const button = (text: string) =>
		[...ui.dialog.querySelectorAll("button")].find((item) => item.textContent === text)!
	textarea.value = "Something nobody could match"
	textarea.dispatchEvent(new Event("input"))
	button("Build from description").click()
	expect(ui.dialog.querySelector(".wizard-status")!.textContent).toContain("did not match")
	textarea.value = "Latin music on my game controller, not too fast"
	textarea.dispatchEvent(new Event("input"))
	button("Build from description").click()
	expect(ui.title()).toBe("Your setup is ready to create")
	expect(ui.dialog.textContent).toContain("Write salsa")
	expect(ui.dialog.textContent).toContain('"game controller"')
	expect(ui.dialog.textContent).toContain("110 beats per minute")
	button("Write samba").click()
	expect(ui.dialog.querySelector("h4")!.textContent).toBe("Write samba")
	expect(ui.dialog.textContent).toContain("chosen instead")
	ui.next()
	expect(ui.start).toHaveBeenCalledOnce()
	expect(ui.start.mock.calls[0][0].id).toBe("wizard:samba")
	expect(ui.start.mock.calls[0][0].chains[0].inputs).toContain("wizard-gamepad")
})

function describe(ui: ReturnType<typeof mount>, text: string) {
	const textarea = ui.dialog.querySelector("textarea")!
	textarea.value = text
	textarea.dispatchEvent(new Event("input"))
	;[...ui.dialog.querySelectorAll("button")]
		.find((button) => button.textContent === "Build from description")!
		.click()
}

it("asks local AI with the phrase reading as a hint and keeps agreeing evidence", async () => {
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
	describe(ui, "Latin carnival music on my game controller, not too fast")
	await vi.waitFor(() => expect(ui.title()).toBe("Your setup is ready to create"))
	const sent = prompt.mock.calls[0][0] as string
	expect(sent).toContain("keyword reader")
	expect(create.mock.calls[0][0].initialPrompts[0].content).toContain("microphone-pitch")
	expect(sent).toContain("carnival music")
	expect(ui.dialog.textContent).toContain("Local AI read your description")
	expect(ui.dialog.textContent).toContain("Samba suits a Brazilian carnival feel.")
	expect(ui.dialog.textContent).toContain('"game controller"')
	ui.next()
	expect(ui.start.mock.calls[0][0].id).toBe("wizard:samba")
})

it("falls back to the phrase reading when AI fails or is skipped", async () => {
	const prompt = vi
		.fn()
		.mockResolvedValue(JSON.stringify({ goal: "write", contextId: "invented" }))
	vi.stubGlobal("LanguageModel", {
		availability: vi.fn().mockResolvedValue("available"),
		create: vi.fn().mockResolvedValue({ prompt, destroy: vi.fn() })
	})
	const ui = mount()
	describe(ui, "Write a bass line")
	await vi.waitFor(() => expect(ui.title()).toBe("Your setup is ready to create"))
	expect(ui.dialog.textContent).toContain("Local AI could not help")
	expect(ui.dialog.querySelector("h4")!.textContent).toBe("Build a bass line")

	prompt.mockImplementation(() => new Promise(() => {}))
	ui.dialog.querySelector<HTMLButtonElement>("header button")!.click()
	ui.trigger.click()
	describe(ui, "Some dnb please")
	await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
	;[...ui.dialog.querySelectorAll("button")]
		.find((button) => button.textContent === "Skip AI")!
		.click()
	expect(ui.title()).toBe("Your setup is ready to create")
	expect(ui.dialog.querySelector("h4")!.textContent).toBe("Write drum and bass")

	ui.dialog.querySelector<HTMLButtonElement>("header button")!.click()
	ui.trigger.click()
	ui.dialog.querySelector<HTMLInputElement>(".wizard-describe-actions input")!.click()
	describe(ui, "Some dnb please")
	expect(prompt).toHaveBeenCalledTimes(2)
	expect(ui.title()).toBe("Your setup is ready to create")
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
	const speak = [...ui.dialog.querySelectorAll("button")].find(
		(button) => button.textContent === "Hold to speak"
	)!
	await vi.waitFor(() => expect(speak.hidden).toBe(false))
	const select = ui.dialog.querySelector<HTMLSelectElement>("select")!
	expect([...select.options].map((option) => option.value)).toEqual(["browser-online"])
	expect(select.selectedOptions[0].textContent).toContain("sends your voice")
	const textarea = ui.dialog.querySelector("textarea")!
	textarea.value = "Fast jazz"
	textarea.dispatchEvent(new Event("input"))
	speak.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1 }))
	recognition.onresult!({
		resultIndex: 0,
		results: [{ isFinal: true, 0: { transcript: "with my game controller" } }]
	})
	speak.dispatchEvent(new PointerEvent("pointerup", { button: 0, pointerId: 1 }))
	expect(textarea.value).toBe("Fast jazz with my game controller")
	expect(ui.dialog.querySelector(".wizard-status")!.textContent).toContain("Speech added")
	speak.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 2 }))
	ui.dialog.querySelector<HTMLButtonElement>("header button")!.click()
	expect(recognition.abort).toHaveBeenCalled()
	vi.stubGlobal("webkitSpeechRecognition", undefined)
	ui.trigger.click()
	await new Promise((resolve) => setTimeout(resolve))
	expect(
		[...ui.dialog.querySelectorAll("button")].find(
			(button) => button.textContent === "Hold to speak"
		)!.hidden
	).toBe(true)
	expect(ui.dialog.querySelector("textarea")!.value).toBe("Fast jazz with my game controller")
})