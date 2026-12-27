// @vitest-environment happy-dom
// The synth's own tests live in packages/audiobus-output-fm; these cover its place in Audiobus.
import { afterEach, expect, it, vi } from "vitest"
import OutputFM from "../../../packages/audiobus-output-fm/src/output-fm"
import { createOutputById } from "../../../packages/audiobus/io/output-factory"
import { FM } from "../../../packages/audiobus/io/outputs/output-types"
import register from "../../../packages/audiobus/instruments/fm/processor.js"
import { FM_GENERAL_MIDI_PRESETS } from "../../../packages/audiobus/instruments/fm/presets"

afterEach(() => vi.unstubAllGlobals())

it("creates the FM package's output through the Audiobus factory", async () => {
	vi.stubGlobal("AudioWorkletNode", class {})
	const node = { gain: { value: 0 }, connect() {}, disconnect() {} }
	const audioContext = { createGain: () => node, destination: {} }
	const output = (await createOutputById(FM, { audioContext, mixer: {} } as any)) as OutputFM
	expect(output).toBeInstanceOf(OutputFM)
	expect(output.presets).toHaveLength(128)
	output.destroy()
})

it("keeps the engine and patches at the Audiobus paths that XR-DAW imports", () => {
	expect(`${register}`).toContain("registerProcessor")
	expect(FM_GENERAL_MIDI_PRESETS).toHaveLength(128)
})