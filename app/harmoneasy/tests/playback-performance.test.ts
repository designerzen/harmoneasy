import { afterEach, expect, it, vi } from "vitest"
import AudioEventRecorder from "../../../packages/audiobus/events/audio-event-recorder"
import AudioEvent from "../../../packages/audiobus/models/audio-event"
import OutputManager, { MAX_OUTPUT_PENDING } from "../../../packages/audiobus/io/output-manager"
import { createAudioCommand } from "../../../packages/audiobus/commands/audio-command-factory"
import { NOTE_ON, NOTE_OFF, CONTROL_CHANGE } from "../../../packages/audiobus/commands/commands"
import {
	applyTransformer,
	advanceTransformers
} from "../../../packages/audiobus/io/transformer-pipeline"
import { TransformerTransposer } from "../../../packages/audiobus/io/transformers/transformer-transposer"
import { TransformerNoteDelay } from "../../../packages/audiobus/io/transformers/transformer-note-delay"
import { TransformerNoteShortener } from "../../../packages/audiobus/io/transformers/transformer-note-shortener"
import { TransformerNoteReverb } from "../../../packages/audiobus/io/transformers/transformer-note-reverb"
import { TransformerRandomiser } from "../../../packages/audiobus/io/transformers/transformer-randomiser"
import { TransformerFilter } from "../../../packages/audiobus/io/transformers/transformer-filter"

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

it.each([
	TransformerNoteDelay,
	TransformerNoteShortener,
	TransformerNoteReverb,
	TransformerRandomiser,
	TransformerFilter
])("keeps commands immutable in %s without pipeline cloning", (Constructor) => {
	const transformer = new Constructor()
	const commands = [event(60, 1), Object.assign(event(60, 2), { type: NOTE_OFF })]
	for (const command of commands) {
		Object.freeze(command)
	}
	Object.freeze(commands)
	expect(() => applyTransformer(transformer, commands, { BPM: 120 } as any)).not.toThrow()
	expect(commands.map((command) => [command.number, command.startAt])).toEqual([
		[60, 1],
		[60, 2]
	])
})

const event = (number: number, at = number) =>
	Object.assign(new AudioEvent(createAudioCommand(NOTE_ON, number, at, "test"), at), {
		chainId: "chain-a",
		chainName: "Piano"
	})

function storage() {
	let saved: any[] = []
	return {
		addEventBatch: vi.fn(async (events: any[]) => {
			saved.push(...events.map((value) => ({ ...value })))
			return true
		}),
		saveMetadata: vi.fn(async () => true),
		flush: vi.fn(async () => {}),
		readAll: vi.fn(async () => saved.slice()),
		clear: vi.fn(async () => {
			saved = []
			return true
		})
	}
}

it("batches bursts, archives only durable events and recovers the full take for export", async () => {
	vi.useFakeTimers()
	const disk = storage()
	const recorder = new AudioEventRecorder("take", { memoryLimit: 2 })
	recorder.setStorage(disk as any)
	const input = Array.from({ length: 128 }, (_, i) => event(i % 128, i / 100))
	recorder.addEvents(input)
	expect(disk.addEventBatch).not.toHaveBeenCalled()
	await recorder.flush()
	expect(disk.addEventBatch).toHaveBeenCalledOnce()
	expect(disk.saveMetadata).toHaveBeenCalledOnce()
	expect(disk.saveMetadata).toHaveBeenCalledWith(expect.objectContaining({ duration: 1.77 }))
	expect(recorder.quantity).toBe(128)
	expect(recorder.events).toEqual(input.slice(-2))
	const snapshot = await recorder.snapshot()
	expect(snapshot.events).toEqual(input)
	expect(snapshot.events[0].chainId).toBe("chain-a")
	expect(snapshot.quantity).toBe(128)
	expect(recorder.events).toHaveLength(2)
	recorder.clear()
	await recorder.flush()
	expect(disk.clear).toHaveBeenCalledOnce()
	expect(recorder.quantity).toBe(0)
	expect((await recorder.snapshot()).events).toEqual([])
})

it("does not evict unsaved notes or let a completed old write affect a cleared take", async () => {
	const disk = storage()
	let release!: () => void
	disk.flush.mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				release = resolve
			})
	)
	const recorder = new AudioEventRecorder("take", { memoryLimit: 1 })
	recorder.setStorage(disk as any)
	recorder.addEvents([event(60), event(62)])
	const saving = recorder.flush()
	await vi.waitFor(() => expect(release).toBeDefined())
	expect(recorder.events).toHaveLength(2)
	recorder.clear()
	recorder.addEvent(event(64))
	release()
	await saving
	expect(recorder.events.map((note) => note.number)).toEqual([64])
	await recorder.flush()
	expect((await recorder.snapshot()).events.map((note) => note.number)).toEqual([64])
})

it("retains the take when storage fails and reports an incomplete archived snapshot", async () => {
	const disk = storage()
	disk.addEventBatch.mockResolvedValueOnce(false)
	const recorder = new AudioEventRecorder("take", { memoryLimit: 1 })
	recorder.setStorage(disk as any)
	recorder.addEvents([event(60), event(62)])
	await expect(recorder.flush()).rejects.toThrow("Could not save recording events")
	expect(recorder.events).toHaveLength(2)
	recorder.addEvent(event(64))
	await recorder.flush()
	disk.readAll.mockResolvedValueOnce([])
	await expect(recorder.snapshot()).rejects.toThrow("complete recording")
})

it("keeps retries in event order even when another flush was already queued", async () => {
	const disk = storage()
	let fail!: (saved: boolean) => void
	disk.addEventBatch.mockImplementationOnce(
		() =>
			new Promise<boolean>((resolve) => {
				fail = resolve
			})
	)
	const recorder = new AudioEventRecorder("take", { memoryLimit: 1 })
	recorder.setStorage(disk as any)
	recorder.addEvent(event(60))
	const first = recorder.flush()
	await vi.waitFor(() => expect(fail).toBeDefined())
	recorder.addEvent(event(62))
	const second = recorder.flush()
	fail(false)
	await expect(first).rejects.toThrow()
	await second
	expect((await recorder.snapshot()).events.map((note) => note.number)).toEqual([60, 62])
})

it("keeps a new take in memory when clearing old storage fails", async () => {
	const disk = storage()
	const recorder = new AudioEventRecorder("take", { memoryLimit: 1 })
	recorder.setStorage(disk as any)
	recorder.addEvents([event(60), event(62)])
	await recorder.flush()
	disk.clear.mockResolvedValueOnce(false)
	await expect(recorder.clear()).rejects.toThrow("Could not clear recording storage")
	recorder.addEvents([event(64), event(65)])
	await recorder.flush()
	expect(recorder.events.map((note) => note.number)).toEqual([64, 65])
	expect((await recorder.snapshot()).events.map((note) => note.number)).toEqual([64, 65])
})

it("restores only recent history while keeping complete recordings available", async () => {
	const disk = storage()
	const commands = [event(60), event(62), event(64)]
	disk.readAll.mockResolvedValue(commands)
	const recent = vi.fn(async () => ({ commands: commands.slice(-1), count: 3 }))
	const recorder = new AudioEventRecorder("take", { memoryLimit: 1 })
	recorder.setStorage({ ...disk, readRecent: recent, readMetadata: async () => null } as any)
	await recorder.loadDataFromStorage(() => {}, false)
	expect(recent).toHaveBeenCalledWith(1)
	expect(disk.readAll).not.toHaveBeenCalled()
	expect(recorder.quantity).toBe(3)
	expect(recorder.events.map((note) => note.number)).toEqual([64])
	expect((await recorder.snapshot()).events).toEqual(commands)
})

it("preserves mixed sync/async output order and bounds a stalled device's backlog", async () => {
	const error = vi.spyOn(console, "error").mockImplementation(() => {})
	let release!: () => void
	const sendCommand = vi.fn().mockImplementationOnce(
		() =>
			new Promise<void>((resolve) => {
				release = resolve
			})
	)
	const output = { name: "slow", sendCommand, noteOn() {}, noteOff() {}, allNotesOff: vi.fn() }
	const manager = new OutputManager()
	manager.add(output as any)
	const command = createAudioCommand(CONTROL_CHANGE, 1, 0)
	const sending = manager.triggerAudioCommandsOnOutputs(
		Array.from({ length: MAX_OUTPUT_PENDING + 8 }, () => ({ ...command }))
	)
	expect(sendCommand).toHaveBeenCalledOnce()
	expect(error).toHaveBeenCalledOnce()
	release()
	await sending
	await OutputManager.settled(output as any)
	expect(output.allNotesOff).toHaveBeenCalledOnce()
	const received: string[] = []
	sendCommand.mockImplementation((next) => received.push(next.type))
	await manager.triggerAudioCommandsOnOutputs([
		createAudioCommand(NOTE_ON, 60, 0),
		createAudioCommand(NOTE_OFF, 60, 1)
	])
	expect(received).toEqual([NOTE_ON, NOTE_OFF])
})

it("skips copies for immutable stages while isolating legacy mutations and ticking generators", () => {
	const input = [event(60)]
	Object.freeze(input[0])
	Object.freeze(input)
	const transposer = new TransformerTransposer({ enabled: true, distance: 12 })
	expect(applyTransformer(transposer, input, {} as any)[0].number).toBe(72)
	expect(input[0].number).toBe(60)
	const legacy = {
		transform(commands: any[]) {
			commands[0].number = 75
			return commands
		}
	}
	expect(applyTransformer(legacy as any, input, {} as any)[0].number).toBe(75)
	expect(input[0].number).toBe(60)
	const generator = { transform: vi.fn(), tick: () => [event(60)] }
	const timed = advanceTransformers([generator, transposer] as any, 0, {} as any)
	expect(generator.transform).not.toHaveBeenCalled()
	expect(timed[0].number).toBe(72)
})