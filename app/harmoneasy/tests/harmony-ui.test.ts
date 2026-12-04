// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import IOChainManager from "../../../packages/audiobus/io/IO-chain-manager"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import { mountSessionKey } from "../source/services/session-key"
import { bindSessionTool } from "../source/services/session-tools"
import { createInputById } from "../../../packages/audiobus/io/input-factory"
import { createOutputById } from "../../../packages/audiobus/io/output-factory"
import { TransformerChordTrack } from "../../../packages/audiobus/io/transformers/transformer-chord-track"
import { TransformerHarmoniser } from "../../../packages/audiobus/io/transformers/transformer-harmoniser"
import { deviceDefinition } from "../../../packages/audiobus/io/device-definition"
import { supportsSessionKey } from "../../../packages/audiobus/io/transformers/apply-key"
import { mapPitchSet } from "../../../packages/audiobus/tuning/pitch-class-set"
import {
	EVENT_CHECKED_CHANGE,
	EVENT_VALUE_CHANGE
} from "../../../packages/audiobus/events/event-constants"
import { mountDawBridge } from "../source/services/harmony-daw"
import { INPUT_EVENT, NOTE_ON } from "../../../packages/audiobus/commands/commands"
import { encodeOSC, decodeOSC } from "../../../packages/audiobus/io/osc"
import { defaultMusicTools } from "../../../packages/audiobus/io/music-tools"

const cleanup: Array<() => void> = []
afterEach(() => {
	cleanup
		.splice(0)
		.reverse()
		.forEach((fn) => fn())
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})
function setup() {
	const timer = { now: 0, BPM: 120, isRunning: false } as any
	const manager = new IOChainManager({ timer, outputMixer: {} as GainNode })
	const chain = new IOChain(timer)
	chain.setTransformers([])
	manager.addChain(chain, "keys")
	cleanup.push(() => manager.destroy())
	return manager
}
function button(host: ParentNode, name: string) {
	return [...host.querySelectorAll("button")].find((b) => b.textContent === name)!
}
function input(host: ParentNode, label: string) {
	return [...host.querySelectorAll("label")]
		.find((l) => l.textContent?.startsWith(label))!
		.querySelector("input")!
}

function choose(host: ParentNode, label: string, value: string) {
	const select = [...host.querySelectorAll("ag-select")]
		.find((node) => node.querySelector("label")?.textContent === label)!
		.querySelector("ui-select")!
	select.dispatchEvent(new CustomEvent(EVENT_VALUE_CHANGE, { detail: { value } }))
}
const context = { resume: vi.fn() } as any
const tools = (manager: IOChainManager) => ({
	manager,
	context,
	getBpm: () => 120,
	setTempo: () => {}
})
async function device(manager: IOChainManager, direction: "input" | "output", id: string) {
	const created = direction === "input" ? await createInputById(id) : await createOutputById(id)
	manager.addDevice(manager.activeChain!, created, direction)
	const release = bindSessionTool(created, tools(manager))!
	cleanup.push(release)
	const panel = await (created as any).createGui()
	document.body.append(panel)
	return panel as HTMLElement
}

describe("session key", () => {
	function open(manager: IOChainManager) {
		const mounted = mountSessionKey(manager)
		cleanup.push(() => mounted.destroy())
		const button = document.querySelector<HTMLButtonElement>(".btn-session-key")!
		button.click()
		return { button, dialog: document.querySelector<HTMLElement>(".session-key")! }
	}
	it("shows the key and moves the chord with its root", () => {
		const manager = setup()
		const { button: header, dialog } = open(manager)
		expect(header.textContent).toBe("C Major · C")
		choose(dialog, "Chord root", "2")
		expect(manager.harmony).toMatchObject({ root: 0, chordRoot: 2, chord: 580 })
		choose(dialog, "Chord", "137")
		expect(header.textContent).toBe("C Major · Dm")
		choose(dialog, "Tonic", "2")
		expect(header.textContent).toBe("D Major · Em")
	})
	it("adds one global follower however often it is asked", async () => {
		const manager = setup()
		const second = new IOChain({ now: 0, BPM: 120 } as any)
		second.setTransformers([])
		manager.addChain(second, "bass")
		const { dialog } = open(manager)
		const follow = button(dialog, "Add Follow Key to every chain")
		follow.click()
		await vi.waitFor(() => expect(follow.disabled).toBe(true))
		follow.click()
		for (const chain of manager.chains) {
			expect(chain.transformers).toHaveLength(1)
			expect(chain.transformers[0]).toBeInstanceOf(TransformerChordTrack)
			expect((chain.transformers[0] as TransformerChordTrack).options.source).toBe("live")
		}
	})
})

describe("session key source", () => {
	it("puts session transformers in the session key and leaves others alone", () => {
		const manager = setup()
		const following = new TransformerHarmoniser()
		const own = new TransformerHarmoniser()
		manager.activeChain!.setTransformers([following, own])
		expect(supportsSessionKey(following)).toBe(true)
		manager.setTransformerKeySource(manager.activeChain!, following, true)
		manager.setHarmony({ root: 2, scale: mapPitchSet(1453, 1, 2), chord: 580 })
		expect(following.options.root).toBe(2)
		expect(following.options.mode).toEqual([0, 2, 3, 5, 7, 8, 10])
		expect(own.options.root).toBe(0)
		manager.setTransformerKeySource(manager.activeChain!, following, false)
		manager.setHarmony({ root: 5, scale: mapPitchSet(2741, 1, 5), chord: 545 })
		expect(following.options.root).toBe(2)
	})
})

describe("session progression", () => {
	it("turns sections that were playing into the progression and drives the session key", () => {
		const manager = setup()
		const state = defaultMusicTools()
		state.sections = [
			{ root: 2, scale: 2774, chord: 580, id: "a", name: "Verse", beats: 128, x: 0, y: 0 }
		]
		state.playSections = true
		manager.setMusicTools(state)
		expect(manager.musicTools.sections).toEqual([])
		expect(manager.musicTools.progression).toEqual([
			{ name: "Verse", root: 2, mask: 580, scale: 2774, key: 2, beats: 128 }
		])
		manager.updateMusicalBeat(0)
		expect(manager.harmony).toMatchObject({ root: 2, scale: 2774, chord: 580 })
	})
	it("keeps unplayed sections until the player imports them, and detects keys", async () => {
		const manager = setup()
		const state = defaultMusicTools()
		state.sections = [
			{ root: 2, scale: 2774, chord: 580, id: "a", name: "Verse", beats: 8, x: 0, y: 0 }
		]
		manager.setMusicTools(state)
		const panel = await device(manager, "input", "session-progression")
		const before = manager.musicTools.progression.length
		button(panel, "Add saved sketchpad sections to the progression").click()
		await vi.waitFor(() => expect(manager.musicTools.progression).toHaveLength(before + 1))
		expect(manager.musicTools.sections).toEqual([])
		const listen = [...panel.querySelectorAll("label")]
			.find((label) => label.textContent?.startsWith("Collect notes"))!
			.querySelector("ui-switch")!
		listen.dispatchEvent(new CustomEvent(EVENT_CHECKED_CHANGE, { detail: { value: true } }))
		for (const number of [60, 62, 64, 65, 67, 69, 71]) {
			manager.dispatchEvent(
				new CustomEvent(INPUT_EVENT, {
					detail: { chainId: "keys", command: { type: NOTE_ON, number, velocity: 90 } }
				})
			)
		}
		const candidate = () =>
			[...panel.querySelectorAll("button")].find((b) =>
				b.textContent?.startsWith("C Major ·")
			)
		await vi.waitFor(() => expect(candidate()).toBeTruthy())
		manager.setHarmony({ root: 2, scale: 2774, chord: 580 })
		candidate()!.click()
		await vi.waitFor(() => expect(manager.harmony.scale).toBe(2741))
	})
})

describe("migrated chords and unadded devices", () => {
	it("keeps a custom progression that playing sections displace", () => {
		const manager = setup()
		const state = defaultMusicTools()
		const custom = [{ name: "D", root: 2, mask: 580, beats: 2 }]
		state.progression = custom
		state.sections = [
			{ root: 0, scale: 2741, chord: 145, id: "a", name: "Verse", beats: 8, x: 0, y: 0 }
		]
		state.playSections = true
		manager.setMusicTools(state)
		manager.setMusicTools(manager.musicTools)
		expect(manager.musicTools.progression[0].name).toBe("Verse")
		expect(manager.musicTools.earlierProgression).toEqual(custom)
	})
	it("explains the empty panel of a device that is only being tried", async () => {
		const tried = await createInputById("daw-harmony")
		const panel = await (tried as any).createGui()
		expect(panel.textContent).toBe("Add this device to a chain to use its tools.")
		expect(tried.requiresConnectionControl).toBe(false)
	})
})

describe("saved panel settings", () => {
	it("restores a device's panel from its saved options", async () => {
		const manager = setup()
		const panel = await device(manager, "output", "fretboard-guide")
		const instrument = (host: HTMLElement) =>
			[...host.querySelectorAll("label")]
				.find((label) => label.textContent?.startsWith("Instrument"))!
				.querySelector("select")!
		choose(panel, "Instrument", "Bass")
		expect(instrument(panel).value).toBe("Bass")
		const output = manager.activeChain!.outputs.at(-1)!
		const saved = deviceDefinition(output).options!
		expect(saved.settings).toEqual({ instrument: "Bass" })
		const restored = await createOutputById("fretboard-guide", saved)
		manager.addDevice(manager.activeChain!, restored, "output")
		cleanup.push(bindSessionTool(restored, tools(manager))!)
		expect(instrument(await (restored as any).createGui()).value).toBe("Bass")
	})
	it("exports nothing it cannot import, including old sketchpad files", async () => {
		const manager = setup()
		const panel = await device(manager, "input", "session-progression")
		const file = panel.querySelector<HTMLInputElement>('input[type="file"]')!
		const before = manager.musicTools.progression.length
		const sketchpad = {
			version: 1,
			sections: [
				{ root: 2, scale: 2774, chord: 580, id: "a", name: "V", beats: 8, x: 0, y: 0 }
			]
		}
		Object.defineProperty(file, "files", {
			configurable: true,
			value: [new File([JSON.stringify(sketchpad)], "sketch.json")]
		})
		file.dispatchEvent(new Event("change"))
		await vi.waitFor(() => expect(manager.musicTools.progression).toHaveLength(before + 1))
	})
})

describe("fretboard output", () => {
	it("updates piano and guitar guidance with harmony and preserves hand and direction choices", async () => {
		const manager = setup()
		const panel = await device(manager, "output", "fretboard-guide")
		expect(panel.querySelector(".harmony-fretboard pre")?.textContent).toContain("|--")
		const select = (name: string) =>
			[...panel.querySelectorAll("label")]
				.find((label) => label.textContent?.startsWith(name))!
				.querySelector("select")!
		const hand = select("Piano hand")
		hand.value = "left"
		hand.dispatchEvent(new Event("change"))
		const direction = select("Scale direction")
		direction.value = "down"
		direction.dispatchEvent(new Event("change"))
		expect(panel.textContent).toContain("Left hand · Descending")
		expect(panel.textContent).toContain("C open")
		const variant = select("Guitar shape")
		variant.selectedIndex = 1
		variant.dispatchEvent(new Event("change"))
		expect(panel.textContent).toContain("Barre: lay finger 1")
		manager.setHarmony({ root: 0, scale: 1709, chord: 2193 })
		expect(panel.textContent).toContain("No fingering guidance for this scale")
		expect(panel.textContent).toContain("No supported fingering for this chord")
		expect(button(panel, "Audition guitar shape").disabled).toBe(true)
		manager.setHarmony({ root: 0, scale: 2741, chord: 145 })
		expect(hand.value).toBe("left")
		expect(direction.value).toBe("down")
		expect(button(panel, "Audition guitar shape").disabled).toBe(false)
	})
})

class Socket extends EventTarget {
	static OPEN = 1
	static current: Socket
	readyState = 1
	binaryType = ""
	send = vi.fn()
	close = vi.fn()
	constructor(_url: string) {
		super()
		Socket.current = this
	}
}
describe("DAW harmonic bridge", () => {
	it("exchanges OSC state, recalls sections and prevents an incoming state echo", () => {
		vi.stubGlobal("WebSocket", Socket)
		const manager = setup(),
			host = document.createElement("div"),
			tempo = vi.fn()
		const bridge = mountDawBridge(host, manager, () => 120, tempo)
		cleanup.push(() => bridge.destroy())
		button(host, "Connect DAW bridge").click()
		const socket = Socket.current
		socket.dispatchEvent(new Event("open"))
		button(host, "Send this session to DAW").click()
		expect(socket.send).toHaveBeenCalledTimes(2)
		const packets = socket.send.mock.calls.map(([packet]) => decodeOSC(packet)[0])
		expect(packets.map((p) => p.address)).toEqual(["/harmoneasy/project", "/harmoneasy/state"])
		input(host, "Follow DAW tempo").checked = true
		const deliver = (address: string, args: Array<string | number>) => {
			const packet = encodeOSC({ address, args })
			socket.dispatchEvent(new MessageEvent("message", { data: packet.buffer }))
		}
		deliver("/harmoneasy/state", [2, 2774, 580, 130])
		expect(manager.harmony).toEqual({ root: 2, scale: 2774, chord: 580 })
		expect(tempo).toHaveBeenCalledWith(130)
		expect(socket.send).toHaveBeenCalledTimes(2)
		const tools = defaultMusicTools()
		tools.sections = [{ ...tools.harmony, id: "a", name: "Verse", beats: 8, x: 0.5, y: 0.5 }]
		deliver("/harmoneasy/project", [JSON.stringify(tools)])
		expect(manager.musicTools.sections[0].name).toBe("Verse")
		expect(socket.send).toHaveBeenCalledTimes(2)
		deliver("/harmoneasy/state", [99, 1, 1, 120])
		expect(manager.harmony.root).toBe(0)
		expect(host.textContent).toContain("Harmony needs a tonic")
	})
})