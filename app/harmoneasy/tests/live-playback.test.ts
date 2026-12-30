import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import IOChainManager from "../../../packages/audiobus/io/IO-chain-manager"
import AbstractInput from "../../../packages/audiobus/io/inputs/abstract-input"
import { Transformer } from "../../../packages/audiobus/io/transformers/abstract-transformer"
import { NOTE_OFF, NOTE_ON } from "../../../packages/audiobus/commands/commands"
import type { IAudioCommand } from "../../../packages/audiobus/commands/audio-command-interface"

const resources: IOChainManager[] = []
beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	resources.splice(0).forEach((manager) => manager.destroy())
	vi.useRealTimers()
})

/** Repeats each note an octave up, half a second later. */
class Echo extends Transformer<Record<string, never>> {
	pending: IAudioCommand[] = []
	ticks = 0
	transform(commands: IAudioCommand[]) {
		return commands.flatMap((command) => [
			command,
			{ ...command, number: command.number + 12, startAt: command.startAt + 0.5 }
		])
	}
	tick(): IAudioCommand[] {
		this.ticks++
		return this.pending.splice(0)
	}
}

function setup(running = false, transformers: Transformer<any>[] = []) {
	const started = Date.now()
	const timer = {
		get now() {
			return (Date.now() - started) / 1000
		},
		BPM: 120,
		isRunning: running,
		start: vi.fn(() => (timer.isRunning = true)),
		stop: vi.fn(() => (timer.isRunning = false)),
		resetTimer: vi.fn()
	} as any
	const input = new AbstractInput({ now: () => timer.now })
	const sink = {
		uuid: "sink",
		name: "sink",
		description: "",
		isHidden: false,
		isConnected: true,
		noteOn: vi.fn(),
		noteOff: vi.fn(),
		allNotesOff: vi.fn(),
		disconnect: vi.fn()
	}
	const manager = new IOChainManager({ timer, outputMixer: {} as GainNode })
	resources.push(manager)
	const chain = new IOChain(timer)
	chain.setTransformers(transformers)
	chain.addInput(input)
	chain.addOutput(sink as any)
	manager.addChain(chain)
	const play = (type: string, number = 60) =>
		input.dispatch({
			type,
			number,
			velocity: type === NOTE_ON ? 100 : 0,
			channel: 1,
			startAt: timer.now
		} as any)
	return { timer, input, sink, manager, chain, play }
}
const settle = (time = 0) => vi.advanceTimersByTimeAsync(time)

describe("live playback while the transport is stopped", () => {
	it("plays and releases notes without a clock tick", async () => {
		const { play, sink, timer } = setup()
		play(NOTE_ON)
		await settle()
		expect(sink.noteOn).toHaveBeenCalledTimes(1)
		play(NOTE_OFF)
		await settle()
		expect(sink.noteOff).toHaveBeenCalledTimes(1)
		expect(timer.start).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it("ignores the quantise grid, which needs a clock", async () => {
		const { play, sink, chain } = setup()
		vi.spyOn(chain.transformerManager, "isQuantised", "get").mockReturnValue(true)
		vi.spyOn(chain.transformerManager, "quantiseFidelity", "get").mockReturnValue(24)
		play(NOTE_ON)
		await settle()
		expect(sink.noteOn).toHaveBeenCalledTimes(1)
	})

	it("times the echoes a note causes", async () => {
		const { play, sink } = setup(false, [new Echo({})])
		play(NOTE_ON)
		await settle(400)
		expect(sink.noteOn).toHaveBeenCalledTimes(1)
		await settle(150)
		expect(sink.noteOn).toHaveBeenCalledTimes(2)
	})

	it("starts nothing by itself and rests after the effects go quiet", async () => {
		const echo = new Echo({})
		const { play, chain, sink } = setup(false, [echo])
		chain.addCommand({ type: NOTE_ON, number: 40, velocity: 100, startAt: 0 } as any)
		await settle(1000)
		expect(echo.ticks).toBe(0)
		play(NOTE_ON)
		await settle(1000)
		expect(echo.ticks).toBeGreaterThan(0)
		expect(sink.noteOn.mock.calls.some(([number]) => number === 40)).toBe(false)
		await settle(61_000)
		expect(vi.getTimerCount()).toBe(0)
	})

	it("waits for the clock while the transport runs", async () => {
		const { play, sink, manager } = setup(true)
		play(NOTE_ON)
		await settle(100)
		expect(sink.noteOn).not.toHaveBeenCalled()
		expect(manager.updateTime(1, 1)).toHaveLength(1)
		await settle()
		expect(sink.noteOn).toHaveBeenCalledTimes(1)
	})

	it("drops pending echoes when the transport starts", async () => {
		const { play, sink, manager } = setup(false, [new Echo({})])
		play(NOTE_ON)
		await settle()
		await manager.transport("start")
		await settle(1000)
		expect(manager.updateTime(2, 1)).toEqual([])
		expect(sink.noteOn).toHaveBeenCalledTimes(1)
		expect(vi.getTimerCount()).toBe(0)
	})

	it("hands pending echoes to a transport someone else started", async () => {
		const { play, sink, manager, timer } = setup(false, [new Echo({})])
		manager.externallyControlledTransport = true
		play(NOTE_ON)
		await settle()
		timer.isRunning = true
		await settle(1000)
		expect(sink.noteOn).toHaveBeenCalledTimes(1)
		expect(manager.updateTime(1, 1)).toHaveLength(1)
	})

	it("stops with the chain", async () => {
		const { play, sink, chain } = setup(false, [new Echo({})])
		play(NOTE_ON)
		await settle()
		chain.setActive(false)
		await settle(1000)
		expect(sink.noteOn).toHaveBeenCalledTimes(1)
		expect(vi.getTimerCount()).toBe(0)
	})
})