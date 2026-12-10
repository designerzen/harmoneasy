import { describe, expect, it } from "vitest"
import AudioCommandQueue from "../../../packages/audiobus/io/audio-command-queue"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import type { IAudioCommand } from "../../../packages/audiobus/commands/audio-command-interface"
import { NOTE_ON, NOTE_OFF, CONTROL_CHANGE } from "../../../packages/audiobus/commands/commands"

const command = (startAt: number, type = NOTE_ON, number = 60): IAudioCommand =>
	({ startAt, type, number, velocity: 100, channel: 1 }) as IAudioCommand

describe("audio command scheduler", () => {
	it("drains out-of-order arrivals chronologically, preserving ties across batches", () => {
		const queue = new AudioCommandQueue()
		const future = command(10)
		const on = command(1)
		const off = command(1, NOTE_OFF)
		const earlier = command(0)
		queue.addAll([future, on])
		queue.addAll([off, earlier])
		expect(queue.drain(1)).toEqual([earlier, on, off])
		expect(queue.length).toBe(1)
		expect(queue.drain(9)).toEqual([])
		expect(queue.drain(10)).toEqual([future])
		expect(queue.drain(11)).toEqual([])
	})

	it("matches the scan-and-stable-sort scheduler over mixed insertions and drains", () => {
		const queue = new AudioCommandQueue()
		let reference: IAudioCommand[] = []
		let seed = 42
		for (let tick = 0; tick < 200; tick++) {
			for (let index = 0; index < 13; index++) {
				seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
				const event = command(seed % 250, index % 2 ? NOTE_OFF : NOTE_ON, index)
				reference.push(event)
				queue.push(event)
			}
			const expected = reference
				.filter((event) => event.startAt <= tick)
				.sort((a, b) => a.startAt - b.startAt)
			reference = reference.filter((event) => event.startAt > tick)
			expect(queue.drain(tick)).toEqual(expected)
			expect(queue.length).toBe(reference.length)
		}
		expect(queue.drain(Infinity)).toEqual(reference.sort((a, b) => a.startAt - b.startAt))
	})

	it("checks only the earliest timestamp on ticks with no due events", () => {
		const queue = new AudioCommandQueue()
		let reads = 0
		for (let index = 0; index < 10000; index++) {
			const event = command(index + 100)
			Object.defineProperty(event, "startAt", {
				get: () => {
					reads++
					return index + 100
				}
			})
			queue.push(event)
		}
		reads = 0
		for (let tick = 0; tick < 100; tick++) {
			expect(queue.drain(tick)).toEqual([])
		}
		expect(reads).toBe(100)
	})

	it("retains unscheduled commands without blocking valid timestamps", () => {
		const queue = new AudioCommandQueue()
		const invalid = command(NaN)
		const missing = command(undefined as unknown as number)
		const due = command(2, NOTE_OFF)
		const infinite = command(Infinity)
		queue.addAll([invalid, missing, infinite, due])
		expect(queue.drain(2)).toEqual([due])
		expect(queue.drain(Infinity)).toEqual([infinite])
		expect(queue.toArray()).toEqual([invalid, missing])
	})

	it("removes notes and rebuilds the heap while retaining controller order", () => {
		const queue = new AudioCommandQueue()
		const first = command(2, CONTROL_CHANGE)
		const second = command(2, CONTROL_CHANGE)
		const early = command(0, CONTROL_CHANGE)
		queue.addAll([command(0), first, command(1, NOTE_OFF), second, early])
		queue.removeNotes()
		expect(queue.toArray()).toEqual([first, second, early])
		expect(queue.drain(2)).toEqual([early, first, second])
		queue.addAll([command(3), command(4)])
		queue.clear()
		expect(queue.length).toBe(0)
		expect(queue.drain(100)).toEqual([])
	})

	it("round-trips the existing chain format and clears scheduled notes on stop", () => {
		const timer = { now: 0, BPM: 120, divisionsElapsed: 0, isRunning: false, stop() {} }
		const chain = new IOChain(timer as any)
		const restored = new IOChain(timer as any)
		try {
			chain.setTransformers([])
			const future = command(20)
			const on = command(1)
			const off = command(1, NOTE_OFF)
			const control = command(2, CONTROL_CHANGE)
			chain.addCommands([future, on, off, control])
			restored.importString(chain.exportString())
			expect(restored.executeQueueAndClearComplete(1)).toEqual([on, off])
			restored.clearNoteCommands()
			expect(restored.executeQueueAndClearComplete(100)).toEqual([control])
			expect(chain.executeQueueAndClearComplete(100)).toEqual([on, off, control, future])
		} finally {
			chain.destroy()
			restored.destroy()
		}
	})
})