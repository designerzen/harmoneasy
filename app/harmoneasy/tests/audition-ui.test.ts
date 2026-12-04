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
const tryButton = (name: string) =>
	[...document.querySelectorAll<HTMLButtonElement>(".device-try")].find((button) =>
		button.getAttribute("aria-label")?.startsWith(`Try ${name} `)
	)!
const panelButton = (text: string) =>
	[...document.querySelectorAll<HTMLButtonElement>(".audition-panel button")].find(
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
	await vi.waitFor(() => expect(tryButton("Synth")).toBeTruthy())
	return { picker, onAdded }
}

it("tries an output in a muted copy of the chain, then adds it exactly as configured", async () => {
	const { manager, chain, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	const { onAdded } = await outputPicker(context)
	await runUI(async () => tryButton("Synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	expect(manager.auditionChain?.outputs).toContain(device)
	expect(chain.isActive).toBe(false)
	expect(chain.outputs).not.toContain(device)
	expect(document.querySelectorAll(".audition-key")).toHaveLength(8)
	panelButton("Add Synth").click()
	await vi.waitFor(() => expect(manager.auditionChain).toBeNull())
	expect(manager.auditionChain).toBeNull()
	expect(chain.isActive).toBe(true)
	expect(chain.outputs).toContain(device)
	expect(manager.isGlobalDevice(device)).toBe(false)
	expect(onAdded).toHaveBeenCalledOnce()
	expect(device.destroy).not.toHaveBeenCalled()
})

it("adds a tried output to every chain when Global is switched on in the audition", async () => {
	const { manager, chain, other, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	await outputPicker(context)
	await runUI(async () => tryButton("Synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	setGlobal(document.querySelector(".audition-panel")!, true)
	panelButton("Add Synth").click()
	await vi.waitFor(() => expect(manager.auditionChain).toBeNull())
	expect(manager.isGlobalDevice(device)).toBe(true)
	expect(chain.outputs).toContain(device)
	expect(other.outputs).toContain(device)
})

it("discards a tried output when going back to the list", async () => {
	const { manager, chain, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	await outputPicker(context)
	await runUI(async () => tryButton("Synth").click())
	await vi.waitFor(() => expect(document.querySelector(".audition-panel")).not.toBeNull())
	panelButton("Back to list").click()
	expect(document.querySelector(".audition-panel")).toBeNull()
	expect(manager.auditionChain).toBeNull()
	expect(chain.isActive).toBe(true)
	expect(chain.outputs).not.toContain(device)
	await vi.waitFor(() => expect(device.destroy).toHaveBeenCalled())
})

it("adds the global switch to the dialog header and applies it to quick adds", async () => {
	const { manager, other, context } = setup()
	const device = synth()
	factories.createOutput.mockResolvedValue(device)
	const { picker } = await outputPicker(context)
	setGlobal(picker.element, true)
	await runUI(async () => document.querySelector<HTMLButtonElement>(".grid-item")!.click())
	await vi.waitFor(() => expect(manager.isGlobalDevice(device)).toBe(true))
	expect(other.outputs).toContain(device)
})

it("tries a transformer with its settings and adds a copy configured the same way", () => {
	const { manager, chain, other, context } = setup()
	const onAdded = vi.fn()
	const picker = createTransformerPicker(context, { dialog: true, onAdded })
	views.push(picker)
	document.body.append(picker.element)
	tryButton("Transposer").click()
	const audition = manager.auditionChain!
	const [candidate] = audition.transformerManager.getTransformers()
	expect(candidate.type).toBe("Transposer")
	expect(chain.isActive).toBe(false)
	candidate.setControlValue("distance", 12)
	setGlobal(document.querySelector(".audition-panel")!, true)
	panelButton("Add Transposer").click()
	expect(manager.auditionChain).toBeNull()
	const [added] = chain.transformerManager.getTransformers()
	expect(added).not.toBe(candidate)
	expect(added.options.distance).toBe(12)
	expect(globalTransformerId(added)).toBeTruthy()
	expect(other.transformerManager.getTransformers()[0].options.distance).toBe(12)
	expect(onAdded).toHaveBeenCalledOnce()
})

it("ends the audition when the dialog closes", () => {
	const { manager, chain, context } = setup()
	const picker = createTransformerPicker(context, { dialog: true })
	document.body.append(picker.element)
	tryButton("Transposer").click()
	expect(manager.auditionChain).not.toBeNull()
	picker.destroy()
	expect(manager.auditionChain).toBeNull()
	expect(chain.isActive).toBe(true)
	expect(chain.transformerManager.getTransformers()).toEqual([])
})

it("hides the Global switch when swapping, since the replacement keeps the original's setting", () => {
	const { manager, chain, other, context } = setup()
	const original = tranformerFactory("Transposer") as any
	manager.addTransformer(chain, original, { global: true })
	const picker = createTransformerPicker(context, { dialog: true, replacing: original })
	views.push(picker)
	document.body.append(picker.element)
	tryButton("Chordifier").click()
	expect(document.querySelector(".audition-panel ui-switch")).toBeNull()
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
		tryButton("Transposer").click()
		panelButton("Play test phrase").click()
		await vi.advanceTimersByTimeAsync(100)
		panelButton("Play test phrase").click()
		await vi.advanceTimersByTimeAsync(5000)
		expect(device.noteOn.mock.calls.length).toBeGreaterThan(0)
		expect(device.noteOff.mock.calls.length).toBe(device.noteOn.mock.calls.length)
	} finally {
		vi.useRealTimers()
	}
})