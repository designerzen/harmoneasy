import type { OutputRegistration } from "audiobus/io/output-factory"

export const FERROFLUID_OUTPUT_ID = "ferrofluid" as const

export const ferrofluidOutput: OutputRegistration = {
	definition: {
		id: FERROFLUID_OUTPUT_ID,
		type: "visual",
		subtype: "visualiser",
		defaultDisplay: "tab",
		name: "Ferrofluid",
		description: "Interactive ferrofluid physics visualiser driven by audio spectrum and touch",
		category: "Visualizer",
		icon: "/icons/output-ferrofluid.svg"
	},
	requires: ["animationFrames"],
	create: async (options) => {
		const { default: OutputFerrofluid } = await import("./ferrofluid/output-ferrofluid")
		return new OutputFerrofluid(options)
	}
}