// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import OutputEquations from "../../../packages/audiobus/io/outputs/output-equations.ts"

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
})

it("groups each Equations chain stage with its own equation, a and b", async () => {
	const output = new OutputEquations({ audioContext, mixer: node() as unknown as AudioNode })
	outputs.push(output)
	const panel = await output.createGui()
	const stages = panel.querySelectorAll("fieldset")
	expect(stages).toHaveLength(3)
	for (const [index, stage] of stages.entries()) {
		expect(stage.querySelector("ag-select")).not.toBeNull()
		expect(stage.querySelector(`input[name=a${index + 1}]`)).not.toBeNull()
		expect(stage.querySelector(`input[name=b${index + 1}]`)).not.toBeNull()
	}
	expect(panel.querySelector("input[name=equation], input[name=stage1]")).toBeNull()
	expect(await output.createGui()).toBe(panel)
	expect(panel.querySelectorAll("fieldset")).toHaveLength(3)
})