import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sharedWebMidi } from "../../../packages/audiobus/midi/shared-webmidi"
import { CLOCK_OUTPUT_ALL, ClockOutput } from "../source/services/clock-output"

const CLOCK = 0xf8,
	START = 0xfa,
	CONTINUE = 0xfb,
	STOP = 0xfc
const port = (id: string, name = id) => ({
	id,
	name,
	messages: [] as number[][],
	times: [] as number[],
	send(bytes: number[], { time }: { time: number }) {
		this.messages.push(bytes)
		this.times.push(time)
	}
})
let ports: ReturnType<typeof port>[]
let followed: string[]
let running: boolean
let output: ClockOutput
const tick = (position: number, divisions = 24, time = performance.now()) =>
	output.tick({ position, divisions, time })
const count = (target: ReturnType<typeof port>, status: number) =>
	target.messages.filter(([first]) => first === status).length

beforeEach(() => {
	vi.useFakeTimers()
	ports = [port("a", "Drums"), port("b", "Synth")]
	followed = []
	running = true
	vi.spyOn(sharedWebMidi, "outputs", "get").mockImplementation(() => ports as any)
	output = new ClockOutput(
		() => running,
		() => followed
	)
})
afterEach(() => {
	output.stop()
	vi.restoreAllMocks()
	vi.useRealTimers()
})

describe("MIDI clock output", () => {
	it("is off until chosen", () => {
		tick(0)
		expect(ports[0].messages).toEqual([])
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([24, 96, 480, 960])("sends 24 clocks a beat at %i PPQ", (divisions) => {
		output.setDevice("a", "Drums")
		for (let position = 0; position < divisions; position++) {
			tick(position, divisions)
		}
		expect(ports[0].messages[0]).toEqual([START])
		expect(count(ports[0], CLOCK)).toBe(24)
		expect(count(ports[0], START)).toBe(1)
		expect(ports[1].messages).toEqual([])
	})

	it("starts from the top when the first tick is one clock in", () => {
		output.setDevice("a")
		tick(1)
		expect(ports[0].messages).toEqual([[START], [CLOCK], [CLOCK]])
	})

	it("resumes on the next sixteenth", () => {
		output.setDevice("a")
		tick(1000)
		// 1002 clocks is sixteenth 167
		expect(ports[0].messages).toEqual([[0xf2, 167 & 0x7f, 167 >> 7], [CLOCK]])
		tick(1001)
		tick(1002)
		expect(ports[0].messages.slice(2)).toEqual([[CLOCK], [CONTINUE], [CLOCK]])
	})

	it("follows jumps and fills in late ticks", () => {
		output.setDevice("a")
		tick(0)
		tick(3)
		expect(count(ports[0], CLOCK)).toBe(4)
		ports[0].messages.length = 0
		tick(96)
		expect(ports[0].messages).toEqual([[STOP], [0xf2, 16, 0], [CONTINUE], [CLOCK]])
		ports[0].messages.length = 0
		tick(0)
		expect(ports[0].messages).toEqual([[STOP], [START], [CLOCK]])
	})

	it("stops with the transport, never ahead of a scheduled clock", () => {
		output.setDevice(CLOCK_OUTPUT_ALL)
		tick(0, 24, performance.now() + 50)
		output.stop()
		for (const { messages, times } of ports) {
			expect(messages.at(-1)).toEqual([STOP])
			expect(times.at(-1)).toBe(times.at(-2))
		}
		expect(vi.getTimerCount()).toBe(0)
	})

	it("notices a transport that stopped without an event", () => {
		output.setDevice("a")
		tick(0)
		running = false
		vi.advanceTimersByTime(300)
		expect(ports[0].messages.at(-1)).toEqual([STOP])
	})

	it("stops a device that is no longer chosen and starts one plugged in mid-song", () => {
		output.setDevice(CLOCK_OUTPUT_ALL)
		tick(0)
		output.setDevice("b")
		expect(ports[0].messages.at(-1)).toEqual([STOP])
		output.setDevice(CLOCK_OUTPUT_ALL)
		ports.push(port("c"))
		tick(12)
		expect(ports[2].messages).toEqual([[0xf2, 2, 0], [CONTINUE], [CLOCK]])
	})

	it("finds the chosen device by name when its ID changes", () => {
		output.setDevice("old", "Synth")
		tick(0)
		expect(count(ports[1], START)).toBe(1)
		expect(ports[0].messages).toEqual([])
	})

	it("never clocks the device it follows, even after that clock is lost", () => {
		ports = [port("a", "MIDIOUT2 (Drums)"), port("b", "Synth")]
		followed = ["MIDIIN2 (Drums)"]
		output.setDevice(CLOCK_OUTPUT_ALL)
		tick(0)
		followed = []
		tick(1)
		expect(ports[0].messages).toEqual([])
		expect(count(ports[1], CLOCK)).toBe(2)
		output.stop()
		tick(0)
		expect(count(ports[0], START)).toBe(1)
	})

	it("recognises its own clock coming back for a moment after sending", () => {
		output.setDevice("a")
		expect(output.isEcho("Drums")).toBe(false)
		tick(0)
		expect(output.isEcho("Drums")).toBe(true)
		expect(output.isEcho("Synth")).toBe(false)
		vi.advanceTimersByTime(1500)
		expect(output.isEcho("Drums")).toBe(false)
	})
})