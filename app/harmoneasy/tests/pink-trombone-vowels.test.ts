// @vitest-environment happy-dom
import { expect, it, vi } from "vitest"

const param = (value: number) => ({
	value,
	setTargetAtTime: vi.fn(),
	cancelScheduledValues: vi.fn()
})

/** Stands in for Pink Trombone's own element, which only registers itself when none is. */
class FakePinkTrombone extends HTMLElement {
	tongue = { index: param(12.9), diameter: param(2.43) }
	frequency = param(140)
	loudness = param(1)
	tenseness = param(0.6)
	started = 0
	async setAudioContext() {}
	connect() {}
	disconnect() {}
	start() {
		this.started++
	}
	stop() {}
}
customElements.define("pink-trombone", FakePinkTrombone)
// the bundled engine extends AudioContext as it loads
vi.stubGlobal("AudioContext", class {})

it("moves the tongue to each of a lyric's vowels, one a note, then gives notes their own colour back", async () => {
	const { default: OutputPinkTrombone, VOWEL_TONGUE } =
		await import("audiobus-output-pink-trombone/output")
	const audioContext = {
		currentTime: 1,
		destination: {},
		createGain: () => ({ connect() {}, disconnect() {}, gain: { value: 1 } })
	} as unknown as AudioContext
	const voice = new OutputPinkTrombone({ audioContext })
	await voice.connect()
	const element = document.querySelector("pink-trombone") as FakePinkTrombone
	const shapes = () =>
		element.tongue.index.setTargetAtTime.mock.calls.map(([index], call) => ({
			index,
			diameter: element.tongue.diameter.setTargetAtTime.mock.calls[call][0]
		}))

	voice.singVowels(["i", "u"])
	voice.noteOn(60, 100)
	voice.noteOff(60)
	voice.noteOn(62, 100)
	voice.noteOff(62)
	// past the last vowel, it holds
	voice.noteOn(64, 100)
	voice.noteOff(64)
	expect(shapes()).toEqual([VOWEL_TONGUE.i, VOWEL_TONGUE.u, VOWEL_TONGUE.u])
	expect(element.tongue.index.setTargetAtTime).toHaveBeenCalledWith(VOWEL_TONGUE.i.index, 1, 0.02)

	voice.singVowels(undefined)
	voice.noteOn(65, 100)
	expect(shapes()).toHaveLength(3)
	await voice.destroy()
})