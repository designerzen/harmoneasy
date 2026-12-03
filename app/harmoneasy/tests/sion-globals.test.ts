// @vitest-environment happy-dom
import { expect, it } from "vitest"

it("leaves the host's Function and function source intact after loading SiON", async () => {
	const hostFunction = globalThis.Function
	const hostToString = hostFunction.prototype.toString
	const hostHasOwn = Object.prototype.hasOwnProperty
	const { loadSiON } = await import("../../../packages/sion/SiON.js")
	await loadSiON()
	expect(globalThis.Function).toBe(hostFunction)
	expect(hostFunction.prototype.toString).toBe(hostToString)
	// Custom elements rely on own-property checks ignoring inherited accessors.
	expect(Object.prototype.hasOwnProperty).toBe(hostHasOwn)
	// AudioWorklet modules such as FM and 303 are built from this source text.
	const { default: registerFMProcessor } =
		await import("../../../packages/audiobus/instruments/fm/processor.js")
	expect(`${registerFMProcessor}`).toContain("registerProcessor")
}, 30_000)