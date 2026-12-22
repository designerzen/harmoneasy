// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { closeDialog, loadDialogGadget } from "control-surface/dialog"
import { agDialog, settled } from "./dialog-fixture"
import React, { act } from "react"
import { EVENT_INPUT } from "audiobus/events/event-constants"
import { createRoot } from "react-dom/client"
import { MidiControls, scaleMidiValue } from "../source/services/midi-controls"
import { createMidiControlPanel, domMidiTargets } from "../source/services/midi-control-panel"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import IOChainManager from "../../../packages/audiobus/io/IO-chain-manager"
import AbstractInput from "../../../packages/audiobus/io/inputs/abstract-input"
import { TransformerHarmoniser } from "../../../packages/audiobus/io/transformers/transformer-harmoniser"
import type { SelectGadget, SliderGadget } from "../source/libs/gadget-controls"
import { defineGadgetStubs } from "./gadget-stubs"

const cc = (value: number, options = {}) =>
	({
		type: "controlChange",
		number: 20,
		channel: 16,
		from: "controller",
		value,
		...options
	}) as any
beforeAll(loadDialogGadget)
beforeEach(defineGadgetStubs)
afterEach(() => {
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})

describe("MIDI CC mappings", () => {
	it("filters sources and channels, leaves unrelated MIDI untouched, and supports all channels", () => {
		const apply = vi.fn()
		const controls = new MidiControls(
			() => [{ id: "tempo", label: "Tempo", kind: "value", apply }],
			[{ target: "tempo", cc: 20, channel: 2, source: "keyboard" }]
		)
		expect(controls.handle(cc(50))).toBe(false)
		expect(controls.handle(cc(50, { channel: 2, from: "keyboard" }))).toBe(true)
		expect(apply).toHaveBeenCalledExactlyOnceWith(50)
		controls.assign({ target: "tempo", cc: 20, channel: 0, source: "" })
		expect(controls.handle(cc(100, { channel: 1 }))).toBe(true)
		expect(controls.handle(cc(50, { type: "noteOn" }))).toBe(false)
		expect(controls.handle(cc(NaN))).toBe(false)
		controls.enabled = false
		expect(controls.handle(cc(127))).toBe(false)
	})
	it("fires actions on a rising threshold once per press and does not execute during learning", () => {
		const apply = vi.fn()
		const changed = vi.fn()
		const controls = new MidiControls(
			() => [{ id: "panic", label: "Panic", kind: "action", apply }],
			[],
			changed
		)
		controls.learning = "panic"
		expect(controls.handle(cc(127))).toBe(true)
		expect(apply).not.toHaveBeenCalled()
		expect(controls.bindings).toEqual([
			{ target: "panic", cc: 20, channel: 16, source: "controller" }
		])
		controls.handle(cc(100))
		controls.handle(cc(0))
		controls.handle(cc(64))
		controls.handle(cc(127))
		expect(apply).toHaveBeenCalledTimes(1)
		expect(changed).toHaveBeenCalledTimes(1)
		controls.remove("panic")
		expect(controls.handle(cc(127))).toBe(false)
	})
	it("rejects invalid stored mappings and assignment ranges", () => {
		const controls = new MidiControls(
			() => [],
			[{ target: "x", cc: 128, source: "", channel: 0 }, null]
		)
		expect(controls.bindings).toEqual([])
		expect(() => controls.assign({ target: "x", cc: 4, source: "", channel: 17 })).toThrow()
		expect(scaleMidiValue(0, -12, 12)).toBe(-12)
		expect(scaleMidiValue(127, -12, 12)).toBe(12)
		expect(scaleMidiValue(64, 0, 1, 0.01)).toBe(0.5)
	})
	it("drives ranges, checkboxes, selects and actions through existing UI events", () => {
		document.body.innerHTML = `<ag-slider id="volume" label="Volume" min="0" max="100"></ag-slider><select id="instrument"><option disabled>Choose</option><option value="piano">Piano</option><option value="organ">Organ</option></select><input id="enabled" type="checkbox"><button id="panic">Panic</button>`
		const targets = domMidiTargets(document)
		expect(targets.map((t) => t.id)).toEqual([
			"app:volume",
			"app:instrument",
			"app:enabled",
			"app:panic"
		])
		const input = vi.fn(),
			change = vi.fn(),
			click = vi.fn()
		document.getElementById("volume")!.addEventListener("input", input)
		document.getElementById("instrument")!.addEventListener("change", change)
		document.getElementById("panic")!.addEventListener("click", click)
		const apply = (id: string, value: number) =>
			targets.find((t) => t.id === `app:${id}`)!.apply(value)
		apply("volume", 127)
		apply("instrument", 127)
		apply("enabled", 127)
		apply("enabled", 100)
		apply("panic", 127)
		expect((document.getElementById("volume") as SliderGadget).value).toBe(100)
		expect((document.getElementById("instrument") as HTMLSelectElement).value).toBe("organ")
		expect((document.getElementById("enabled") as HTMLInputElement).checked).toBe(true)
		expect(input).toHaveBeenCalledTimes(1)
		expect(change).toHaveBeenCalledTimes(1)
		expect(click).toHaveBeenCalledTimes(1)
	})
	it("drives gadget sliders, selects and checkboxes, and never offers their inner buttons", () => {
		document.body.innerHTML = `<ag-slider id="tempo" label="Tempo" min="20" max="300" step="5" value="120"></ag-slider>
			<ag-select><ui-select id="source" default-value="internal">
				<ui-select-label as-child><label>Clock source</label></ui-select-label>
				<ui-select-trigger><button type="button" class="select-trigger"><ui-select-value></ui-select-value></button></ui-select-trigger>
				<ui-select-content>
					<ui-select-item value="internal"><ui-select-item-text>Internal</ui-select-item-text></ui-select-item>
					<ui-select-item value="midi" disabled><ui-select-item-text>MIDI</ui-select-item-text></ui-select-item>
					<ui-select-item value="manual"><ui-select-item-text>Manual</ui-select-item-text></ui-select-item>
				</ui-select-content>
			</ui-select></ag-select>
			<ag-checkbox><ui-field><label class="choice-label"><ui-checkbox id="restart"><ui-checkbox-indicator aria-hidden="true">✓</ui-checkbox-indicator></ui-checkbox><span>Restart on start</span></label></ui-field></ag-checkbox>`
		const targets = domMidiTargets(document)
		expect(targets.map((target) => [target.id, target.kind, target.label])).toEqual([
			["app:tempo", "value", "app / Tempo"],
			["app:source", "value", "app / Clock source"],
			["app:restart", "value", "app / Restart on start"]
		])
		const apply = (id: string, value: number) =>
			targets.find((target) => target.id === `app:${id}`)!.apply(value)
		const tempo = document.getElementById("tempo") as SliderGadget
		const source = document.getElementById("source") as SelectGadget
		const restart = document.getElementById("restart") as HTMLElement & { checked: boolean }
		const moved = vi.fn(),
			committed = vi.fn(),
			chosen = vi.fn(),
			checked = vi.fn()
		tempo.addEventListener("input", moved)
		tempo.addEventListener("change", committed)
		source.addEventListener("valuechange", (event) =>
			chosen((event as CustomEvent).detail.value)
		)
		restart.addEventListener("checkedchange", (event) =>
			checked((event as CustomEvent).detail.value)
		)
		apply("tempo", 127)
		expect(tempo.value).toBe(300)
		apply("tempo", 0)
		expect(tempo.value).toBe(20)
		apply("tempo", 64)
		expect(tempo.value).toBe(160)
		expect(moved).toHaveBeenCalledTimes(3)
		expect(committed).toHaveBeenCalledTimes(3)
		apply("source", 127)
		expect(source.value).toBe("manual")
		apply("source", 0)
		expect(source.value).toBe("internal")
		expect(chosen.mock.calls).toEqual([["manual"], ["internal"]])
		apply("restart", 127)
		apply("restart", 100)
		expect(restart.checked).toBe(true)
		apply("restart", 0)
		expect(restart.checked).toBe(false)
		expect(checked.mock.calls).toEqual([[true], [false]])
		tempo.setAttribute("disabled", "")
		apply("tempo", 127)
		expect(tempo.value).toBe(160)
	})
	it("keeps scoped keys stable as titles change and resolves mirrored controls to the expanded view", () => {
		document.body.innerHTML = `<section data-midi-scope="chain-1"><button class="power" title="Deactivate">Power</button></section>`
		const id = domMidiTargets(document)[0].id
		document.querySelector("button")!.title = "Activate"
		expect(domMidiTargets(document)[0].id).toBe(id)
		document.body.insertAdjacentHTML(
			"beforeend",
			`<section data-midi-scope="chain-1"><button class="power" title="Activate">Power</button></section>`
		)
		const first = vi.fn(),
			second = vi.fn()
		document.querySelectorAll("button")[0].onclick = first
		document.querySelectorAll("button")[1].onclick = second
		const targets = domMidiTargets(document)
		expect(targets).toHaveLength(1)
		targets[0].apply(127)
		expect(first).not.toHaveBeenCalled()
		expect(second).toHaveBeenCalledTimes(1)
	})
	it("updates a React controlled select through its onChange handler", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
		const host = document.createElement("div")
		document.body.append(host)
		const root = createRoot(host)
		const change = vi.fn()
		await act(async () =>
			root.render(
				React.createElement(
					"select",
					{ id: "preset", value: "a", onChange: change },
					React.createElement("option", { value: "a" }, "A"),
					React.createElement("option", { value: "b" }, "B")
				)
			)
		)
		await act(async () => domMidiTargets(document)[0].apply(127))
		expect(change).toHaveBeenCalledTimes(1)
		await act(async () => root.unmount())
	})
	it("keeps React generated IDs out of persisted keys and exposes expandable menus", () => {
		document.body.innerHTML =
			'<menu id="add-iochain"><label for="_r_1_">New chain</label><select id="_r_1_"><option>A</option></select><details><summary>Devices</summary></details></menu>'
		const first = domMidiTargets(document)
		const select = document.querySelector("select")!
		select.id = "_r_2_"
		document.querySelector("label")!.htmlFor = select.id
		expect(domMidiTargets(document).map((t) => t.id)).toEqual(first.map((t) => t.id))
		const click = vi.fn()
		document.querySelector("summary")!.addEventListener("click", click)
		first.find((t) => t.kind === "action")!.apply(127)
		expect(click).toHaveBeenCalledTimes(1)
	})
})

class Input extends AbstractInput {}
function workspace() {
	const timer = { now: 0, BPM: 120, isRunning: false } as any
	const input = new Input()
	const manager = new IOChainManager({
		timer,
		outputMixer: {} as GainNode,
		externalDevices: { input }
	})
	const chain = new IOChain(timer)
	chain.setTransformers([])
	chain.addInput(input)
	const id = manager.addChain(chain)
	return { manager, chain, input, id, timer }
}

describe("MIDI control routing and persistence", () => {
	it("consumes a shared input once, even when chains are inactive, while passing unmatched CCs to outputs", async () => {
		const { manager, chain, input, id } = workspace()
		const clone = manager.getChain(manager.cloneChain(id))!
		const a = vi
			.spyOn(chain.outputManager, "triggerAudioCommandsOnOutputs")
			.mockResolvedValue(undefined)
		const b = vi
			.spyOn(clone.outputManager, "triggerAudioCommandsOnOutputs")
			.mockResolvedValue(undefined)
		const handler = vi.fn((command) => command.number === 20)
		manager.controlChangeHandler = handler
		chain.setActive(false)
		clone.setActive(false)
		input.dispatch(cc(127, { raw: new Uint8Array([0xbf, 20, 127]) }))
		expect(handler).toHaveBeenCalledTimes(1)
		expect(a).not.toHaveBeenCalled()
		expect(b).not.toHaveBeenCalled()
		chain.setActive(true)
		clone.setActive(true)
		input.dispatch(cc(50, { number: 1, raw: new Uint8Array([0xbf, 1, 50]) }))
		expect(handler).toHaveBeenCalledTimes(2)
		expect(a).toHaveBeenCalledTimes(1)
		expect(b).toHaveBeenCalledTimes(1)
		manager.destroy()
	})
	it("stops surface trigger notes at the chain input while other notes continue", () => {
		const { manager, chain } = workspace()
		const trigger = vi.fn((command) => command.number === 36)
		manager.triggerHandler = trigger
		const note = (number: number) => ({
			command: cc(100, { type: "noteOn", number, velocity: 100 }),
			origin: {}
		})
		expect(chain.inputCommandHandler!(note(36) as any)).toBe(true)
		expect(chain.inputCommandHandler!(note(60) as any)).toBe(false)
		expect(trigger).toHaveBeenCalledTimes(2)
		manager.destroy()
	})
	it("preserves transformer targets across workspace restoration and reorder", async () => {
		const { manager, chain, input, timer } = workspace()
		const transformer = new TransformerHarmoniser()
		chain.setTransformers([transformer])
		const controlId = transformer.midiControlId
		const restored = new IOChainManager({
			timer,
			outputMixer: {} as GainNode,
			externalDevices: { input }
		})
		await restored.restoreWorkspace(manager.exportWorkspace())
		expect((restored.chains[0].transformers[0] as TransformerHarmoniser).midiControlId).toBe(
			controlId
		)
		expect(new TransformerHarmoniser().midiControlId).not.toBe(controlId)
		manager.destroy()
		restored.destroy()
	})
	it("learns in the panel, persists mappings, and applies transformer settings independently of graph rendering", () => {
		const { manager, chain } = workspace()
		const transformer = new TransformerHarmoniser()
		chain.setTransformers([transformer])
		document.body.innerHTML = agDialog(
			"settings-dialog",
			'<div id="midi-control-settings"></div>'
		)
		const persist = vi.fn()
		const controls = createMidiControlPanel(manager, undefined, persist)
		const targetSelect = document.querySelector<HTMLSelectElement>('[data-role="target"]')!
		const option = [...targetSelect.options].find((o) => o.value.endsWith(":enabled"))!
		expect(option).toBeDefined()
		targetSelect.value = option.value
		document.querySelector<HTMLButtonElement>('[data-role="learn"]')!.click()
		controls.handle(cc(0))
		expect(persist).toHaveBeenCalledTimes(1)
		const saved = persist.mock.calls[0][0]
		expect(JSON.parse(saved).bindings.some((b: any) => b.target === option.value)).toBe(true)
		const apply = vi.spyOn(transformer, "setConfig")
		controls.handle(cc(127))
		expect(apply).toHaveBeenCalledWith("enabled", expect.anything())
		createMidiControlPanel(manager, saved, vi.fn())
		expect(manager.controlChangeHandler!(cc(0))).toBe(true)
		manager.destroy()
	})
})

describe("global MIDI assignment editor", () => {
	function panel() {
		const { manager } = workspace()
		document.body.innerHTML = `<menu><button id="btn-midi">MIDI</button></menu>
		${agDialog(
			"midi-dialog",
			`<div id="midi-control-settings"></div>
		<section data-midi-scope="performance-macro-0" data-midi-label="Global / Group">
		<label>Grouped parameters<input type="range" data-midi-control="value"></label></section>`
		)}
		<ag-slider id="volume" label="Volume" min="0" max="100" value="50"></ag-slider>
		<ag-slider id="tempo" label="Tempo" min="20" max="300" value="120"></ag-slider>`
		const persist = vi.fn()
		const controls = createMidiControlPanel(manager, JSON.stringify({ bindings: [] }), persist)
		const get = <T extends HTMLElement>(role: string) =>
			document.querySelector<T>(`[data-role="${role}"]`)!
		return { manager, persist, controls, get }
	}
	it("retargets a learned CC without losing its device or channel, persists it, and routes only to the new control", () => {
		const { manager, persist, controls, get } = panel()
		get<HTMLSelectElement>("target").value = "app:volume"
		get<HTMLButtonElement>("learn").click()
		expect(get("status").textContent).toContain("Volume")
		controls.handle(cc(127, { channel: 3, from: "keyboard" }))
		expect((document.getElementById("volume") as SliderGadget).value).toBe(50)
		get<HTMLSelectElement>("binding-target").value = "app:tempo"
		get<HTMLButtonElement>("binding-save").click()
		expect(controls.bindings).toEqual([
			{ target: "app:tempo", cc: 20, channel: 3, source: "keyboard" }
		])
		expect(JSON.parse(persist.mock.calls.at(-1)![0]).bindings).toEqual(controls.bindings)
		expect(controls.handle(cc(127, { channel: 3, from: "other" }))).toBe(false)
		controls.handle(cc(127, { channel: 3, from: "keyboard" }))
		expect((document.getElementById("tempo") as SliderGadget).value).toBe(300)
		expect((document.getElementById("volume") as SliderGadget).value).toBe(50)
		manager.destroy()
	})
	it("searches controls, includes grouped controls, and cancels learning on MIDI menu close", async () => {
		const { manager, controls, get } = panel()
		document.getElementById("btn-midi")!.click()
		await settled()
		expect(
			[...get<HTMLSelectElement>("target").options].some(
				(option) => option.value === "performance-macro-0:INPUT:value"
			)
		).toBe(true)
		get<HTMLInputElement>("search").value = "tempo"
		get("search").dispatchEvent(new Event(EVENT_INPUT))
		expect([...get<HTMLSelectElement>("target").options].map((option) => option.value)).toEqual(
			["app:tempo"]
		)
		get<HTMLButtonElement>("learn").click()
		expect(controls.learning).toBe("app:tempo")
		closeDialog(document.getElementById("midi-dialog")!)
		expect(controls.learning).toBeNull()
		expect(controls.handle(cc(127))).toBe(false)
		manager.destroy()
	})
	it("rejects retargeting onto another assignment without destroying either mapping", () => {
		const { manager, controls } = panel()
		controls.assign({ target: "app:volume", cc: 7, channel: 1, source: "" })
		controls.assign({ target: "app:tempo", cc: 20, channel: 2, source: "" })
		const before = controls.bindings.map((binding) => ({ ...binding }))
		expect(() => controls.replace("app:volume", { ...before[0], target: "app:tempo" })).toThrow(
			"already has an assignment"
		)
		expect(controls.bindings).toEqual(before)
		manager.destroy()
	})
})