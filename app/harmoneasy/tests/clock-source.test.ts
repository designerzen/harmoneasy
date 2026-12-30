// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import IOChainManager from "../../../packages/audiobus/io/IO-chain-manager"
import AbstractInput from "../../../packages/audiobus/io/inputs/abstract-input"
import InputOSC from "../../../packages/audiobus/io/inputs/input-osc"
import { oscToCommand } from "../../../packages/audiobus/io/osc"
import { DVS_CONTROL_VINYL_INPUT_ID } from "../../../packages/audiobus/io/inputs/input-dvs-control-vinyl"
import { createAudioCommand } from "../../../packages/audiobus/commands/audio-command-factory"
import * as Commands from "../../../packages/audiobus/commands/commands"
import { midiToCommand } from "../../../packages/audiobus/midi/midi-command-conversion"
import {
	ClockSourceController,
	clockDvsInputs,
	clockMidiPorts
} from "../source/services/clock-source"
import { sharedWebMidi } from "../../../packages/audiobus/midi/shared-webmidi"
import { MidiClockTracker } from "../source/services/midi-clock-tracker"
import { createClockSourceControls } from "../source/services/clock-source-controls"
import Timer from "../../../packages/netronome/src/timer"
import { chooseOption, type SelectGadget, type SliderGadget } from "../source/libs/gadget-controls"
import { defineGadgetStubs } from "./gadget-stubs"

class MidiInput extends AbstractInput {
	inputDevices = [
		{ id: "clock", name: "Controller" },
		{ id: "other", name: "Other controller" }
	]
	hasMidiInput() {
		return true
	}
	send(bytes: number[], now: number, from = "clock", origin = {}) {
		this.dispatch(midiToCommand(bytes, now, from)!, origin)
	}
}
class DvsInput extends AbstractInput {
	referenceBPM = 120
	setReferenceBPM = vi.fn((bpm: number) => {
		this.referenceBPM = bpm
	})
	get name() {
		return DVS_CONTROL_VINYL_INPUT_ID
	}
	send(type: string, audioTime?: number) {
		const command = createAudioCommand(type, 0, 0, this.name)
		command.audioTime = audioTime
		this.dispatch(command)
	}
}
const dispose: (() => void)[] = []
afterEach(() => {
	dispose.splice(0).forEach((cleanup) => cleanup())
	document.body.replaceChildren()
})
function setup<T extends AbstractInput = MidiInput>(
	connected = true,
	input: T = new MidiInput() as unknown as T
) {
	const timer = {
		now: 0,
		BPM: 120,
		isRunning: false,
		lastRecordedExternalTime: 0,
		ticks: 0,
		bypassed: false,
		start: vi.fn(async () => {
			timer.isRunning = true
		}),
		stop: vi.fn(async () => {
			timer.isRunning = false
		}),
		resetTimer: vi.fn(() => {
			timer.ticks = 0
		}),
		bypass: vi.fn((external: boolean) => {
			timer.bypassed = external
		}),
		externalTrigger: vi.fn(() => {
			if (timer.isRunning && timer.bypassed) {
				timer.ticks++
			}
		})
	}
	if (connected) {
		input.setAsConnected()
	}
	const manager = new IOChainManager({
		timer: timer as any,
		outputMixer: {} as GainNode,
		externalDevices: { input }
	})
	const chain = new IOChain(timer as any)
	chain.setTransformers([])
	chain.addInput(input)
	const id = manager.addChain(chain)
	const link = { setSource: vi.fn(async () => {}) }
	const changed = vi.fn(),
		error = vi.fn()
	const clock = new ClockSourceController(timer, manager, link, changed, error)
	dispose.push(() => {
		clock.destroy()
		manager.destroy()
	})
	const send = (bytes: number[], time = timer.now, from = "clock", origin = {}) => {
		timer.now = time
		;(input as unknown as MidiInput).send(bytes, time, from, origin)
	}
	return { timer, manager, chain, id, input, clock, link, changed, error, send }
}

describe("Main clock source", () => {
	it("drives the real timer at 24 PPQN with the first pulse on beat zero and no internal backend", async () => {
		class ExternalTimer extends Timer {
			clockTime = 0
			get now() {
				return this.clockTime ?? 0
			}
			get clockUnitsToSecondsScale() {
				return 1
			}
		}
		const timer = new ExternalTimer({ type: "audio-worklet", divisions: 24 }, true)
		await timer.loaded
		const divisions: number[] = []
		timer.setCallback((event) => divisions.push(event.divisionsElapsed))
		const input = new MidiInput()
		input.setAsConnected()
		const manager = new IOChainManager({
			timer,
			outputMixer: {} as GainNode,
			externalDevices: { input }
		})
		const chain = new IOChain(timer)
		chain.setTransformers([])
		chain.addInput(input)
		manager.addChain(chain)
		const clock = new ClockSourceController(
			timer,
			manager,
			{ setSource: async () => {} },
			() => {},
			() => {}
		)
		dispose.push(() => {
			clock.destroy()
			manager.destroy()
		})
		await clock.setSource("midi")
		input.send([0xfa], 0)
		for (let i = 0; i < 25; i++) {
			timer.clockTime = i / 48
			input.send([0xf8], timer.now)
			await clock.settled()
		}
		expect(divisions).toEqual([...Array.from({ length: 24 }, (_, i) => i), 0])
		expect(timer.BPM).toBeCloseTo(120)
		expect(timer.isRunning).toBe(true)
		input.send([0xfc], timer.now)
		await clock.settled()
		expect(timer.isRunning).toBe(false)
	})
	it("uses the internal timer and ignores unselected external MIDI clocks and transport", async () => {
		const { clock, timer, send } = setup()
		await clock.setSource("internal")
		expect(timer.bypassed).toBe(false)
		timer.stop.mockClear()
		send([0xfc])
		send([0xf8])
		send([0xfa])
		await clock.settled()
		expect(timer.externalTrigger).not.toHaveBeenCalled()
		expect(timer.stop).not.toHaveBeenCalled()
		expect(timer.isRunning).toBe(true)
		expect(clock.handle(midiToCommand([0x90, 94, 127], 0, "clock")!)).toBe(false)
	})
	it("starts from MIDI Start, emits every incoming pulse, estimates tempo, pauses and continues without rewinding", async () => {
		const { clock, timer, send } = setup()
		await clock.setSource("midi")
		expect(timer.bypassed).toBe(true)
		expect(timer.isRunning).toBe(false)
		send([0xfa])
		for (let i = 1; i <= 24; i++) {
			send([0xf8], i / 48)
		}
		await clock.settled()
		expect(timer.ticks).toBe(24)
		expect(timer.BPM).toBeCloseTo(120)
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		send([0xfc])
		send([0xf8], 0.7)
		await clock.settled()
		expect(timer.ticks).toBe(24)
		send([0xfb])
		send([0xf8], 0.8)
		await clock.settled()
		expect(timer.ticks).toBe(25)
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		send([0xfa])
		send([0xf8], 0.9)
		await clock.settled()
		expect(timer.ticks).toBe(1)
	})
	it("does not combine different devices and consumes a shared input only once across inactive chains", async () => {
		const { clock, timer, send, manager, chain, id } = setup()
		const clone = manager.getChain(manager.cloneChain(id))!
		await clock.setSource("midi")
		chain.setActive(false)
		clone.setActive(false)
		send([0xfa])
		send([0xf8], 0.1, "other")
		send([0xf8], 0.2)
		await clock.settled()
		expect(timer.ticks).toBe(1)
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		await clock.pinMidiDevice("other")
		expect(timer.isRunning).toBe(false)
		send([0xfa], 0.3, "other")
		send([0xf8], 0.4, "clock")
		send([0xf8], 0.5, "other")
		await clock.settled()
		expect(timer.ticks).toBe(1)
	})
	it("handles Mackie play, stop and rewind on channel 1 without treating button releases as notes", async () => {
		const { clock, timer, send } = setup()
		await clock.setSource("midi")
		send([0x90, 94, 127])
		send([0x80, 94, 0])
		send([0xf8], 0.1)
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		expect(timer.ticks).toBe(1)
		expect(timer.resetTimer).not.toHaveBeenCalled()
		send([0x90, 93, 127])
		send([0x90, 93, 0])
		await clock.settled()
		expect(timer.isRunning).toBe(false)
		send([0x90, 91, 127])
		await clock.settled()
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		expect(clock.handle(midiToCommand([0x91, 94, 127], 0, "clock")!)).toBe(false)
		expect(clock.handle(midiToCommand([0x90, 60, 127], 0, "clock")!)).toBe(false)
	})
	it("accepts MIDI Machine Control play and stop without confusing them with clock pulses", async () => {
		const { clock, timer, send } = setup()
		await clock.setSource("midi")
		send([0xf0, 0x7f, 0x7f, 6, 2, 0xf7])
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		expect(timer.ticks).toBe(0)
		send([0xf0, 0x7f, 0x7f, 6, 1, 0xf7])
		await clock.settled()
		expect(timer.isRunning).toBe(false)
	})
	it("halts MIDI-only transport on disconnect and waits when no connected port exists", async () => {
		const { clock, timer, input, send } = setup()
		await clock.setSource("midi")
		send([0xfa])
		await clock.settled()
		input.setAsDisconnected()
		await clock.settled()
		expect(timer.isRunning).toBe(false)
		expect(clockMidiPorts(setup(false).manager)).toEqual([])
		const waiting = setup(false).clock
		await waiting.setSource("midi")
		expect(waiting.source).toBe("midi")
	})
	it("keeps the selected clock port on hot unplug instead of following another connected device", async () => {
		const { clock, timer, input, send } = setup()
		await clock.pinMidiDevice("clock")
		await clock.setSource("midi")
		send([0xfa])
		await clock.settled()
		input.inputDevices = [{ id: "other", name: "Other controller" }]
		input.dispatchEvent(new Event("deviceListChanged"))
		await clock.settled()
		expect(timer.isRunning).toBe(false)
		expect(clock.pinnedDevice).toBe("clock")
		send([0xfa], 0.1, "other")
		send([0xf8], 0.2, "other")
		await clock.settled()
		expect(timer.isRunning).toBe(false)
		expect(timer.ticks).toBe(0)
	})
	it("follows a DAW transport sent over the OSC bridge as a MIDI clock port", async () => {
		const input = new InputOSC()
		const { clock, timer, manager } = setup(true, input)
		expect(clockMidiPorts(manager)).toEqual([{ id: input.uuid, name: "OSC Bridge" }])
		await clock.setSource("midi")
		const send = (message: string, time: number) => {
			timer.now = time
			const address = `/harmoneasy/${message}`
			clock.handle(oscToCommand({ address, args: [] }, "/harmoneasy", time, input.uuid)!)
		}
		send("start", 0)
		send("clock", 0)
		send("clock", 0.02)
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		expect(clock.midiDevice).toBe(input.uuid)
		// The first pulse after start marks the downbeat without advancing.
		expect(timer.externalTrigger.mock.calls.map(([advance]) => advance)).toEqual([false, true])
		send("stop", 0.04)
		await clock.settled()
		expect(timer.isRunning).toBe(false)
	})
	it("keeps shared clock authority with the room and restores the internal worker when switching back", async () => {
		const { clock, timer, manager, send, link } = setup()
		await clock.setSource("shared")
		expect(timer.bypassed).toBe(true)
		expect(timer.isRunning).toBe(false)
		timer.isRunning = true // A room session has started the timer.
		expect(manager.transportRunning).toBe(true)
		send([0xfc])
		send([0xf8], 0.1)
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		expect(timer.ticks).toBe(0)
		expect(clock.handle({ type: "tempoTap" } as any)).toBe(true)
		expect(clock.handle({ type: "playbackToggle" } as any)).toBe(true)
		await clock.setSource("internal")
		expect(link.setSource).toHaveBeenLastCalledWith("internal")
		expect(timer.bypassed).toBe(false)
		expect(timer.isRunning).toBe(true)
	})
	it("allows one manual tick per press, and does not advance while paused", async () => {
		const { clock, timer, manager } = setup()
		await clock.setSource("manual")
		await clock.manualTick()
		expect(timer.ticks).toBe(1)
		await manager.transport("stop")
		await clock.manualTick()
		expect(timer.ticks).toBe(1)
		await clock.setSource("internal")
		await clock.manualTick()
		expect(timer.ticks).toBe(1)
	})
})

describe("Automatic MIDI clock", () => {
	// Real netronome timers check musical position; the clock only watches performance.now()
	const autoSetup = async (divisions = 24) => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] })
		dispose.push(() => vi.useRealTimers())
		class SteppedTimer extends Timer {
			get now() {
				return performance.now() / 1000
			}
			get clockUnitsToSecondsScale() {
				return 1
			}
		}
		const timer = new SteppedTimer({ type: "audio-worklet", divisions }, true)
		await timer.loaded
		// The internal engine is a worklet, which this environment has not got
		let internal = false
		const startTimer = timer.startTimer.bind(timer)
		timer.startTimer = async (callback) => {
			internal = !timer.isBypassed
			if (!internal) {
				return startTimer(callback)
			}
			timer.isRunning = true
			return { time: 0, interval: 0, worker: null }
		}
		const input = new MidiInput()
		input.setAsConnected()
		const manager = new IOChainManager({
			timer,
			outputMixer: {} as GainNode,
			externalDevices: { input }
		})
		const chain = new IOChain(timer)
		chain.setTransformers([])
		chain.addInput(input)
		manager.addChain(chain)
		const beats: number[] = []
		timer.setCallback((event) =>
			beats.push(event.barsElapsed * event.bars + event.bar + event.divisionsElapsed / 24)
		)
		const link = { setSource: vi.fn(async () => {}), inRoom: false }
		const error = vi.fn()
		const clock = new ClockSourceController(timer, manager, link, () => {}, error)
		dispose.push(() => {
			clock.destroy()
			manager.destroy()
			expect(error).not.toHaveBeenCalled()
		})
		await clock.setSource("auto")
		const send = async (bytes: number[], from = "clock") => {
			input.send(bytes, performance.now() / 1000, from)
			await clock.settled()
		}
		/** Pulses at a tempo, each followed by the time to the next */
		const pulses = async (count: number, bpm = 120, from = "clock") => {
			for (let i = 0; i < count; i++) {
				await send([0xf8], from)
				vi.advanceTimersByTime(60000 / bpm / 24)
			}
			await clock.settled()
		}
		const silence = async (ms: number) => {
			vi.advanceTimersByTime(ms)
			await clock.settled()
		}
		return { timer, manager, input, clock, link, beats, send, pulses, silence }
	}
	const spp = (beats: number) => [0xf2, beats & 127, beats >> 7]

	it("plays internally until a device starts, then follows it from bar 1, stops with it and obeys its next start", async () => {
		const { clock, timer, manager, beats, send, pulses } = await autoSetup()
		expect([clock.source, timer.isBypassed, manager.transportRunning]).toEqual([
			"internal",
			false,
			true
		])
		await send([0xfa])
		await pulses(48, 90)
		expect([clock.source, clock.midiDevice, timer.isBypassed]).toEqual(["midi", "clock", true])
		expect(beats[0]).toBe(0)
		expect(beats.at(-1)).toBeCloseTo(47 / 24)
		expect(timer.BPM).toBeCloseTo(90)
		await send([0xfc])
		expect(manager.transportRunning).toBe(false)
		await pulses(10, 90)
		expect(beats).toHaveLength(48)
		await send([0xfa])
		await pulses(1, 90)
		expect(beats.at(-1)).toBe(0)
	})
	it("takes only the tempo from a device that idles its clock, without interrupting playback", async () => {
		const { clock, timer, manager, beats, pulses } = await autoSetup()
		const changes = vi.fn()
		manager.addEventListener("transportChanged", changes)
		await pulses(4, 100)
		expect(clock.source).toBe("internal")
		await pulses(20, 100)
		expect(clock.source).toBe("midi")
		expect(timer.BPM).toBeCloseTo(100)
		expect(manager.transportRunning).toBe(true)
		expect(changes).not.toHaveBeenCalled()
		expect(beats.length).toBeGreaterThan(10)
	})
	it("does not follow its own clock returned by a device it sends to", async () => {
		const { clock, manager, send, pulses } = await autoSetup()
		clock.isEcho = () => true
		await send([0xfa])
		await pulses(48, 90)
		await send([0xfc])
		expect([clock.source, manager.transportRunning]).toEqual(["internal", true])
	})
	it("keeps playing internally at the last tempo when the clock is lost, and picks it up again", async () => {
		const { clock, timer, manager, send, pulses, silence } = await autoSetup()
		await send([0xfa])
		await pulses(30, 140)
		await silence(1200)
		expect([clock.source, timer.isBypassed, manager.transportRunning]).toEqual([
			"internal",
			false,
			true
		])
		expect(timer.BPM).toBeCloseTo(140)
		await pulses(30, 140)
		expect(clock.source).toBe("midi")
	})
	it("stops instead when asked to, and does the same when the device is unplugged", async () => {
		const { clock, manager, input, send, pulses, silence } = await autoSetup()
		clock.keepPlaying = false
		await send([0xfa])
		await pulses(30)
		await silence(1200)
		expect([clock.source, manager.transportRunning]).toEqual(["internal", false])
		clock.keepPlaying = true
		await send([0xfa])
		await pulses(3)
		input.inputDevices = []
		input.dispatchEvent(new Event("deviceListChanged"))
		await clock.settled()
		expect([clock.source, manager.transportRunning]).toEqual(["internal", true])
	})
	it("plays on the internal clock when a controller sends Start without a clock, and still stops with it", async () => {
		const { clock, timer, manager, send, silence } = await autoSetup()
		await send([0xfc])
		expect(manager.transportRunning).toBe(false)
		await send([0xfa])
		await silence(1200)
		expect([clock.source, timer.isBypassed, manager.transportRunning]).toEqual([
			"internal",
			false,
			true
		])
		await send([0xfc])
		expect(manager.transportRunning).toBe(false)
	})
	it("lets the person stop and rejoin in step with the device, or play alone while it is silent", async () => {
		const { clock, manager, timer, beats, send, pulses, silence } = await autoSetup()
		await send([0xfa])
		await pulses(24)
		await manager.transport("stop")
		await pulses(24)
		expect(beats).toHaveLength(24)
		await manager.transport("start")
		await pulses(1)
		expect(beats.at(-1)).toBe(2)
		await send([0xfc])
		await silence(400)
		await manager.transport("start")
		await silence(400)
		expect([clock.source, timer.isBypassed, manager.transportRunning]).toEqual([
			"internal",
			false,
			true
		])
	})
	it("continues from the song position pointer, including one sent before the clock was followed", async () => {
		const { beats, send, pulses } = await autoSetup()
		await send(spp(200))
		await send([0xfb])
		await pulses(2)
		expect(beats).toEqual([50, 50 + 1 / 24])
		await send(spp(16))
		await pulses(1)
		expect(beats.at(-1)).toBe(4)
	})
	it("counts 24 pulses per quarter note whatever the timer resolution, and restores it afterwards", async () => {
		const { clock, timer, beats, send, pulses } = await autoSetup(96)
		await send([0xfa])
		await pulses(25)
		expect(timer.divisions).toBe(24)
		expect(beats.at(-1)).toBe(1)
		await send([0xfc])
		await clock.setSource("internal")
		expect(timer.divisions).toBe(96)
	})
	it("ignores a second playing device, but follows it once the first stops", async () => {
		const { clock, beats, send, pulses } = await autoSetup()
		await send([0xfa])
		await pulses(6)
		await send([0xfa], "other")
		await send([0xf8], "other")
		expect(clock.midiDevice).toBe("clock")
		expect(beats).toHaveLength(6)
		await send([0xfc])
		await send([0xfa], "other")
		await send([0xf8], "other")
		expect(clock.midiDevice).toBe("other")
		expect(beats.at(-1)).toBe(0)
	})
	it("honours the overrides: one device, tempo only, internal only and shared rooms", async () => {
		const { clock, manager, link, send, pulses } = await autoSetup()
		await clock.pinMidiDevice("other")
		await send([0xfa])
		await pulses(30)
		expect(clock.source).toBe("internal")
		await clock.pinMidiDevice("")
		clock.followTransport = false
		await send([0xfa])
		expect(clock.source).toBe("internal")
		await pulses(30)
		expect(clock.source).toBe("midi")
		await send([0xfc])
		expect(manager.transportRunning).toBe(true)
		clock.followTransport = true
		await clock.setSource("internal")
		await send([0xfa])
		await pulses(30)
		expect(clock.source).toBe("internal")
		await clock.setSource("auto")
		link.inRoom = true
		await send([0xfa])
		await pulses(30)
		expect(clock.source).toBe("internal")
	})
	it("joins a song already playing when MIDI is chosen, instead of waiting for the next Start", async () => {
		const { clock, manager, beats, send, pulses } = await autoSetup()
		await clock.setSource("internal")
		await send([0xfa])
		await pulses(36)
		await clock.setSource("midi")
		expect(manager.transportRunning).toBe(true)
		await pulses(1)
		expect(beats).toEqual([1.5])
	})
	it("leaves notes alone, even those Mackie controllers use as buttons", async () => {
		const { clock, send } = await autoSetup()
		await send([0xfa])
		expect(clock.source).toBe("midi")
		expect(clock.handle(midiToCommand([0x90, 94, 127], 0, "clock")!)).toBe(false)
	})
	it("hears WebMIDI ports that are not in any chain", async () => {
		const { clock, beats } = await autoSetup()
		const device = { id: "drum-machine", name: "Drum machine" }
		vi.spyOn(sharedWebMidi, "inputs", "get").mockReturnValue([device] as any)
		dispose.push(() => vi.restoreAllMocks())
		sharedWebMidi.dispatchEvent(new CustomEvent("deviceListChanged"))
		for (const data of [[0xfa], [0xf8], [0x90, 60, 1], [0xf8]]) {
			sharedWebMidi.dispatchEvent(
				new CustomEvent("midimessage", { detail: { device, event: { message: { data } } } })
			)
		}
		await clock.settled()
		expect(clock.midiDeviceName).toBe("Drum machine")
		expect(beats).toEqual([0, 1 / 24])
	})
	it("reports a steady tempo through port jitter and follows a real change within a beat", () => {
		const tracker = new MidiClockTracker()
		let time = 0,
			seed = 7
		const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.006
		const run = (count: number, bpm: number) => {
			const heard: number[] = []
			for (let i = 0; i < count; i++) {
				time += 60 / bpm / 24
				tracker.pulse(time + jitter(), time)
				heard.push(tracker.bpm ?? 0)
			}
			return heard
		}
		const settled = run(480, 120).slice(96)
		expect(Math.max(...settled.map((bpm) => Math.abs(bpm - 120)))).toBeLessThan(0.5)
		expect(Math.abs(run(48, 140).at(-1)! - 140)).toBeLessThan(3)
	})
})

describe("DVS clock source", () => {
	const dvsSetup = () => setup(true, new DvsInput())
	it("is rejected unless a connected DVS input exists", async () => {
		await expect(setup(false, new DvsInput()).clock.setSource("dvs")).rejects.toThrow(
			"Connect a DVS control vinyl input"
		)
		await expect(setup().clock.setSource("dvs")).rejects.toThrow("Connect a DVS")
		expect(clockDvsInputs(dvsSetup().manager)).toHaveLength(1)
	})
	it("pulses the timer from DVS_CLOCK using the audio time, starting on DVS_START without rewinding later", async () => {
		const { clock, timer, input } = dvsSetup()
		await clock.setSource("dvs")
		expect(timer.bypassed).toBe(true)
		expect(timer.isRunning).toBe(false)
		timer.start.mockClear()
		timer.BPM = 90
		// Handling lags the zero crossings; tempo and timing come from the worklet's audio time
		timer.now = 5.6
		input.send(Commands.DVS_START, 5)
		for (let i = 0; i < 24; i++) {
			input.send(Commands.DVS_CLOCK, 5 + i / 48)
		}
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		expect(timer.start).toHaveBeenCalledTimes(1)
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		expect(timer.ticks).toBe(24)
		expect(timer.externalTrigger.mock.calls[0]).toEqual([
			false,
			5,
			{ scheduledContextTimeSeconds: 5 }
		])
		expect(timer.externalTrigger.mock.calls[1][1]).toBeCloseTo(5 + 1 / 48)
		expect(timer.BPM).toBeCloseTo(120)
	})
	it("keeps the tempo across a reverse hold instead of counting the gap", async () => {
		const { clock, timer, input } = dvsSetup()
		await clock.setSource("dvs")
		timer.now = 5.5
		input.send(Commands.DVS_START, 5)
		for (let i = 0; i < 12; i++) {
			input.send(Commands.DVS_CLOCK, 5 + i / 48)
		}
		await clock.settled()
		// held for about a second, then forward again
		timer.now = 7
		for (let i = 0; i < 3; i++) {
			input.send(Commands.DVS_CLOCK, 6.5 + i / 48)
		}
		await clock.settled()
		expect(timer.ticks).toBe(15)
		expect(timer.BPM).toBeCloseTo(120)
	})
	it("falls back to the timer clock when the DVS audio time is on a different clock", async () => {
		const { clock, timer, input } = dvsSetup()
		await clock.setSource("dvs")
		timer.now = 42
		input.send(Commands.DVS_START, 5)
		input.send(Commands.DVS_CLOCK, 5)
		await clock.settled()
		expect(timer.externalTrigger.mock.calls[0]).toEqual([false])
	})
	it("starts on the first tick when the platter was already spinning, and swallows local transport", async () => {
		const { clock, timer, input } = dvsSetup()
		await clock.setSource("dvs")
		input.send(Commands.DVS_CLOCK, 1)
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		input.send(Commands.PLAYBACK_STOP)
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		input.send(Commands.DVS_STOP, 2)
		await clock.settled()
		expect(timer.isRunning).toBe(false)
		input.send(Commands.PLAYBACK_START)
		await clock.settled()
		expect(timer.isRunning).toBe(false)
	})
	it("resumes from the paused position, or rewinds on every start when dvsRestartOnStart is set", async () => {
		const { clock, timer, input } = dvsSetup()
		await clock.setSource("dvs")
		input.send(Commands.DVS_START, 1)
		input.send(Commands.DVS_CLOCK, 1)
		input.send(Commands.DVS_STOP, 2)
		await clock.settled()
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		timer.externalTrigger.mockClear()
		input.send(Commands.DVS_START, 3)
		input.send(Commands.DVS_CLOCK, 3)
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		expect(timer.externalTrigger).toHaveBeenCalledWith(true)
		input.send(Commands.DVS_STOP, 4)
		clock.dvsRestartOnStart = true
		timer.externalTrigger.mockClear()
		input.send(Commands.DVS_START, 5)
		input.send(Commands.DVS_CLOCK, 5)
		await clock.settled()
		expect(timer.resetTimer).toHaveBeenCalledTimes(2)
		expect(timer.externalTrigger).toHaveBeenCalledWith(false)
	})
	it("does not pulse or touch transport from DVS commands in other modes", async () => {
		const { clock, timer, input } = dvsSetup()
		for (const source of ["internal", "manual"] as const) {
			await clock.setSource(source)
			timer.start.mockClear()
			timer.stop.mockClear()
			timer.externalTrigger.mockClear()
			input.send(Commands.DVS_START, 1)
			input.send(Commands.DVS_CLOCK, 1)
			input.send(Commands.DVS_STOP, 2)
			await clock.settled()
			expect(timer.externalTrigger).not.toHaveBeenCalled()
			expect(timer.start).not.toHaveBeenCalled()
			expect(timer.stop).not.toHaveBeenCalled()
		}
	})
	it("halts transport when the DVS input disconnects", async () => {
		const { clock, timer, input } = dvsSetup()
		await clock.setSource("dvs")
		input.send(Commands.DVS_START, 1)
		await clock.settled()
		expect(timer.isRunning).toBe(true)
		input.setAsDisconnected()
		await clock.settled()
		expect(timer.isRunning).toBe(false)
	})
	it("re-aligns the downbeat on the manual tick instead of pulsing, and pushes the reference BPM to inputs", async () => {
		const { clock, timer, input } = dvsSetup()
		await clock.setSource("dvs")
		input.send(Commands.DVS_START, 1)
		input.send(Commands.DVS_CLOCK, 1)
		await clock.settled()
		timer.resetTimer.mockClear()
		timer.externalTrigger.mockClear()
		await clock.manualTick()
		expect(timer.resetTimer).toHaveBeenCalledTimes(1)
		expect(timer.externalTrigger).not.toHaveBeenCalled()
		input.send(Commands.DVS_CLOCK, 1.02)
		await clock.settled()
		expect(timer.externalTrigger).toHaveBeenCalledWith(false)
		clock.setDvsReferenceBPM(90)
		expect(input.referenceBPM).toBe(90)
		expect(() => clock.setDvsReferenceBPM(0)).toThrow(RangeError)
	})
})

describe("Clock source controls", () => {
	beforeEach(defineGadgetStubs)
	it("offers DVS control vinyl only while a DVS input is connected, with a reference BPM field", async () => {
		document.body.innerHTML = readFileSync("index.html", "utf8").replace(
			/<script\b[^>]*>[\s\S]*?<\/script>/gi,
			""
		)
		const { timer, manager, input } = setup(false, new DvsInput())
		const persistBpm = vi.fn()
		const persistRestart = vi.fn()
		const clock = createClockSourceControls(
			timer,
			manager,
			{ setSource: vi.fn(async () => {}) },
			vi.fn(),
			vi.fn(),
			async () => {},
			persistBpm,
			persistRestart
		)
		dispose.push(() => clock.destroy())
		const select = document.getElementById("clock-source") as SelectGadget
		const bpm = document.getElementById("clock-dvs-bpm") as HTMLInputElement
		expect(select.querySelector('ui-select-item[value="dvs"]')).toBeNull()
		input.setAsConnected()
		expect(select.querySelector('ui-select-item[value="dvs"]')).not.toBeNull()
		expect(document.getElementById("clock-dvs-label")!.hidden).toBe(true)
		await clock.setSource("dvs")
		expect(document.getElementById("clock-dvs-label")!.hidden).toBe(false)
		bpm.value = "98"
		bpm.dispatchEvent(new Event("change"))
		expect(clock.dvsReferenceBPM).toBe(98)
		expect(input.referenceBPM).toBe(98)
		expect(persistBpm).toHaveBeenCalledWith(98)
		const restart = document.getElementById("clock-dvs-restart") as HTMLElement & {
			checked: boolean
		}
		expect(document.getElementById("clock-dvs-restart-label")!.hidden).toBe(false)
		expect(restart.checked).toBe(false)
		restart.click()
		expect(clock.dvsRestartOnStart).toBe(true)
		expect(persistRestart).toHaveBeenCalledWith(true)
		window.dispatchEvent(new Event("pagehide"))
	})
	it("starts microphone following from the select and returns to Internal on failure", async () => {
		document.body.innerHTML = readFileSync("index.html", "utf8").replace(
			/<script\b[^>]*>[\s\S]*?<\/script>/gi,
			""
		)
		const { timer, manager } = setup(false)
		const follow = vi.fn(async (_enabled: boolean) => {})
		const clock = createClockSourceControls(
			timer,
			manager,
			{ setSource: vi.fn(async () => {}) },
			vi.fn(),
			vi.fn(),
			follow
		)
		dispose.push(() => clock.destroy())
		const select = document.getElementById("clock-source") as SelectGadget
		const choose = async (value: string) => {
			chooseOption(select, value)
			await vi.waitFor(() => expect(select.hasAttribute("disabled")).toBe(false))
		}
		await choose("microphone")
		expect(follow).toHaveBeenLastCalledWith(true)
		expect(select.value).toBe("microphone")
		expect(clock.source).toBe("internal")
		expect(timer.bypassed).toBe(false)
		await choose("manual")
		expect(follow).toHaveBeenLastCalledWith(false)
		expect(document.getElementById("swing")!.hasAttribute("disabled")).toBe(true)
		follow.mockImplementation(async (enabled) => {
			if (enabled) {
				throw new Error("Microphone denied")
			}
		})
		await choose("microphone")
		expect(select.value).toBe("internal")
		expect(document.getElementById("clock-source-status")!.textContent).toBe(
			"Microphone denied"
		)
		window.dispatchEvent(new Event("pagehide"))
	})

	it("is automatic by default, says what it follows and keeps local transport available", async () => {
		document.body.innerHTML = readFileSync("index.html", "utf8").replace(
			/<script\b[^>]*>[\s\S]*?<\/script>/gi,
			""
		)
		const { timer, manager, send } = setup()
		const persist = vi.fn()
		const clock = createClockSourceControls(
			timer,
			manager,
			{ setSource: vi.fn(async () => {}) },
			persist,
			vi.fn()
		)
		dispose.push(() => clock.destroy())
		await clock.setSource("auto")
		const text = (id: string) => document.getElementById(id)!.textContent
		expect((document.getElementById("clock-source") as SelectGadget).value).toBe("auto")
		expect(text("clock-source-readout")).toBe("Auto")
		expect(text("clock-source-status")).toContain("Using your tempo.")
		send([0xfa])
		send([0xf8], 0.02)
		await clock.settled()
		expect((document.getElementById("clock-source") as SelectGadget).value).toBe("auto")
		expect(text("clock-source-readout")).toBe("MIDI")
		expect(text("clock-source-status")).toContain("Following Controller. Choose Internal")
		expect(document.getElementById("tempo")!.hasAttribute("disabled")).toBe(true)
		expect((document.getElementById("btn-transport-stop") as HTMLButtonElement).disabled).toBe(
			false
		)
		send([0xfc])
		await clock.settled()
		expect(text("clock-source-status")).toContain("which is stopped")
		document.getElementById("clock-follow-transport")!.click()
		expect(clock.followTransport).toBe(false)
		expect(persist).toHaveBeenLastCalledWith(
			expect.objectContaining({ source: "auto", device: "", followTransport: false })
		)
		window.dispatchEvent(new Event("pagehide"))
	})

	it("adds the MIDI option on connection, hides QR controls for external clocks, and ticks via Space without typing interference", async () => {
		document.body.innerHTML = readFileSync("index.html", "utf8").replace(
			/<script\b[^>]*>[\s\S]*?<\/script>/gi,
			""
		)
		const { timer, manager, input } = setup(false)
		const persist = vi.fn()
		const clock = createClockSourceControls(
			timer,
			manager,
			{ setSource: vi.fn(async () => {}) },
			persist,
			vi.fn()
		)
		dispose.push(() => clock.destroy())
		const select = document.getElementById("clock-source") as SelectGadget
		expect(select.querySelector('ui-select-item[value="midi"]')).toBeNull()
		input.setAsConnected()
		expect(select.querySelector('ui-select-item[value="midi"]')).not.toBeNull()
		expect(document.getElementById("clock-keep-playing-label")!.hidden).toBe(true)
		await clock.setSource("midi")
		const devices = document.querySelector("#clock-midi-device ui-select-content")!
		expect(
			[...devices.querySelectorAll("ui-select-item")].map((item) =>
				item.getAttribute("value")
			)
		).toEqual(["any", "clock", "other"])
		expect((document.getElementById("clock-midi-device") as SelectGadget).value).toBe("any")
		expect(document.getElementById("clock-midi-label")!.hidden).toBe(false)
		await clock.setSource("manual")
		window.dispatchEvent(
			new KeyboardEvent("keydown", { code: "Space", bubbles: true, cancelable: true })
		)
		await clock.settled()
		expect(timer.ticks).toBe(1)
		const text = document.createElement("textarea")
		document.body.append(text)
		text.dispatchEvent(
			new KeyboardEvent("keydown", { code: "Space", bubbles: true, cancelable: true })
		)
		window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", repeat: true }))
		await clock.settled()
		expect(timer.ticks).toBe(1)
		expect((document.getElementById("tempo") as SliderGadget).hasAttribute("disabled")).toBe(
			true
		)
		expect(document.getElementById("btn-clock-tick")!.hidden).toBe(false)
		expect(persist).toHaveBeenLastCalledWith({
			source: "manual",
			device: "",
			deviceName: "",
			followTransport: true,
			keepPlaying: true
		})
		window.dispatchEvent(new Event("pagehide"))
	})
})