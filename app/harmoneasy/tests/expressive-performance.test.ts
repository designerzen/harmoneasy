// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"
import type { Timer } from "netronome"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { createAudioCommand } from "../../../packages/audiobus/commands/audio-command-factory"
import { NOTE_ON, NOTE_OFF, CONTROL_CHANGE } from "../../../packages/audiobus/commands/commands"
import { midiSong } from "../../../packages/audiobus/io/midi-song"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import { TransformerMIDIFilePlayer } from "../../../packages/audiobus/io/transformers/transformer-midi-file-player"
import { TransformerTransposer } from "../../../packages/audiobus/io/transformers/transformer-transposer"
import { tranformerFactory } from "../../../packages/audiobus/io/transformer-factory"
import {
	ID_EXPRESSIVE_PERFORMANCE,
	TransformerExpressivePerformance
} from "../../../packages/audiobus/io/transformers/transformer-expressive-performance"

const { Midi } = createRequire(resolve("../../packages/audiobus/package.json"))("@tonejs/midi")
const clock = (now: number) => ({ now, BPM: 120, startTime: 0 }) as Timer
const event = (type: string, at: number, number = 60, channel = 1, velocity = 80) => ({
	...createAudioCommand(type, number, at),
	channel,
	velocity
})
const wheel = (at: number, value: number) => ({ ...event(CONTROL_CHANGE, at, 1), value })
const midiFile = () => {
	const midi = new Midi()
	for (const channel of [0, 1, 9]) {
		const track = midi.addTrack()
		track.channel = channel
		for (const [index, pitch] of [61, 70, 64, 60].entries()) {
			track.addNote({ time: index * 0.5, duration: 0.5, midi: pitch, velocity: 80 / 127 })
		}
		if (channel === 1) {
			track.addCC({ number: 11, time: 0.5, value: 0.5 })
		}
	}
	return midi
}
const score = () => midiSong(midiFile()).events.map((e) => e.command)

describe("Expressive Performance", () => {
	it("plays a complete file through the chain clock and downstream transformers", async () => {
		const timer = clock(12)
		const chain = new IOChain(timer)
		const player = new TransformerMIDIFilePlayer()
		chain.setTransformers([
			player,
			new TransformerExpressivePerformance(),
			new TransformerTransposer({ enabled: true, distance: 12 })
		])
		try {
			vi.stubGlobal("fetch", async () => new Response(midiFile().toArray()))
			await player.loadMIDIFile("synthetic.mid")
			await chain.addCommandToQueue(event(NOTE_ON, 12))
			const drain = (now: number) => {
				Object.assign(timer, { now })
				return chain.updateTimeForCommandQueue(now, 0, {})
			}
			const first = drain(12)
			const next = drain(12.55)
			const rest = drain(15)
			const attacks = [...first, ...next, ...rest].filter(
				(e) => e.type === NOTE_ON && e.channel === 1
			)
			expect(attacks.map((e) => e.number)).toEqual([73, 82, 76, 72])
			expect(attacks[1].velocity).toBeGreaterThan(attacks[0].velocity)
			expect(next.some((e) => e.type === NOTE_OFF && e.number === 73)).toBe(true)
			expect(rest.filter((e) => e.type === NOTE_OFF)).toHaveLength(9)
		} finally {
			vi.unstubAllGlobals()
			chain.destroy()
		}
	})

	it("plans a repeatable swell, shared timing and shorter cadence without editing the file", () => {
		const input = score()
		const before = JSON.stringify(input)
		const play = () => {
			const effect = new TransformerExpressivePerformance()
			return [...effect.transform(input, clock(0)), ...effect.tick(3, clock(3))]
		}
		const output = play()
		expect(JSON.stringify(input)).toBe(before)
		expect(play()).toEqual(output)
		const part = output.filter((e) => e.channel === 1)
		const attacks = part.filter((e) => e.type === NOTE_ON)
		expect(attacks).toHaveLength(4)
		expect(attacks[1].velocity).toBeGreaterThan(attacks[0].velocity)
		expect(attacks[1].velocity).toBeGreaterThan(attacks[2].velocity)
		expect(attacks[3].velocity).toBeLessThan(80)
		expect(attacks[1].startAt).toBeGreaterThan(0.5)
		expect(attacks.map((e) => e.endAt)).toEqual(
			part.filter((e) => e.type === NOTE_OFF).map((e) => e.startAt)
		)
		for (const channel of [2, 10]) {
			const other = output.filter((e) => e.channel === channel && e.type === NOTE_ON)
			expect(other.map((e) => e.startAt)).toEqual(attacks.map((e) => e.startAt))
			expect(other.map((e) => e.velocity)).toEqual([80, 80, 80, 80])
			expect(other[3].endAt).toBeGreaterThan(attacks[3].endAt)
		}
		expect(output.find((e) => e.number === 11)?.startAt).toBe(attacks[1].startAt)
	})

	it("respects performed velocities unless overridden and honours written wheel automation", () => {
		const input = [
			wheel(1, 85),
			...[40, 60, 80].flatMap((velocity, i) => [
				event(NOTE_ON, i, 60, 1, velocity),
				event(NOTE_OFF, i + 0.9)
			])
		]
		for (const mode of ["auto", "always"]) {
			const effect = new TransformerExpressivePerformance({ mode, vibrato: 70, timing: 0 })
			const output = effect.transform(input, clock(3))
			expect(output.filter((e) => e.type === CONTROL_CHANGE)).toEqual([input[0]])
			const attacks = output.filter((e) => e.type === NOTE_ON)
			expect(attacks[0].velocity === 40).toBe(mode === "auto")
			expect(attacks[0].endAt === 0.9).toBe(mode === "auto")
		}
	})

	it("keeps taps audible, with a common delay across a live chord and no late modulation", () => {
		const effect = new TransformerExpressivePerformance({ timing: 100, vibrato: 80 })
		const notes = [event(NOTE_ON, 2), event(NOTE_ON, 2, 68)]
		expect(effect.transform(notes, clock(2))).toEqual([])
		expect(
			effect.transform([event(NOTE_OFF, 2.01), event(NOTE_ON, 2.01, 68, 1, 0)], clock(2.01))
		).toEqual([])
		const result = effect.tick(3)
		expect(result.map((e) => e.number)).toEqual([60, 68, 60, 68])
		expect(result[0].startAt).toBe(result[1].startAt)
		expect(result[2].startAt).toBeGreaterThan(result[0].startAt)
		expect(result[3].velocity).toBe(0)
		expect(effect.stop(4)).toEqual([])
	})

	it("introduces CC1 on held notes, releasing it once per route and yielding to the player", () => {
		const effect = new TransformerExpressivePerformance({ timing: 0, vibrato: 50 })
		effect.transform([event(NOTE_ON, 0), event(NOTE_ON, 0), event(NOTE_ON, 0, 64, 2)], clock(0))
		expect(effect.tick(0.2)).toEqual([])
		const mods = effect.tick(0.4)
		expect(mods.map((e) => e.channel)).toEqual([1, 2])
		expect(mods.every((e) => e.type === CONTROL_CHANGE && e.number === 1 && e.value > 0)).toBe(
			true
		)
		expect(effect.transform([event(NOTE_OFF, 0.45)], clock(0.45))).toHaveLength(1)
		const manual = wheel(0.5, 100)
		expect(effect.transform([manual], clock(0.5))).toEqual([manual])
		const cleanup = effect.stop(1)
		expect(cleanup.filter((e) => e.type === CONTROL_CHANGE)).toEqual([
			expect.objectContaining({ value: 0, number: 1, channel: 2, startAt: 1 })
		])
		expect(effect.tick(2)).toEqual([])
	})

	it("flushes held notes and automation on bypass, and cancels a planned song on stop", () => {
		const effect = new TransformerExpressivePerformance({ vibrato: 50 })
		effect.transform(score(), clock(0))
		effect.tick(0.4)
		effect.setConfig("enabled", false)
		const cleanup = effect.tick(0.41)
		expect(cleanup.filter((e) => e.type === NOTE_OFF)).toHaveLength(3)
		expect(cleanup.filter((e) => e.type === CONTROL_CHANGE && !e.value)).toHaveLength(2)
		effect.stop(0.45)
		expect(effect.tick(4)).toEqual([])
	})

	it("restores validated panel settings from the factory", () => {
		const effect = tranformerFactory(ID_EXPRESSIVE_PERFORMANCE, {
			phraseBeats: 0,
			timing: 200,
			vibrato: 25
		})
		expect(effect).toBeInstanceOf(TransformerExpressivePerformance)
		const saved = JSON.parse(effect.exportConfig())
		expect(tranformerFactory(saved.type, saved).options).toMatchObject({
			phraseBeats: 1,
			timing: 100,
			vibrato: 25
		})
	})
})