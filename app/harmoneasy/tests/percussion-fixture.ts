import { vi } from "vitest"
import { readFileSync } from "node:fs"
import { basename, resolve } from "node:path"

// Run the actual WebAssembly and serialized AudioWorklet with a controllable clock.
export function percussionFixture<T>(
	id: string,
	register: (name: string) => void,
	Output: new (options: { audioContext: AudioContext; mixer: AudioNode }) => T,
	rate = 48000,
	offline = false
) {
	const folder = resolve(import.meta.dirname, "../../../packages/audiobus-output-pajupilli/instruments", id)
	let Processor: any
	let processor: any
	const confirmations: Array<() => void> = []
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: URL) => ({
			ok: true,
			arrayBuffer: () =>
				new Uint8Array(readFileSync(resolve(folder, basename(url.pathname)))).buffer
		}))
	)
	vi.stubGlobal("sampleRate", rate)
	vi.stubGlobal(
		"AudioWorkletProcessor",
		class {
			port = {}
		}
	)
	vi.stubGlobal("registerProcessor", (_: string, ctor: any) => {
		Processor = ctor
	})
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port: any
			constructor(_context: unknown, _name: string, init: unknown) {
				processor = new Processor(init)
				this.port = {
					postMessage: (data: unknown) => processor.port.onmessage({ data }),
					close: vi.fn()
				}
				processor.port.postMessage = () => confirmations.push(() => this.port.onmessage())
			}
			connect() {}
			disconnect() {}
		}
	)
	vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:worklet")
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
	const audioContext = {
		...(offline ? { startRendering: vi.fn() } : {}),
		currentTime: 0,
		createGain: () => ({
			gain: { setTargetAtTime: vi.fn() },
			connect: vi.fn(),
			disconnect: vi.fn()
		}),
		audioWorklet: {
			addModule: async () => new Function("return (" + register.toString() + ")")()("test")
		}
	} as unknown as AudioContext
	const output = new Output({ audioContext, mixer: {} as AudioNode })
	function render(count: number) {
		const left = new Float32Array(count)
		const right = new Float32Array(count)
		for (let i = 0; i < count; i += 128) {
			vi.stubGlobal("currentTime", audioContext.currentTime + i / rate)
			processor.process([], [[left.subarray(i, i + 128), right.subarray(i, i + 128)]])
		}
		Object.assign(audioContext, { currentTime: audioContext.currentTime + count / rate })
		return { left, right }
	}
	return { output, render, confirmations }
}

export const rms = (samples: Float32Array) =>
	Math.sqrt(samples.reduce((n, x) => n + x * x, 0) / samples.length)