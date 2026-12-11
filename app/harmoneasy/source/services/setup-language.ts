import { z } from "zod"
import { promptBrowserAI, type BrowserAIMessage } from "audiobus/io/browser-ai"
import {
	wizardAIPrompt,
	wizardAISystemPrompt,
	WIZARD_AI_EXAMPLES,
	WIZARD_AI_SCHEMA,
	WIZARD_GOALS,
	WIZARD_INPUTS,
	WIZARD_FEEDBACK,
	WIZARD_PACES
} from "./setup-designer"
import {
	interpretationHints,
	withAISuggestion,
	type SetupInterpretation
} from "./setup-interpreter"

const choice = <T extends string>(values: readonly T[]) => z.enum(values as [T, ...T[]])

const suggestionSchema = z
	.object({
		explanation: z.string().max(300),
		contextId: choice(WIZARD_GOALS.flatMap(({ contexts }) => [...contexts])),
		inputs: z.array(choice(WIZARD_INPUTS.map(({ id }) => id))).min(1),
		feedback: choice(WIZARD_FEEDBACK.map(({ id }) => id)),
		pace: choice(WIZARD_PACES.map(({ id }) => id))
	})
	.strict()

const initialPrompts = (): BrowserAIMessage[] => [
	{ role: "system", content: wizardAISystemPrompt() },
	...WIZARD_AI_EXAMPLES.flatMap(({ description, answer }): BrowserAIMessage[] => [
		{ role: "user", content: wizardAIPrompt(description) },
		{ role: "assistant", content: JSON.stringify(answer) }
	])
]

/** Fills in everything that follows from the chosen activity, so the model cannot contradict it. */
function completeAnswers(suggestion: z.infer<typeof suggestionSchema>) {
	const { id: goal } = WIZARD_GOALS.find(({ contexts }) =>
		(contexts as readonly string[]).includes(suggestion.contextId)
	)!
	return {
		...suggestion,
		goal,
		inputs: goal === "file" ? ["screen"] : [...new Set(suggestion.inputs)],
		feedback: goal === "access" ? "sound" : suggestion.feedback,
		pace: goal === "file" || goal === "access" ? "suggested" : suggestion.pace
	}
}

/** One isolated, schema-checked interpretation of a typed or transcribed description. */
export async function interpretSetupWithAI(
	description: string,
	local: SetupInterpretation,
	signal: AbortSignal,
	status: (message: string) => void
): Promise<SetupInterpretation> {
	const value = await promptBrowserAI(
		wizardAIPrompt(description, interpretationHints(local)),
		WIZARD_AI_SCHEMA,
		signal,
		(message) =>
			status(message === "Generating music…" ? "Reading your description…" : message),
		initialPrompts()
	)
	const suggestion = suggestionSchema.safeParse(value)
	if (!suggestion.success) {
		throw new Error(
			"AI could not return a supported setup explanation. Try another description or use the questions."
		)
	}
	return withAISuggestion(local, completeAnswers(suggestion.data))
}