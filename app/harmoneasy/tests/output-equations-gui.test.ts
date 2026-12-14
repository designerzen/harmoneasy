// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import OutputEquations from "../../../packages/audiobus/io/outputs/output-equations.ts"
import type { AdsrShaper } from "../../../packages/audiobus/ui/controls/adsr-shaper/adsr-shaper.ts"
import { EVENT_INPUT } from "../../../packages/audiobus/events/event-constants.ts"

const parameter = () => ({ value: 0, setValueAtTime: vi.fn(), setTargetAtTime: vi.fn() })
const node = () => ({ connect: vi.fn(), disconnect: vi.fn() })
const audioContext = {
	currentTime: 0,
	state: "running",
	destination: node(),
	createGain: () => ({ ...node(), gain: parameter() }),
	createAnalyser: () => ({ ...node(), fftSize: 2048, getFloatTimeDomainData: vi.fn() })
} as unknown as AudioContext

const outputs: OutputEquations[] = []
afterEach(() => {
	for (const output of outputs.splice(0)) {
		output.destroy()
	}
	document.body.replaceChildren()
})

describe("OutputEquations GUI", () => {
	it("replaces the four ADSR sliders with an adsr-shaper synchronized with settings", async () => {
		const output = new OutputEquations({ audioContext, mixer: node() as unknown as AudioNode })
		outputs.push(output)
		const panel = await output.createGui()
		document.body.append(panel)

		expect(
			panel.querySelector(
				"input[name=attack], input[name=decay], input[name=sustain], input[name=release]"
			)
		).toBeNull()

		const shaper = panel.querySelector<AdsrShaper>("adsr-shaper")!
		expect(shaper).not.toBeNull()
		expect(shaper.getAttribute("attack-max")).toBe("10")
		expect(shaper.getAttribute("decay-max")).toBe("10")
		expect(shaper.getAttribute("release-max")).toBe("20")

		output.configure({ attack: 0.4, decay: 0.5, sustain: 0.6, release: 1.25 })
		expect(shaper.value).toEqual({ attack: 0.4, decay: 0.5, sustain: 0.6, release: 1.25 })

		shaper.value = { attack: 0.25, decay: 0.35, sustain: 0.5, release: 0.75 }
		shaper.dispatchEvent(new CustomEvent(EVENT_INPUT, { detail: shaper.value, bubbles: true }))
		expect(output.options).toMatchObject({
			attack: 0.25,
			decay: 0.35,
			sustain: 0.5,
			release: 0.75
		})
	})

	it("starts with only the source equation and lets the user add and remove chained equations", async () => {
		const output = new OutputEquations({ audioContext, mixer: node() as unknown as AudioNode })
		outputs.push(output)
		const panel = await output.createGui()

		const stages = () => panel.querySelectorAll("fieldset.equations-stage")
		expect(stages()).toHaveLength(1)
		expect(stages()[0].querySelector("ag-select")).not.toBeNull()
		expect(stages()[0].querySelector("input[name=a]")).not.toBeNull()
		expect(stages()[0].querySelector("input[name=b]")).not.toBeNull()
		expect(panel.querySelector("input[name=equation], input[name=stage1]")).toBeNull()

		const addButton = panel.querySelector<HTMLButtonElement>("button.equations-add")!
		expect(addButton).not.toBeNull()
		expect(addButton.hidden).toBe(false)

		// Add up to 3 chained stages (4 total)
		addButton.click()
		expect(stages()).toHaveLength(2)
		expect(output.options.stage1).toBeGreaterThanOrEqual(0)
		expect(stages()[1].querySelector("ag-select")).not.toBeNull()
		expect(stages()[1].querySelector("input[name=a1]")).not.toBeNull()
		expect(stages()[1].querySelector("input[name=b1]")).not.toBeNull()

		addButton.click()
		addButton.click()
		expect(stages()).toHaveLength(4)
		expect(addButton.hidden).toBe(true)

		// Configure stage2 distinctively, then remove stage1 and verify stage2 compacts into stage1
		output.configure({ stage2: 5, a2: 0.2, b2: 0.8 })
		stages()[1].querySelector<HTMLButtonElement>("button.equations-stage-remove")!.click()
		expect(stages()).toHaveLength(3)
		expect(addButton.hidden).toBe(false)
		expect(output.options).toMatchObject({ stage1: 5, a1: 0.2, b1: 0.8, stage3: -1 })

		// Calling createGui again returns the same panel without duplicating stages
		expect(await output.createGui()).toBe(panel)
		expect(stages()).toHaveLength(3)
	})
})