// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
	XrDawOutput,
	createXrDawInput,
	registerXrDaw,
	type XrDawElement
} from "../source/libs/xr-daw"
import { INPUT_FACTORIES } from "audiobus/io/input-factory"
import { OUTPUT_FACTORIES } from "audiobus/io/output-factory"
import InputAudioEvent from "audiobus/io/events/input-audio-event"
import { musicalCommand } from "audiobus/io/event-clip"
import { INPUT_EVENT, NOTE_ON, NOTE_OFF } from "audiobus/commands/commands"

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

function setup() {
	const frames = new Map<number, FrameRequestCallback>()
	let frame = 0
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.set(++frame, callback)
		return frame
	})
	vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
	const element = document.createElement("div") as unknown as XrDawElement
	element.stop = vi.fn()
	element.input = new EventTarget() as XrDawElement["input"]
	const context = { currentTime: 10 } as AudioContext
	const output = new XrDawOutput(element, { audioContext: context, getBpm: () => 120 })
	return {
		element,
		output,
		context,
		frames,
		flush: () => {
			for (const callback of frames.values()) {
				callback(0)
			}
			frames.clear()
		}
	}
}

describe("XR DAW integration", () => {
	it("registers both directions once, with visualiser classification", () => {
		registerXrDaw()
		registerXrDaw()
		expect(INPUT_FACTORIES.filter((factory) => factory.id === "xr-daw")).toHaveLength(1)
		expect(OUTPUT_FACTORIES.filter((factory) => factory.id === "xr-daw")).toHaveLength(1)
		expect(OUTPUT_FACTORIES.find((factory) => factory.id === "xr-daw")).toMatchObject({
			type: "visual",
			subtype: "visualiser"
		})
	})
	it("preserves native input events and releases playback when removed", async () => {
		const { element } = setup()
		const input = createXrDawInput(element)
		const listener = vi.fn()
		input.addEventListener(INPUT_EVENT, listener)
		const command = musicalCommand({ type: NOTE_ON, channel: 3, number: 60, velocity: 90 })
		element.input.dispatchEvent(new InputAudioEvent(command, input))
		expect(listener.mock.calls[0][0].command).toBe(command)
		await input.destroyGui!()
		expect(element.stop).toHaveBeenCalled()
	})
	it("captures overlapping channels with velocity and audio-clock duration without producing audio", () => {
		const { element, output, flush } = setup()
		for (const channel of [1, 10]) {
			output.sendCommand(
				musicalCommand({ type: NOTE_ON, channel, number: 60, velocity: 127, audioTime: 10 })
			)
		}
		output.sendCommand(
			musicalCommand({ type: NOTE_OFF, channel: 1, number: 60, audioTime: 10.5 })
		)
		flush()
		expect(element.project!.notes).toHaveLength(2)
		expect(element.project!.notes[0]).toMatchObject({ velocity: 1, start: 0, duration: 480 })
		expect(element.project!.notes[1].trackId).toBe("channel-10")
		expect(element.project!.tracks[1]).toMatchObject({ channel: 9, drums: true })
		expect(output.hasAudioOutput()).toBe(false)
	})
	it("bounds history and cancels pending rendering on disconnect", async () => {
		const { output, element, frames, flush } = setup()
		for (let i = 0; i < 2050; i++) {
			output.noteOn(60, 100)
		}
		flush()
		expect(element.project!.notes).toHaveLength(2048)
		output.noteOff(60)
		await output.disconnect()
		expect(frames.size).toBe(0)
		expect(output.isConnected).toBe(false)
	})
})