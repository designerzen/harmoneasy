import { registerOutput } from "audiobus/io/output-factory"
import type { OutputFaust, Instrument } from "./faust-runtime"
import standard from "./faust-catalog.json"

declare const __FAUST_LOCAL__: Instrument[]
const local = typeof __FAUST_LOCAL__ === "undefined" ? [] : __FAUST_LOCAL__
export const faustInstruments = [...standard, ...local]

async function instrumentPanel(output: OutputFaust, values: Map<string, number>) {
	const { devicePanel, numberControl, gadgetSwitch } = await import("audiobus/io/device-controls")
	const panel = devicePanel()
	for (const control of output.parameters ?? []) {
		const { address, label, init = 0, min = 0, max = 1, step } = control
		const initial = values.get(address) ?? init
		const change = (value: number) => {
			output.setParameter(address, value)
			values.set(address, value)
		}
		if (control.type === "checkbox") {
			panel.append(
				gadgetSwitch(label, Boolean(initial), (checked) => change(Number(checked))).host
			)
		} else {
			numberControl(panel, label, initial, min, max, change, step || 0.001)
		}
	}
	return panel
}

export function registerFaustOutputs() {
	for (const instrument of faustInstruments) {
		const { id, name, project } = instrument
		registerOutput({
			definition: {
				id: "faust:" + id,
				name: name + " (Faust)",
				type: "engine",
				subtype: "instrument",
				category: "Faust",
				description:
					name +
					" from " +
					project +
					" · Faust WebAssembly" +
					(instrument.optional ? " · Local only" : ""),
				icon: "/icons/device-synth.svg"
			},
			requires: ["audioWorklet", "webAssembly"],
			async create({ audioContext, destination }) {
				if (!audioContext) {
					throw new Error("Faust requires an audio context")
				}
				const base = new URL(import.meta.env.BASE_URL, document.baseURI)
				const entry = new URL("faust/index.js", base).href
				const runtime: typeof import("./faust-runtime") = await import(
					/* @vite-ignore */ entry
				)
				const output = await runtime.createOutput(id, { audioContext, destination })
				const values = new Map<string, number>()
				let panel: Promise<HTMLElement> | undefined
				output.createGui = () => (panel ??= instrumentPanel(output, values))
				output.destroyGui = async () => {
					const current = panel
					panel = undefined
					;(await current)?.remove()
				}
				return output
			}
		})
	}
}