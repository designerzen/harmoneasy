// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PresetSetup } from "audiobus/io/preset-library"
import { NOTE_ON } from "audiobus/commands/commands"

const engine = vi.hoisted(() => ({
	time: 0,
	/** What the instrument is putting out */
	level: 0.1,
	tick: (_values: object) => {},
	sent: [] as { type: string; number: number }[],
	gains: [] as { linearRampToValueAtTime: ReturnType<typeof vi.fn> }[],
	closed: 0
}))
vi.mock("../source/audio", () => ({
	default: class {
		loaded = Promise.resolve()
		hasAudioWorklets = true
		mixer = {}
		output = { connect() {}, disconnect() {} }
		audioContext = {
			currentTime: 1,
			createAnalyser: () => ({
				connect() {},
				getFloatTimeDomainData: (data: Float32Array) => data.fill(engine.level)
			}),
			createGain: () => {
				const gain = {
					value: 1,
					setTargetAtTime() {},
					cancelScheduledValues() {},
					setValueAtTime() {},
					linearRampToValueAtTime: vi.fn()
				}
				engine.gains.push(gain)
				return { gain, connect() {} }
			},
			createDynamicsCompressor: () =>
				Object.assign(
					Object.fromEntries(
						["threshold", "knee", "ratio", "attack", "release"].map((name) => [
							name,
							{ value: 0 }
						])
					),
					{ connect() {} }
				),
			close: async () => {
				engine.closed++
			}
		}
	}
}))
vi.mock("netronome", () => ({
	AudioTimer: class {
		loaded = Promise.resolve()
		BPM = 120
		swing = 0
		divisions = 24
		get now() {
			return engine.time
		}
		setCallback(tick: typeof engine.tick) {
			engine.tick = tick
		}
		async destroy() {}
	}
}))
vi.mock("audiobus/io/IO-chain-manager", () => ({
	default: class extends EventTarget {
		restoreWarnings = []
		chains = [
			Object.assign(new EventTarget(), {
				clearNoteCommands() {},
				addCommandToQueue: async (command: { type: string; number: number }) => {
					engine.sent.push(command)
				}
			})
		]
		getChain() {
			return this.chains[0]
		}
		async restoreWorkspace() {}
		async whenDevicesStarted() {}
		async transport() {}
		updateTime() {}
		updateClock() {}
		destroy() {}
	}
}))
vi.mock("../source/services/lyrics-voices", () => ({ linkLyricsToVoices: () => () => {} }))
const { createPresetAudition } = await import("../source/services/preset-audition")

const setup = (type = "piano"): PresetSetup => ({
	id: "test",
	name: "Test",
	description: "",
	activeChainId: "chain",
	devices: [{ id: "out", direction: "output", definition: { factory: "output", type } }],
	chains: [{ id: "chain", options: {}, steps: [], inputs: [], outputs: ["out"] }]
})
const chain = (isSuspended = false) => ({
	isSuspended,
	setSuspended: vi.fn(function (this: { isSuspended: boolean }, value: boolean) {
		this.isSuspended = value
	})
})
const at = (time: number) => {
	engine.time = time
	engine.tick({ divisionsElapsed: 1, barsElapsed: 0, bar: 0, bars: 4 })
}
const phases: string[] = []
const session = { chains: [chain(), chain(true)] }
let audition: ReturnType<typeof createPresetAudition>

beforeEach(() => {
	Object.assign(engine, { time: 0, level: 0.1, sent: [], gains: [], closed: 0 })
	phases.length = 0
	session.chains = [chain(), chain(true)]
	audition = createPresetAudition({
		getVolume: () => 0.5,
		session: session as never,
		onChange: ({ phase }) => phases.push(phase)
	})
})
afterEach(() => audition.destroy())

it("mutes only what was sounding, across several presets, and brings it back", async () => {
	const [playing, paused] = session.chains
	await audition.listen("one", () => setup())
	expect(playing.isSuspended).toBe(true)
	await audition.listen("two", () => setup())
	expect(playing.setSuspended).toHaveBeenCalledOnce()
	await audition.stop()
	expect(playing.isSuspended).toBe(false)
	expect(paused.setSuspended).not.toHaveBeenCalled()
	expect(engine.closed).toBe(2)
	expect(phases).toEqual(["loading", "playing", "loading", "playing", "idle"])
})

it("plays the phrase through once and then stops by itself", async () => {
	await audition.listen("one", () => setup())
	at(0.1)
	expect(engine.sent.some(({ type }) => type === NOTE_ON)).toBe(true)
	at(audition.state.duration + 2)
	expect(audition.state.phase).toBe("idle")
	expect(session.chains[0].isSuspended).toBe(false)
})

it("waits for an instrument that is still loading, then begins again", async () => {
	engine.level = 0
	await audition.listen("one", () => setup())
	at(0.1)
	at(1.6)
	expect(audition.state.phase).toBe("loading")
	const first = engine.sent.find(({ type }) => type === NOTE_ON)!.number
	engine.level = 0.1
	engine.sent = []
	at(2)
	expect(audition.state.phase).toBe("playing")
	expect(audition.elapsed).toBe(0)
	expect(engine.sent.find(({ type }) => type === NOTE_ON)!.number).toBe(first)
})

it("says so when nothing ever sounds", async () => {
	engine.level = 0
	await audition.listen("one", () => setup())
	for (let time = 0; time < 40 && audition.state.phase !== "error"; time += 0.5) {
		at(time)
	}
	expect(audition.state).toMatchObject({ phase: "error", id: "one" })
	expect(audition.state.message).toContain("made no sound")
	expect(session.chains[0].isSuspended).toBe(false)
})

it("explains a silent preset without muting the workspace", async () => {
	await audition.listen("one", () => setup("notation"))
	expect(audition.state.phase).toBe("error")
	expect(audition.state.message).toContain("nothing to hear")
	expect(session.chains[0].setSuspended).not.toHaveBeenCalled()
})

it("sounds a key pressed and let go while the preset was loading", async () => {
	const pressed = audition.press("one", () => setup(), 64)
	audition.let(64)
	await pressed
	expect(audition.state.phase).toBe("keys")
	expect(engine.sent).toEqual([expect.objectContaining({ type: NOTE_ON, number: 64 })])
})