// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { interpretSetupWithAI } from "../source/services/setup-language"
import { interpretSetupDescription } from "../source/services/setup-interpreter"
import {
	validateWizardAnswers,
	WIZARD_AI_EXAMPLES,
	WIZARD_GOALS
} from "../source/services/setup-designer"

afterEach(() => vi.unstubAllGlobals())

const suggestion = {
	contextId: "jazz",
	inputs: ["gamepad"],
	feedback: "sound",
	pace: "slow",
	explanation: "Slow jazz with your game controller."
}

function mockModel(value: unknown) {
	const session = { prompt: vi.fn().mockResolvedValue(JSON.stringify(value)), destroy: vi.fn() }
	const create = vi.fn().mockResolvedValue(session)
	vi.stubGlobal("LanguageModel", {
		availability: vi.fn().mockResolvedValue("available"),
		create
	})
	return { ...session, create }
}

const interpret = (description: string) =>
	interpretSetupWithAI(
		description,
		interpretSetupDescription(description),
		new AbortController().signal,
		vi.fn()
	)

it("reads conversational corrections with local hints and returns a reviewable suggestion", async () => {
	const session = mockModel(suggestion)
	const description =
		"Um jazz, fast, no actually slow, without a keyboard, with my game controller"
	const status = vi.fn()
	const result = await interpretSetupWithAI(
		description,
		interpretSetupDescription(description),
		new AbortController().signal,
		status
	)
	expect(result.answers).toMatchObject({
		goal: "genre",
		inputs: ["gamepad"],
		pace: "slow",
		contextId: "jazz"
	})
	expect(result.source).toBe("ai")
	expect(result.summary).toBe(suggestion.explanation)
	const prompt = session.prompt.mock.calls[0][0]
	const [system, ...examples] = session.create.mock.calls[0][0].initialPrompts
	expect(system.role).toBe("system")
	expect(system.content).toContain("use their final preference")
	expect(system.content).not.toContain(description)
	expect(examples).toHaveLength(WIZARD_AI_EXAMPLES.length * 2)
	expect(prompt).toContain(description)
	expect(prompt).toContain("A keyword reader")
	expect(status).toHaveBeenCalledWith("Reading your description…")
	expect(session.destroy).toHaveBeenCalledOnce()
})

it.each([
	{ ...suggestion, contextId: "invented" },
	{ ...suggestion, inputs: [] },
	{ ...suggestion, explanation: 123 },
	{ ...suggestion, explanation: "x".repeat(301) },
	{ ...suggestion, execute: "invented action" }
])("rejects unsupported or malformed suggestions", async (value) => {
	const session = mockModel(value)
	await expect(interpret("jazz")).rejects.toThrow("supported setup")
	expect(session.destroy).toHaveBeenCalledOnce()
})

it.each([
	["midi-to-score", { goal: "file", inputs: ["screen"], pace: "suggested" }],
	["describe-readout", { goal: "access", feedback: "sound", pace: "suggested" }],
	["jazz", { goal: "genre", inputs: ["gamepad"], feedback: "spoken", pace: "slow" }]
])("derives the answers that follow from %s", async (contextId, expected) => {
	mockModel({ ...suggestion, contextId, inputs: ["gamepad", "gamepad"], feedback: "spoken" })
	expect((await interpret("anything")).answers).toMatchObject(expected)
})

it.each(WIZARD_AI_EXAMPLES)("teaches a supported setup: $answer.contextId", ({ answer }) => {
	const goal = WIZARD_GOALS.find(({ contexts }) =>
		(contexts as readonly string[]).includes(answer.contextId)
	)?.id
	expect(() => validateWizardAnswers({ ...answer, goal })).not.toThrow()
})

it("does not create a model session for a cancelled request", async () => {
	const session = mockModel(suggestion)
	const controller = new AbortController()
	controller.abort()
	await expect(
		interpretSetupWithAI("jazz", interpretSetupDescription("jazz"), controller.signal, vi.fn())
	).rejects.toThrow()
	expect(session.prompt).not.toHaveBeenCalled()
})