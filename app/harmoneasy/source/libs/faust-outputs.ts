import { registerOutput } from "audiobus/io/output-factory"
import type { OutputFaust, Instrument } from "./faust-runtime"
import standard from "./faust-catalog.json"

declare const __FAUST_LOCAL__: Instrument[]
const local = typeof __FAUST_LOCAL__ === "undefined" ? [] : __FAUST_LOCAL__
export const faustInstruments = [...standard, ...local]

// AudioBUS merges device.options into the saved device definition.
export function configureFaustPanel(output: OutputFaust, saved: unknown) {
	const values = new Map<string, number>()
	if (saved && typeof saved === "object") {
		for (const { address, min = 0, max = 1 } of output.parameters ?? []) {
			const value = (saved as Record<string, unknown>)[address]
			if (typeof value === "number" && Number.isFinite(value)) {
				const bounded = Math.min(max, Math.max(min, value))
				output.setParameter(address, bounded)
				values.set(address, bounded)
			}
		}
	}
	let panel: Promise<HTMLElement> | undefined
	Object.defineProperty(output, "options", {
		get: () => ({ polyphony: output.polyphony, parameters: Object.fromEntries(values) })
	})
	output.createGui = () => (panel ??= instrumentPanel(output, values))
	output.destroyGui = async () => {
		const current = panel
		panel = undefined
		;(await current)?.remove()
	}
	return output
}

async function instrumentPanel(output: OutputFaust, values: Map<string, number>) {
	const { devicePanel, numberControl, gadgetSwitch, changed } =
		await import("audiobus/io/device-controls")
	const panel = devicePanel()
	for (const control of output.parameters ?? []) {
		const { address, label, init = 0, min = 0, max = 1, step } = control
		const initial = values.get(address) ?? init
		const change = (value: number) => {
			output.setParameter(address, value)
			values.set(address, value)
			changed(output)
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
			async create({ audioContext, destination, parameters, polyphony }) {
				if (!audioContext) {
					throw new Error("Faust requires an audio context")
				}
				const base = new URL(import.meta.env.BASE_URL, document.baseURI)
				const entry = new URL("faust/index.js", base).href
				const runtime: typeof import("./faust-runtime") = await import(
					/* @vite-ignore */ entry
				)
				const output = await runtime.createOutput(id, {
					audioContext,
					destination,
					polyphony
				})
				return configureFaustPanel(output, parameters)
			}
		})
	}
}