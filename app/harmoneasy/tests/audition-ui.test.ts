// @vitest-environment happy-dom
import { runUI } from "./native-ui"
import { afterEach, expect, it, vi } from "vitest"
import { createDevicePicker } from "../source/components/graph/DevicePicker"
import { tranformerFactory } from "../../../packages/audiobus/io/transformer-factory"
import { createTransformerPicker } from "../source/components/graph/Transformers"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import IOChainManager, { globalTransformerId } from "../../../packages/audiobus/io/IO-chain-manager"
import { defineDevice } from "../../../packages/audiobus/io/device-definition"
import { EVENT_CHECKED_CHANGE } from "../../../packages/audiobus/events/event-constants"

const factories = vi.hoisted(() => ({
	instruments: vi.fn(),
	createOutput: vi.fn(),
	createInstrument: vi.fn()
}))
vi.mock("audiobus/instruments/instrument-factory-ui.ts", () => ({
	getInstrumentFactories: factories.instruments,
	createInstrumentById: factories.createInstrument
}))
vi.mock("audiobus/io/output-factory", () => ({ createOutputById: factories.createOutput }))
vi.mock("audiobus/midi/shared-webmidi", () => ({
	sharedWebMidi: Object.assign(new EventTarget(), { inputs: [], outputs: [] })
}))
vi.mock("audiobus/hardware/midi-devices/device-profiles", () => ({
	MIDI_DEVICE_PROFILES: {},
	matchMidiDeviceProfile: vi.fn(),
	loadMidiProfilesForPorts: vi.fn().mockResolvedValue(undefined),
	onMidiDeviceProfilesChanged: () => () => {}
}))

const composers = vi.hoisted(() => [] as any[])
/** A composer that plays E4 when started and releases it when stopped */
vi.mock("audiobus/io/inputs/input-composer", async () => {
	const { INPUT_EVENT } = await import("../../../packages/audiobus/events/event-constants")
	const { NOTE_ON, NOTE_OFF } = await import("../../../packages/audiobus/commands/commands")
	const emit = (target: EventTarget, type: string) =>
		target.dispatchEvent(
			Object.assign(new Event(INPUT_EVENT), {
				command: { type, number: 64, velocity: type === NOTE_ON ? 90 : 0, channel: 1 }
			})
		)
	return {
		default: class extends EventTarget {
			options: any
			destroyed = false
			constructor(options: any) {
				super()
				this.options = options
				composers.push(this)
			}
			startClock() {
				emit(this, NOTE_ON)
			}
			updateTime() {}
			stopClock() {
				emit(this, NOTE_OFF)
			}
			destroy() {
				this.destroyed = true
			}
		}
	}
})
vi.mock("audiobus-input-composer", () => ({ GENRES: ["pop", "techno", "dnb"] }))

const views: Array<{ destroy(): void }> = []
afterEach(() => {
	views.splice(0).forEach((view) => view.destroy())
	document.body.replaceChildren()
	vi.clearAllMocks()
})

function setup() {
	const timer = { now: 0, BPM: 120, isRunning: false } as any
	const manager = new IOChainManager({ timer, outputMixer: {} as GainNode })
	const chain = new IOChain(timer)
	chain.setTransformers([])
	const other = new IOChain(timer)
	other.setTransformers([])
	manager.addChain(chain, "lead")
	manager.addChain(other, "bass")
	return { manager, chain, other, context: { chain, chainId: "lead", manager } }
}
const synth = () =>
	defineDevice(
		{
			name: "Synth",
			isConnected: true,
			noteOn: vi.fn(),
			noteOff: vi.fn(),
			allNotesOff: vi.fn(),
			destroy: vi.fn()
		},
		{ factory: "output", type: "synth" }
	)
/** In the add dialogs a card shows its live device in place of its preview */
const card = (id: string) =>
	document.querySelector<HTMLButtonElement>(`.grid-item[data-choice="${id}"]`)!
/** Playing and adding sit in the trial's bar, beneath the list */
const panelButton = (text: string) =>
	[...document.querySelectorAll<HTMLButtonElement>(".audition-bar button")].find(
		(button) => button.textContent === text
	)!
/** The gadgets are not upgraded in the test DOM, so report a change as they would. */
const setGlobal = (scope: ParentNode, value: boolean) =>
	scope
		.querySelector("ui-switch")!
		.dispatchEvent(new CustomEvent(EVENT_CHECKED_CHANGE, { detail: { value } }))

async function outputPicker(context: ReturnType<typeof setup>["context"]) {
	const plugin = {
		id: "synth",
		name: "Synth",
		description: "A test synth",
		type: "engine",
		subtype: "instrument"
	}
	vi.spyOn(context.chain.outputManager, "getFactories").mockResolvedValue([plugin] as any)
	factories.instruments.mockReturnValue([])
	const onAdded = vi.fn()
	const picker = createDevicePicker(context, { direction: "output", dialog: true, onAdded })
	views.push(picker)
	document.body.append(picker.element)
	await vi.waitFor(() => expect(card("synth")).toBeTruthy())
	return { picker, onAdded }
}

it("shows a trial's live device in the chosen card, then adds it exactly as configured", async () => {
	const { manager, chain, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	const { onAdded } = await outputPicker(context)
	await runUI(async () => card("synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	expect(card("synth").closest("li")!.querySelector(".audition-panel")).not.toBeNull()
	expect(card("synth").getAttribute("aria-expanded")).toBe("true")
	expect(manager.auditionChain?.outputs).toContain(device)
	expect(chain.isActive).toBe(false)
	expect(chain.outputs).not.toContain(device)
	expect(document.querySelectorAll(".audition-key")).toHaveLength(8)
	// One clear primary action
	expect(document.querySelectorAll(".audition-bar button.primary")).toHaveLength(1)
	expect(document.querySelector(".device-try")).toBeNull()
	panelButton("Add Synth").click()
	await vi.waitFor(() => expect(manager.auditionChain).toBeNull())
	expect(chain.isActive).toBe(true)
	expect(chain.outputs).toContain(device)
	expect(manager.isGlobalDevice(device)).toBe(false)
	expect(onAdded).toHaveBeenCalledOnce()
	expect(device.destroy).not.toHaveBeenCalled()
})

it("adds a tried output to every chain when the header Global switch is on", async () => {
	const { manager, chain, other, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	const { picker } = await outputPicker(context)
	await runUI(async () => card("synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	expect(document.querySelector(".audition-panel ui-switch")).toBeNull()
	setGlobal(picker.element, true)
	panelButton("Add Synth").click()
	await vi.waitFor(() => expect(manager.auditionChain).toBeNull())
	expect(manager.isGlobalDevice(device)).toBe(true)
	expect(chain.outputs).toContain(device)
	expect(other.outputs).toContain(device)
})

it("discards a tried output on Cancel", async () => {
	const { manager, chain, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	await outputPicker(context)
	await runUI(async () => card("synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	panelButton("Cancel").click()
	expect(document.querySelector(".audition-panel")).toBeNull()
	expect(card("synth").getAttribute("aria-expanded")).toBe("false")
	expect(manager.auditionChain).toBeNull()
	expect(chain.isActive).toBe(true)
	expect(chain.outputs).not.toContain(device)
	await vi.waitFor(() => expect(device.destroy).toHaveBeenCalled())
})

it("closes the trial when its card is chosen again", async () => {
	const { manager, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	await outputPicker(context)
	await runUI(async () => card("synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	await runUI(async () => card("synth").click())
	expect(document.querySelector(".audition-panel")).toBeNull()
	expect(manager.auditionChain).toBeNull()
	await vi.waitFor(() => expect(device.destroy).toHaveBeenCalled())
})

it("tries a transformer with its settings and adds a copy configured the same way", () => {
	const { manager, chain, other, context } = setup()
	const onAdded = vi.fn()
	const picker = createTransformerPicker(context, { dialog: true, onAdded })
	views.push(picker)
	document.body.append(picker.element)
	card("Transposer").click()
	const audition = manager.auditionChain!
	const [candidate] = audition.transformerManager.getTransformers()
	expect(candidate.type).toBe("Transposer")
	expect(chain.isActive).toBe(false)
	expect(card("Transposer").closest("li")!.querySelector(".audition-panel")).not.toBeNull()
	candidate.setControlValue("distance", 12)
	setGlobal(picker.element, true)
	panelButton("Add Transposer").click()
	expect(manager.auditionChain).toBeNull()
	const [added] = chain.transformerManager.getTransformers()
	expect(added).not.toBe(candidate)
	expect(added.options.distance).toBe(12)
	expect(globalTransformerId(added)).toBeTruthy()
	expect(other.transformerManager.getTransformers()[0].options.distance).toBe(12)
	expect(onAdded).toHaveBeenCalledOnce()
})

it("keeps the trial open while searching, and ends it when its card is filtered out", () => {
	const { manager, context } = setup()
	const picker = createTransformerPicker(context, { dialog: true })
	views.push(picker)
	document.body.append(picker.element)
	card("Transposer").click()
	const search = picker.element.querySelector<HTMLInputElement>("input")!
	search.value = "Trans"
	search.dispatchEvent(new Event("input"))
	expect(card("Transposer").closest("li")!.querySelector(".audition-panel")).not.toBeNull()
	expect(manager.auditionChain).not.toBeNull()
	search.value = "Chordifier"
	search.dispatchEvent(new Event("input"))
	expect(document.querySelector(".audition-panel")).toBeNull()
	expect(manager.auditionChain).toBeNull()
})

it("ends the audition when the dialog closes", () => {
	const { manager, chain, context } = setup()
	const picker = createTransformerPicker(context, { dialog: true })
	document.body.append(picker.element)
	card("Transposer").click()
	expect(manager.auditionChain).not.toBeNull()
	picker.destroy()
	expect(manager.auditionChain).toBeNull()
	expect(chain.isActive).toBe(true)
	expect(chain.transformerManager.getTransformers()).toEqual([])
})

it("offers no Global switch when swapping, since the replacement keeps the original's setting", () => {
	const { manager, chain, other, context } = setup()
	const original = tranformerFactory("Transposer") as any
	manager.addTransformer(chain, original, { global: true })
	const picker = createTransformerPicker(context, { dialog: true, replacing: original })
	views.push(picker)
	document.body.append(picker.element)
	card("Chordifier").click()
	expect(document.querySelector("ui-switch")).toBeNull()
	panelButton("Swap in Chordifier").click()
	expect(chain.transformerManager.getTransformers()[0].type).toBe("Chordifier")
	expect(other.transformerManager.getTransformers()[0].type).toBe("Chordifier")
})

it("balances note-offs when test notes overlap", async () => {
	vi.useFakeTimers()
	try {
		const { chain, context } = setup()
		const device = synth()
		chain.addOutput(device as any)
		const picker = createTransformerPicker(context, { dialog: true })
		views.push(picker)
		document.body.append(picker.element)
		card("Transposer").click()
		const key = document.querySelector<HTMLButtonElement>(".audition-key")!
		key.dispatchEvent(new MouseEvent("click", { detail: 0 }))
		await vi.advanceTimersByTimeAsync(100)
		key.dispatchEvent(new MouseEvent("click", { detail: 0 }))
		await vi.advanceTimersByTimeAsync(5000)
		expect(device.noteOn.mock.calls.length).toBeGreaterThan(0)
		expect(device.noteOff.mock.calls.length).toBe(device.noteOn.mock.calls.length)
	} finally {
		vi.useRealTimers()
	}
})

it("keeps an output routed to the mixer after removing all outputs and committing an auditioned audio output", async () => {
	const context: any = { state: "running", sampleRate: 44100 }
	const audioNode = () => {
		const targets = new Set<any>()
		return {
			context,
			targets,
			gain: { value: 1, setTargetAtTime() {} },
			connect(target: any) {
				targets.add(target)
				return target
			},
			disconnect(target?: any) {
				if (!target) {
					targets.clear()
				} else if (!targets.delete(target)) {
					throw new Error("No connection")
				}
			}
		}
	}
	context.createGain = audioNode
	context.destination = audioNode()
	const mixer = audioNode()
	const timer = { now: 0, BPM: 120, isRunning: false } as any
	const manager = new IOChainManager({ timer, outputMixer: mixer as any, audioContext: context })
	const chain = new IOChain(timer)
	chain.setTransformers([])
	manager.addChain(chain, "lead")

	const existing = Object.assign(synth(), { output: audioNode() })
	existing.output.connect(mixer)
	manager.addDevice(chain, existing, "output")
	manager.removeDevice(chain, existing, "output")
	expect(chain.outputs).toEqual([])

	const candidate = Object.assign(synth(), { output: audioNode() })
	candidate.output.connect(mixer)
	factories.createOutput.mockResolvedValue(candidate)

	await outputPicker({ chain, chainId: "lead", manager })
	await runUI(async () => card("synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	expect((manager.getOutputChannel(candidate as any) as any)?.targets).toEqual(new Set([mixer]))

	panelButton("Add Synth").click()
	await vi.waitFor(() => expect(manager.auditionChain).toBeNull())
	expect(chain.outputs).toContain(candidate)
	const channel = manager.getOutputChannel(candidate as any) as any
	expect(channel).toBeTruthy()
	expect(candidate.output.targets).toEqual(new Set([channel]))
	expect(channel.targets).toEqual(new Set([mixer]))
})

it("lets procedural music from the composer play a trial, in a chosen style", async () => {
	composers.length = 0
	const { chain, context } = setup()
	const device = synth()
	chain.addOutput(device as any)
	const picker = createTransformerPicker(context, { dialog: true })
	views.push(picker)
	document.body.append(picker.element)
	card("Transposer").click()
	await vi.waitFor(() =>
		expect(document.querySelector(".audition-bar .audition-genre")).not.toBeNull()
	)
	expect(document.querySelector(".audition-genre")!.textContent).toContain("Drum and bass")
	const toggle = panelButton("Play composer")
	toggle.click()
	await vi.waitFor(() => expect(device.noteOn).toHaveBeenCalled())
	expect(composers[0].options.composer.genre).toBe("pop")
	expect(toggle.getAttribute("aria-pressed")).toBe("true")
	panelButton("Stop composer").click()
	await vi.waitFor(() => expect(device.noteOff).toHaveBeenCalled())
	expect(composers[0].destroyed).toBe(true)
	expect(toggle.getAttribute("aria-pressed")).toBe("false")
})

it("stops the composer when the trial closes", async () => {
	composers.length = 0
	const { manager, context } = setup()
	const picker = createTransformerPicker(context, { dialog: true })
	views.push(picker)
	document.body.append(picker.element)
	card("Transposer").click()
	panelButton("Play composer").click()
	await vi.waitFor(() => expect(composers).toHaveLength(1))
	panelButton("Cancel").click()
	expect(composers[0].destroyed).toBe(true)
	expect(manager.auditionChain).toBeNull()
})