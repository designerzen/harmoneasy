// @vitest-environment happy-dom
import { PadLight, noteColor } from "../../../packages/control-surface/src/pad"
import { beatPulse } from "../../../packages/control-surface/src/beat"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { OPEN_DIALOG, closeDialog, isDialogOpen, loadDialogGadget } from "control-surface/dialog"
import {
	ControlSurface,
	createDialControl,
	createPanControl,
	createRotationControl,
	createGuitarTabControl,
	createPianoRollControl,
	createRelativeKeysControl,
	RelativeKeys,
	Strum,
	createStrumControl
} from "control-surface"
import { musicRect, musicView } from "../../../packages/control-surface/src/music"
import { resizeMusicGrid } from "../../../packages/control-surface/src/music-dom"
import { sourceTheme } from "../../../packages/control-surface/src/themes"
import { createDomGui, createDomControl } from "control-surface/dom"
import { contactPressure } from "../../../packages/control-surface/src/pressure"
import { addKeyboardDownEvents } from "../../../packages/audiobus/hardware/keyboard/keyboard"
import { NOTE_ON, NOTE_OFF } from "../../../packages/audiobus/commands/commands"
import {
	EVENT_BLUR,
	EVENT_KEY_DOWN,
	EVENT_KEY_UP,
	EVENT_POINTER_DOWN,
	EVENT_POINTER_MOVE,
	EVENT_POINTER_UP,
	EVENT_POINTER_CANCEL
} from "../../../packages/control-surface/src/events"
import {
	bindingKey,
	panelKey,
	denormalize,
	dialOptions,
	dialPosition,
	normalize,
	validSurfaces,
	validateValue,
	layoutWidgets,
	widgetPoint,
	ergonomicOrder,
	playingLayout
} from "control-surface/model"
import type { ControlBinding, ControlDescriptor, SurfaceState } from "control-surface/types"
import { componentBindings, installComponentUi, setControlRenderer } from "audiobus/io/component-ui"
import { TransformerQuantise } from "audiobus/io/transformers/transformer-quantise"
import {
	surfaceBeat,
	fillSurface,
	disconnectSurface,
	selectSurfaceControls,
	surfaceControlsAction,
	CONTROL_HANDLE,
	SURFACE_HANDLE
} from "../source/components/graph/control-surfaces"
import { createNodeMenu } from "../source/components/graph/node-menu"
import { getStructure } from "../source/components/graph/layout"
import { deviceId } from "audiobus/io/device-definition"
import {
	intersectPanel,
	multiplyMatrices,
	startSurfaceXR
} from "../../../packages/control-surface/src/xr"

vi.mock("../../../packages/control-surface/src/renderer", () => ({
	GpuSurfaceRenderer: {
		create: vi.fn(async () => {
			throw new Error("No test GPU")
		})
	}
}))
const views: { destroy(): void }[] = []
beforeEach(() => {
	setControlRenderer(createDomGui)
	vi.stubGlobal(
		"requestAnimationFrame",
		vi.fn(() => 1)
	)
	vi.stubGlobal("cancelAnimationFrame", vi.fn())
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			observe() {}
			disconnect() {}
		}
	)
})
afterEach(() => {
	setControlRenderer(undefined)
	views.splice(0).forEach((view) => view.destroy())
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})
beforeAll(loadDialogGadget)
/** The panel of the open dialog; outside a browser the component moves it out of its host. */
const openPanel = () => document.querySelector<HTMLElement>(OPEN_DIALOG)!
/** A dialog opens and closes a moment after it is asked to, so wait a task. */
const dialogTask = () => new Promise((resolve) => setTimeout(resolve))
const settle = async () => {
	for (let i = 0; i < 12; i++) {
		for (const view of views) {
			;(view as unknown as { flushWrites?(): void }).flushWrites?.()
		}
		await Promise.resolve()
	}
}
function state(): SurfaceState {
	return { id: "surface", name: "Performance", connections: [], widgets: [], theme: "neon" }
}
function bind(
	id: string,
	descriptor: Partial<ControlDescriptor> = {},
	initial: any = 0.5
): ControlBinding & { value: any; write: ReturnType<typeof vi.fn> } {
	const binding = {
		key: bindingKey("synth", id),
		sourceLabel: "Synth",
		descriptor: { id, label: id, widget: "dial" as const, min: 0, max: 1, ...descriptor },
		value: initial,
		read: () => binding.value,
		write: vi.fn(async (value) => {
			binding.value = value
		})
	}
	return binding
}

describe("shared component controls", () => {
	it.each([
		"dial",
		"slider",
		"rotation",
		"toggle",
		"radio",
		"select",
		"xy",
		"range",
		"button",
		"pad",
		"color",
		"piano-roll",
		"guitar-tab",
		"relative-keys",
		"strum"
	] as const)(
		"keeps musical keys playing after focusing a %s gadget, with Escape returning to play",
		async (widget) => {
			const binding = bind(
				"control",
				{
					widget,
					choices: [
						{ label: "First", value: 0 },
						{ label: "Second", value: 1 }
					]
				},
				["xy", "range"].includes(widget)
					? [0.2, 0.8]
					: ["piano-roll", "guitar-tab", "relative-keys", "strum"].includes(widget)
						? []
						: widget === "color"
							? "#33ffb8"
							: widget === "toggle"
								? false
								: 0
			)
			const saved = state()
			saved.widgets = [{ key: binding.key }]
			const surface = new ControlSurface({
				state: saved,
				bindings: [binding],
				change: vi.fn()
			})
			views.push(surface)
			document.body.append(surface.element)
			await settle()
			const command = vi.fn()
			views.push({ destroy: addKeyboardDownEvents(command) })
			const panel = surface.element.querySelector<HTMLElement>(".cs-widget")!
			const controls = [...panel.querySelectorAll<HTMLElement>("input, select, button")]
			// Include the whole-panel pointer focus target used by dials and rotations.
			if (panel.tabIndex === -1) {
				controls.push(panel)
			}
			expect(controls.length).toBeGreaterThan(0)
			for (const control of controls) {
				control.focus()
				expect(document.activeElement).toBe(control)
				control.dispatchEvent(
					new KeyboardEvent(EVENT_KEY_DOWN, {
						key: "q",
						code: "KeyQ",
						bubbles: true,
						cancelable: true
					})
				)
				expect(command.mock.lastCall?.slice(0, 3)).toEqual([NOTE_ON, "q", 41])
				control.dispatchEvent(
					new KeyboardEvent(EVENT_KEY_DOWN, {
						key: "Escape",
						bubbles: true,
						cancelable: true
					})
				)
				expect(document.activeElement).toBe(surface.element.querySelector(".cs-viewport"))
				// Changing focus must neither stop transport nor lose the held key release.
				expect(command.mock.lastCall?.[0]).toBe(NOTE_ON)
				document.activeElement!.dispatchEvent(
					new KeyboardEvent(EVENT_KEY_UP, { key: "q", code: "KeyQ", bubbles: true })
				)
				expect(command.mock.lastCall?.slice(0, 3)).toEqual([NOTE_OFF, "q", 41])
			}
			expect(command.mock.calls).toHaveLength(controls.length * 2)
		}
	)
	it("preserves text editing, migrates numeric editors, and restores notes with Escape, including external toolbars", async () => {
		const bindings = [
			bind("text", { widget: "text" }, "Patch"),
			bind("number", { widget: "number" }, 0.5)
		]
		const saved = state()
		saved.widgets = bindings.map(({ key }) => ({ key }))
		const toolbarHost = document.body.appendChild(document.createElement("header"))
		const surface = new ControlSurface({ state: saved, bindings, toolbarHost, change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const command = vi.fn()
		views.push({ destroy: addKeyboardDownEvents(command) })
		const name = toolbarHost.querySelector<HTMLInputElement>(".cs-title")!
		for (const input of [
			...surface.element.querySelectorAll<HTMLInputElement>('input[type="text"]'),
			name
		]) {
			input.focus()
			for (const key of ["q", "2", "ArrowUp", "Enter", " "]) {
				input.dispatchEvent(
					new KeyboardEvent(EVENT_KEY_DOWN, { key, bubbles: true, cancelable: true })
				)
			}
			expect(command).not.toHaveBeenCalled()
			input.focus()
			input.dispatchEvent(
				new KeyboardEvent(EVENT_KEY_DOWN, {
					key: "Escape",
					bubbles: true,
					cancelable: true
				})
			)
			expect(document.activeElement).toBe(surface.element.querySelector(".cs-viewport"))
		}
		name.focus()
		name.value = "Unsaved"
		name.dispatchEvent(
			new KeyboardEvent(EVENT_KEY_DOWN, { key: "Escape", bubbles: true, cancelable: true })
		)
		expect(name.value).toBe(saved.name)
		const edit = toolbarHost.querySelector<HTMLButtonElement>("button")!
		edit.focus()
		edit.dispatchEvent(
			new KeyboardEvent(EVENT_KEY_DOWN, { key: "q", bubbles: true, cancelable: true })
		)
		expect(command.mock.lastCall?.slice(0, 3)).toEqual([NOTE_ON, "q", 41])
		edit.dispatchEvent(
			new KeyboardEvent(EVENT_KEY_DOWN, { key: "Escape", bubbles: true, cancelable: true })
		)
		expect(document.activeElement).toBe(surface.element.querySelector(".cs-viewport"))
	})
	it("keeps activation and navigation local and respects keys consumed by musical editors", async () => {
		const binding = bind("tab", createGuitarTabControl({ id: "tab", label: "Tab" }), [])
		const saved = state()
		saved.widgets = [{ key: binding.key }]
		const surface = new ControlSurface({ state: saved, bindings: [binding], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const command = vi.fn()
		views.push({ destroy: addKeyboardDownEvents(command) })
		const cell = surface.element.querySelector<HTMLButtonElement>(".cs-widget button")!
		cell.focus()
		for (const key of ["2", "Delete", "ArrowRight", " ", "Enter", "Home", "End"]) {
			document.activeElement!.dispatchEvent(
				new KeyboardEvent(EVENT_KEY_DOWN, { key, bubbles: true, cancelable: true })
			)
		}
		expect(command).not.toHaveBeenCalled()
	})
	it("recovers note ownership after an asynchronous output failure", async () => {
		const component = installComponentUi({
			getUiDescriptor: () => ({ controls: [] }),
			noteOn: vi
				.fn()
				.mockRejectedValueOnce(new Error("Output unavailable"))
				.mockResolvedValue(undefined),
			noteOff: vi.fn()
		})
		const relative = (await componentBindings(component, "recover"))[0]
		const contacts = [0.5, 0.5, 1, 60, 0.8, 0.5, 0.5]
		await expect(relative.write(contacts)).rejects.toThrow("Output unavailable")
		expect(component.noteOff).toHaveBeenCalledWith(60)
		await relative.write(contacts)
		expect(component.noteOn).toHaveBeenCalledTimes(2)
		await relative.write([])
	})
	it("offers live musical controls on note-capable sources and shares held-note ownership", async () => {
		const component = installComponentUi({
			name: "Synth",
			getUiDescriptor: () => ({ controls: [] }),
			noteOn: vi.fn(),
			noteOff: vi.fn()
		})
		const controls = await componentBindings(component, "synth")
		expect(controls.map((b) => b.descriptor.widget)).toEqual([
			"relative-keys",
			"piano-roll",
			"guitar-tab",
			"strum"
		])
		const [relative, roll] = controls
		await relative.write([0.5, 0.5, 1, 60, 0.5, 0.5, 0.5])
		expect(component.noteOn).toHaveBeenLastCalledWith(60, 64)
		const notes = Array(96).fill(0)
		notes[88] = 0.8
		await roll.write(notes)
		expect(component.noteOn).toHaveBeenCalledTimes(1)
		await relative.write([])
		expect(component.noteOff).not.toHaveBeenCalled()
		await roll.write(Array(96).fill(0))
		expect(component.noteOff).toHaveBeenLastCalledWith(60)
	})
	it("lets strums ring, retriggers repeated plucks and releases on cleanup", async () => {
		vi.useFakeTimers()
		try {
			const component = installComponentUi({
				getUiDescriptor: () => ({ controls: [] }),
				noteOn: vi.fn(),
				noteOff: vi.fn()
			})
			const binding = (await componentBindings(component, "strings")).find(
				(b) => b.descriptor.widget === "strum"
			)!
			await binding.write([1, 0, 64, 0.25])
			expect(component.noteOn).toHaveBeenLastCalledWith(64, 32)
			await binding.write([2, 0, 64, 0.8])
			expect(component.noteOn).toHaveBeenCalledTimes(2)
			await vi.advanceTimersByTimeAsync(800)
			expect(component.noteOff).toHaveBeenLastCalledWith(64)
			await binding.write([3, 1, 59, 1])
			await binding.write([])
			expect(component.noteOff).toHaveBeenLastCalledWith(59)
			expect(vi.getTimerCount()).toBe(0)
		} finally {
			vi.useRealTimers()
		}
	})
	it("keeps synchronous component writes synchronous and notifies only the changed control", async () => {
		const component = installComponentUi({
			getUiDescriptor: () => ({
				controls: ["a", "b"].map((id) => ({ id, label: id, widget: "dial" as const }))
			}),
			getControlValue: () => 0,
			setControlValue: vi.fn()
		})
		const [a, b] = await componentBindings(component, "engine"),
			changedA = vi.fn(),
			changedB = vi.fn()
		const unsubscribeA = a.subscribe!(changedA),
			unsubscribeB = b.subscribe!(changedB)
		expect(a.sourceId).toBe("engine")
		expect(b.sourceId).toBe(a.sourceId)
		expect(a.write(0.5)).toBeUndefined()
		expect(changedA).toHaveBeenCalledTimes(1)
		expect(changedB).not.toHaveBeenCalled()
		unsubscribeA()
		unsubscribeB()
	})
	it("generates live Transformer controls without GUI introspection and preserves numeric choices", async () => {
		const transformer = new TransformerQuantise(),
			bindings = await componentBindings(transformer, "quantise"),
			gui = createDomGui(bindings)
		views.push(gui)
		document.body.append(gui.element)
		await settle()
		const toggle = gui.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!
		expect(toggle.checked).toBe(true)
		toggle.checked = false
		toggle.dispatchEvent(new Event("input"))
		await settle()
		expect(transformer.options.enabled).toBe(false)
		const radios = [...gui.element.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
		expect(gui.element.querySelector("select")).toBeNull()
		radios[2].click()
		await settle()
		expect(transformer.options.step).toBe(3)
		transformer.setConfig("step", 16)
		await settle()
		expect(radios.find((radio) => radio.checked)?.getAttribute("aria-label")).toBe("16")
	})
	it("exposes legacy GUI controls without moving them or replacing custom GUIs", async () => {
		const panel = document.createElement("div"),
			input = document.createElement("input"),
			host = document.createElement("div")
		input.type = "range"
		input.name = "gain"
		input.min = "0"
		input.max = "10"
		input.step = "0.5"
		input.value = "2"
		panel.append(input)
		host.append(panel)
		document.body.append(host)
		const changed = vi.fn()
		input.addEventListener("input", changed)
		const createGui = vi.fn(async () => panel)
		const component = installComponentUi({ name: "Legacy", createGui }),
			bindings = await componentBindings(component, "legacy")
		expect(panel.parentElement).toBe(host)
		expect(bindings[0].descriptor.widget).toBe("slider")
		await bindings[0].write(7.24)
		expect(input.value).toBe("7")
		expect(changed).toHaveBeenCalledOnce()
		input.value = "4"
		expect(await bindings[0].read()).toBe(4)
		expect(await component.createGui!()).toBe(panel)
		expect(createGui).toHaveBeenCalledOnce()
	})
	it("keeps legacy controls alive when a graph GUI closes and releases them with the last surface", async () => {
		const panel = document.createElement("div"),
			input = document.createElement("input"),
			destroy = vi.fn()
		input.type = "range"
		input.name = "level"
		panel.append(input)
		const component = installComponentUi({ createGui: async () => panel, destroyGui: destroy })
		const [binding] = await componentBindings(component, "legacy"),
			unsubscribe = binding.subscribe!(() => {})
		await component.destroyGui!()
		expect(destroy).not.toHaveBeenCalled()
		await binding.write(12)
		expect(input.value).toBe("12")
		unsubscribe()
		await settle()
		expect(destroy).toHaveBeenCalledOnce()
		const empty = installComponentUi({ name: "No controls" })
		expect((await empty.getUiDescriptor!()).controls).toEqual([])
		expect(await empty.createGui!()).toBeInstanceOf(HTMLElement)
		empty.destroyGui!()
	})
	it("clamps and quantizes parameters, preserves typed choices, and rejects invalid values", () => {
		const d: ControlDescriptor = {
			id: "cutoff",
			label: "Cutoff",
			widget: "dial",
			min: 20,
			max: 20000,
			scale: "log"
		}
		expect(normalize(d, denormalize(d, 0.5))).toBeCloseTo(0.5)
		expect(() => validateValue(d, Infinity)).toThrow()
		expect(validateValue({ ...d, scale: "linear", min: 0, max: 10, step: 0.5 }, 7.24)).toBe(7)
		expect(
			validateValue(
				{
					id: "scale",
					label: "Scale",
					widget: "select",
					choices: [{ label: "Major", value: [0, 2, 4] }]
				},
				[0, 2, 4]
			)
		).toEqual([0, 2, 4])
	})
})

describe("surface interaction and bindings", () => {
	it("lights pads by pitch and velocity with a longer decay for stronger strikes", () => {
		expect(noteColor(60)).toEqual(noteColor(72))
		expect(noteColor(60)[0]).toBeCloseTo(0.72)
		expect(noteColor(60)[1]).toBeCloseTo(0.08)
		expect(noteColor(67)).not.toEqual(noteColor(60))
		const soft = new PadLight(),
			hard = new PadLight()
		soft.set(0.25, 1)
		hard.set(0.9, 1)
		expect(hard.intensity(2)).toBe(0.9)
		expect(soft.intensity(2)).toBe(0.25)
		soft.set(0, 2)
		hard.set(0, 2)
		expect(hard.duration).toBeGreaterThan(soft.duration)
		expect(soft.intensity(2.4)).toBe(0)
		expect(hard.intensity(2.4)).toBeGreaterThan(0)
		expect(hard.intensity(3)).toBe(0)
		expect(hard.intensity(2.1, false)).toBe(0)
		hard.set(0.4, 3)
		expect(hard.intensity(3)).toBe(0.4)
		expect(hard.releasedAt).toBe(-1)
	})
	it("follows transport beats and stops cues when playback stops or motion is reduced", () => {
		const timer = {
			isRunning: true,
			BPM: 120,
			barsElapsed: 0,
			totalBars: 4,
			bar: 2,
			beatProgress: 0,
			totalDivisions: 24,
			timeElapsed: 1000,
			clockUnitsToSecondsScale: 0.001,
			lastRecordedTime: 1
		}
		expect(surfaceBeat(timer)).toBe(2)
		expect(beatPulse(surfaceBeat(timer))).toBe(0.3)
		timer.timeElapsed = 1010
		expect(surfaceBeat(timer)).toBeCloseTo(2.02)
		expect(beatPulse(surfaceBeat(timer))).toBeLessThan(0.3)
		timer.BPM = 60
		expect(surfaceBeat(timer)).toBeCloseTo(2.01)
		timer.timeElapsed = 9000
		expect(surfaceBeat(timer)).toBeCloseTo(2 + 1 / 24)
		timer.isRunning = false
		expect(surfaceBeat(timer)).toBeUndefined()
		expect(beatPulse(undefined)).toBe(0)
		expect(beatPulse(2, false)).toBe(0)
		expect(beatPulse(NaN)).toBe(0)
		expect(beatPulse(3)).toBe(0.3)
		expect(beatPulse(2.5)).toBeLessThan(0.001)
	})
	it("defaults to note data and cycles backgrounds without releasing held controls", async () => {
		const pad = bind("strike", { widget: "pad" }, 0),
			saved = state()
		saved.widgets = [{ key: pad.key }]
		const surface = new ControlSurface({
			state: saved,
			bindings: [pad],
			visualiserSources: [
				{
					id: "notes",
					label: "Note data",
					kinds: ["notes"],
					read: () => ({ samples: new Float32Array(128), level: 0 })
				},
				{
					id: "audio",
					label: "Synth audio",
					kinds: ["waveform", "spectrum"],
					read: () => ({ samples: new Float32Array(128), level: 0 })
				}
			],
			change: vi.fn()
		})
		views.push(surface)
		expect(saved.background).toMatchObject({ sourceId: "notes", kind: "notes" })
		const entry = (surface as any).entries[0]
		expect(surface.pointerDown(900, entry.visual.x + 20, entry.visual.y + 40, false, 0.8)).toBe(
			true
		)
		const cycle = [...surface.element.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.getAttribute("aria-label")?.startsWith("Visualiser:")
		)!
		cycle.click()
		expect(saved.background).toMatchObject({ sourceId: "audio", kind: "waveform" })
		expect((surface as any).gestures.size).toBe(1)
		cycle.click()
		expect(saved.background).toMatchObject({ kind: "spectrum" })
		// Two parameter-history choices follow the audio views, then off and back to notes.
		cycle.click()
		cycle.click()
		cycle.click()
		expect(saved.background).toBeNull()
		cycle.click()
		expect(saved.background).toMatchObject({ kind: "notes" })
		surface.pointerUp(900)
		await settle()
		expect(pad.value).toBe(0)
	})
	it("keeps parameter sources connected when only their visualiser remains", () => {
		const binding = bind("cutoff"),
			saved = state()
		saved.connections = [{ componentId: "synth", controlIds: ["cutoff"] }]
		saved.widgets = [
			{
				key: "history",
				widget: "visualiser",
				visualiser: { sourceId: `control:${binding.key}`, kind: "history" }
			}
		]
		const surface = new ControlSurface({ state: saved, bindings: [binding], change: vi.fn() })
		views.push(surface)
		;(surface as any).save()
		expect(saved.connections).toEqual([{ componentId: "synth", controlIds: ["cutoff"] }])
		saved.background = { sourceId: `control:${binding.key}`, kind: "level" }
		saved.widgets = []
		;(surface as any).save()
		expect(saved.connections).toHaveLength(1)
	})
	it("hosts component GUI panels as DOM gadgets and releases them on rebuild and destroy", () => {
		const gui = document.createElement("button"),
			unmount = vi.fn(),
			mount = vi.fn((host: HTMLElement) => {
				host.append(gui)
				return unmount
			}),
			saved = state()
		saved.widgets = [
			{ key: "panel:dots", widget: "panel" },
			{ key: "panel:gone", widget: "panel" }
		]
		const surface = new ControlSurface({
			state: saved,
			bindings: [],
			panels: [{ key: "panel:dots", sourceId: "dots", label: "Dots", mount }],
			change: vi.fn()
		})
		const [hosted, missing] = surface.element.querySelectorAll<HTMLElement>(".cs-panel")
		expect(hosted.contains(gui)).toBe(true)
		expect(missing.textContent).toBe("This component is not in the chain.")
		expect((surface as any).visibleVisuals()).toEqual([])
		;(surface as any).rebuild()
		expect(unmount).toHaveBeenCalledTimes(1)
		expect(mount).toHaveBeenCalledTimes(2)
		surface.destroy()
		expect(unmount).toHaveBeenCalledTimes(2)
	})
	it("keeps musical targets at least 44 pixels with 11 pixel gaps when resized or zoomed", () => {
		for (const scale of [0.5, 1, 2, 3]) {
			for (const width of [280, 390, 700]) {
				const height = 46 + 200 / scale,
					rect = musicRect(width, height, scale),
					view = musicView(width, height, 12, 8, scale)
				expect(
					((rect.width + view.gap) / view.columns - view.gap) * scale
				).toBeGreaterThanOrEqual(43.999)
				expect(
					((rect.height + view.gap) / view.rows - view.gap) * scale
				).toBeGreaterThanOrEqual(43.999)
				expect(view.gap * scale).toBe(11)
			}
		}
		const control = createDomControl(
			bind("roll", createPianoRollControl({ id: "roll", label: "Roll" })),
			vi.fn()
		)
		const grid = control.element.querySelector<HTMLElement>('[role="grid"]')!
		const view = resizeMusicGrid(grid, 300, 260, 1)!
		expect(view.columns).toBeLessThan(8)
		expect(grid.querySelectorAll('[role="row"]:not([hidden])').length).toBe(view.rows)
		control.element
			.querySelector<HTMLButtonElement>('[aria-label="Next section of Roll"]')!
			.click()
		expect(view.column).toBe(view.columns)
		expect(grid.querySelector('[role="gridcell"]')!.hasAttribute("hidden")).toBe(true)
	})
	it("paginates all gadgets within bounded pages without overlaps", () => {
		const widgets = Array.from({ length: 75 }, (_, i) => ({
			span: (i % 3) + 1,
			height: 132 + i * 13,
			column: i % 7 === 0 ? 1 : undefined
		}))
		for (const width of [280, 390, 900, 1200]) {
			for (const height of [100, 300, 700]) {
				const layout = layoutWidgets(widgets, width, width, height)
				expect(layout.items).toHaveLength(widgets.length)
				expect(layout.pages).toBeGreaterThan(1)
				for (const [i, a] of layout.items.entries()) {
					expect(a.y + a.height).toBeLessThanOrEqual(height)
					expect(a.x + a.width).toBeLessThanOrEqual(width + 0.001)
					for (const b of layout.items.slice(i + 1).filter((b) => b.page === a.page)) {
						expect(
							a.x < b.x + b.width &&
								a.x + a.width > b.x &&
								a.y < b.y + b.height &&
								a.y + a.height > b.y
						).toBe(false)
					}
				}
			}
		}
	})
	it("fills sparse pages, balances hand zones, and distributes spare height without widening gaps", () => {
		expect(layoutWidgets([{}], 900, 900, 600).items[0]).toMatchObject({
			x: 0,
			y: 0,
			width: 900,
			height: 600
		})
		const pair = layoutWidgets([{}, {}], 900, 900, 600)
		expect(pair.items).toMatchObject([
			{ x: 0, y: 0, width: 438, height: 600 },
			{ x: 462, y: 0, width: 438, height: 600 }
		])
		const grid = layoutWidgets(
			Array.from({ length: 8 }, () => ({})),
			900,
			900,
			600
		)
		expect(grid.pages).toBe(1)
		expect(grid.height).toBe(600)
		for (const item of grid.items) {
			expect(item.height).toBeCloseTo((600 - 11) / 2)
		}
		expect(grid.items[4].y - grid.items[0].height).toBeCloseTo(11)
		expect(grid.items[3].x + grid.items[3].width).toBeCloseTo(900)
		expect(grid.items[7].y + grid.items[7].height).toBeCloseTo(600)
	})
	it("allows 44px simple gadgets and retains that physical minimum when zoomed", () => {
		for (const scale of [0.5, 1, 2]) {
			const gap = 11 / Math.min(1, scale)
			const height = 44 / scale
			const widgets = [
				"dial",
				"slider",
				"toggle",
				"pad",
				"text",
				"number",
				"color",
				"meter",
				"display"
			].map((widget) => ({ widget, height }))
			const layout = layoutWidgets(
				widgets,
				280 / scale,
				280,
				height * widgets.length + gap * (widgets.length - 1),
				scale
			)
			expect(layout.pages).toBe(1)
			for (const item of layout.items) {
				expect(item.height * scale).toBeCloseTo(44)
				expect(item.width * scale).toBeGreaterThanOrEqual(44)
			}
		}
	})
	it("compacts default sizes to fit more controls while respecting manually chosen sizes", () => {
		const widgets = Array.from({ length: 12 }, () => ({ widget: "dial", height: 172 }))
		expect(layoutWidgets(widgets, 900, 900, 500).pages).toBe(2)
		const compact = layoutWidgets(
			widgets.map((widget) => ({ ...widget, flexible: true })),
			900,
			900,
			500
		)
		expect(compact.pages).toBe(1)
		expect(compact.items.every((item) => item.height >= 132)).toBe(true)
		const fields = layoutWidgets(
			Array.from({ length: 6 }, () => ({ widget: "number", height: 100 })),
			390,
			390,
			340
		)
		expect(fields.pages).toBe(1)
		expect(fields.items.every((item) => item.height >= 100)).toBe(true)
	})
	it("fills masonry holes while preserving requested size proportions and scaled target gaps", () => {
		for (const scale of [0.5, 1, 2]) {
			const layout = layoutWidgets(
				[{ height: 300 }, { height: 132 }, { span: 2, height: 200 }],
				500,
				500,
				700,
				scale
			)
			expect(layout.pages).toBe(1)
			const [left, right, bottom] = layout.items
			expect(left.height).toBeCloseTo(right.height)
			expect(left.width + right.width + 11 / Math.min(1, scale)).toBeCloseTo(500)
			expect(bottom.width).toBe(500)
			expect(bottom.y - left.height).toBeCloseTo(11 / Math.min(1, scale))
			expect(bottom.y + bottom.height).toBeCloseTo(700)
			expect(left.height / bottom.height).toBeCloseTo(300 / 200)
		}
	})
	it("keeps a physical gap between all packed faces after filling irregular pages", () => {
		const widgets = Array.from({ length: 35 }, (_, i) => ({
			span: 1 + (i % 3),
			height: 132 + ((i * 71) % 400)
		}))
		for (const width of [280, 390, 900, 1200]) {
			for (const scale of [0.5, 1, 2]) {
				const layout = layoutWidgets(widgets, width, width, 700 / scale, scale)
				for (const [i, a] of layout.items.entries()) {
					for (const b of layout.items.slice(i + 1).filter((b) => b.page === a.page)) {
						const dx = Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width)
						const dy = Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height)
						expect(Math.hypot(dx, dy) * scale).toBeGreaterThanOrEqual(10.999)
					}
				}
				expect(layoutWidgets(widgets, width, width, 700 / scale, scale)).toEqual(layout)
			}
		}
	})
	it("adapts hand zones to visible width and keeps large gadgets inside their playing zone", () => {
		expect(playingLayout(300)).toMatchObject({ hands: 1, columns: 1, gutter: 0 })
		expect(playingLayout(390)).toMatchObject({ hands: 1, columns: 2 })
		expect(playingLayout(900)).toMatchObject({ hands: 2, columns: 4, gutter: 24 })
		expect(playingLayout(1200)).toMatchObject({ hands: 2, columns: 6 })
		expect(playingLayout(1100, 390)).toMatchObject({ hands: 1, columns: 2 })
		const layout = layoutWidgets(
			[
				{ span: 2, height: 280 },
				{ span: 2, height: 280 }
			],
			900
		)
		expect(layout.items[0].y).toBe(0)
		expect(layout.items[1].y).toBe(0)
		expect(layout.items[1].x - layout.items[0].width).toBeGreaterThanOrEqual(24)
	})
	it("packs holes and honours preferred columns without overlapping at any screen width", () => {
		const widgets = Array.from({ length: 75 }, (_, i) => ({
			span: 1 + (i % 3),
			height: 132 + ((i * 71) % 580),
			column: i % 7 === 0 ? i % 3 : undefined,
			rotation: (i % 4) * 90
		}))
		for (const width of [280, 390, 640, 760, 1200]) {
			const layout = layoutWidgets(widgets, width)
			for (const [i, a] of layout.items.entries()) {
				expect(a.x).toBeGreaterThanOrEqual(0)
				expect(a.x + a.width).toBeLessThanOrEqual(width + 0.001)
				expect(a.y + a.height).toBeLessThanOrEqual(layout.height)
				for (const b of layout.items.slice(i + 1)) {
					expect(
						a.x < b.x + b.width &&
							a.x + a.width > b.x &&
							a.y < b.y + b.height &&
							a.y + a.height > b.y
					).toBe(false)
				}
			}
			expect(layoutWidgets(widgets, width)).toEqual(layout)
		}
		const holes = layoutWidgets(
			[{ height: 300 }, { height: 132 }, { span: 2, height: 200 }, { height: 132 }],
			500
		)
		expect(holes.items[3]).toMatchObject({ y: 143, x: 250 })
		const pinned = layoutWidgets([{ column: 2 }, { column: 2 }], 640)
		expect(pinned.items[1].y).toBe(183)
	})
	it("automatically arranges related controls compactly and persists the chosen order", async () => {
		const widgets = Array.from({ length: 24 }, (_, i) => ({
			span: i % 4 === 0 ? 2 : 1,
			height: 132 + ((i * 71) % 300),
			sourceId: `source-${i % 3}`,
			group: i % 2 ? "Sound" : "Performance",
			widget: i % 4 === 0 ? "piano-roll" : "dial"
		}))
		const order = ergonomicOrder(widgets, 640)
		expect(
			layoutWidgets(
				order.map((index) => widgets[index]),
				640
			).height
		).toBeLessThanOrEqual(layoutWidgets(widgets, 640).height)
		expect([...order].sort((a, b) => a - b)).toEqual(widgets.map((_, i) => i))
		expect(ergonomicOrder(widgets, 640)).toEqual(order)
		const a = bind("a"),
			b = bind("b"),
			saved = state(),
			change = vi.fn()
		saved.widgets = [
			{ key: a.key, column: 2, height: 300 },
			{ key: b.key, column: 2 }
		]
		const surface = new ControlSurface({ state: saved, bindings: [a, b], change })
		views.push(surface)
		await settle()
		;[...surface.element.querySelectorAll<HTMLButtonElement>("button")]
			.find((button) => button.textContent === "Auto arrange")!
			.click()
		expect(saved.widgets.every((widget) => widget.column === undefined)).toBe(true)
		expect(saved.widgets.find((widget) => widget.key === a.key)!.height).toBe(300)
		expect(change).toHaveBeenCalled()
		expect(validSurfaces(JSON.parse(JSON.stringify([saved])))).toBe(true)
	})
	it("strums every crossed string on fast swipes in both directions", () => {
		const apply = vi.fn(),
			strum = new Strum(undefined, apply)
		strum.down(1, 0.5, 0.01, 0.25)
		strum.move(1, 0.5, 0.99, 0.8)
		expect(apply.mock.calls.map(([v]) => v[1])).toEqual([0, 1, 2, 3, 4, 5])
		strum.move(1, 0.5, 0.01, 0.6)
		expect(apply.mock.calls.slice(6).map(([v]) => v[1])).toEqual([4, 3, 2, 1, 0])
		expect(apply.mock.lastCall![0][3]).toBe(0.6)
		strum.up(1)
		expect(strum.contacts.size).toBe(0)
		strum.release()
		expect(apply.mock.lastCall).toEqual([[], true])
		expect(() =>
			validateValue(createStrumControl({ id: "s", label: "Strings" }), [1, 100, 64, 0.5])
		).toThrow()
	})
	it("edits musical grids with one Tab stop, announced cells and arrow navigation", () => {
		const d = createPianoRollControl({
			id: "notes",
			label: "Phrase",
			music: { steps: 4, notes: [64, 60] }
		})
		const apply = vi.fn(),
			control = createDomControl(bind("notes", d, d.defaultValue), apply)
		document.body.append(control.element)
		const grid = control.element.querySelector('[role="grid"]')!
		expect(grid.getAttribute("aria-rowcount")).toBe("2")
		expect(grid.getAttribute("aria-colcount")).toBe("4")
		const buttons = [...grid.querySelectorAll<HTMLButtonElement>("button")]
		expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1)
		buttons[0].click()
		expect(apply.mock.lastCall![0]).toEqual([1, 0, 0, 0, 0, 0, 0, 0])
		expect(buttons[0].getAttribute("aria-label")).toContain("E4, step 1, velocity 100 percent")
		buttons[0].dispatchEvent(
			new KeyboardEvent(EVENT_KEY_DOWN, { key: "ArrowDown", bubbles: true })
		)
		expect(document.activeElement).toBe(buttons[4])
		buttons[4].dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "+", bubbles: true }))
		expect(apply.mock.lastCall![0][4]).toBeCloseTo(0.1)
		control.update([1, 0, 0, 0, 0.5, 0, 0, 0])
		expect(document.activeElement).toBe(buttons[4])
		expect(buttons[4].getAttribute("aria-label")).toContain("50 percent")
		expect(() => validateValue(d, [1])).toThrow()
		control.element.remove()
	})
	it("announces guitar strings, frets and pitches, and supports rests", () => {
		const d = createGuitarTabControl({
				id: "tab",
				label: "Guitar",
				music: { steps: 2, tuning: [64, 59] }
			}),
			apply = vi.fn()
		const control = createDomControl(bind("tab", d, d.defaultValue), apply)
		const button = control.element.querySelector("button")!
		expect(button.getAttribute("aria-label")).toContain("String 1, E4, step 1, rest")
		button.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "3" }))
		expect(button.getAttribute("aria-label")).toContain("fret 3, G4")
		button.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "Delete" }))
		expect(apply.mock.lastCall![0]).toEqual([-1, -1, -1, -1])
		expect(() =>
			createGuitarTabControl({ id: "bad", label: "Bad", music: { steps: 100000 } })
		).toThrow()
	})
	it("keeps corner resize grips available and reflows neighbours during mouse dragging", async () => {
		const bindings = [bind("a"), bind("b"), bind("c")],
			saved = state(),
			change = vi.fn()
		saved.widgets = bindings.map(({ key }) => ({ key }))
		const surface = new ControlSurface({ state: saved, bindings, change })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		;[...surface.element.querySelectorAll<HTMLButtonElement>("button")]
			.find((button) => button.textContent === "Edit layout")!
			.click()
		const handle = surface.element.querySelector<HTMLButtonElement>(".cs-resize-handle")!
		handle.setPointerCapture = vi.fn()
		expect(handle.closest(".cs-widget-tools")).toBeNull()
		expect(handle.getAttribute("aria-label")).toBe("Resize a")
		const before = (surface as any).entries.map((entry: any) => ({ ...entry.visual }))
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_DOWN, {
				pointerId: 1,
				button: 0,
				clientX: 100,
				clientY: 100,
				bubbles: true
			})
		)
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_MOVE, {
				pointerId: 1,
				clientX: 440,
				clientY: 130,
				bubbles: true
			})
		)
		expect(saved.widgets[0]).toMatchObject({ span: 3, height: 202 })
		expect((surface as any).entries[0].visual.width).not.toBe(before[0].width)
		expect((surface as any).entries[1].visual.x).not.toBe(before[1].x)
		handle.dispatchEvent(new PointerEvent(EVENT_POINTER_UP, { pointerId: 1, bubbles: true }))
		expect(change).toHaveBeenCalledWith(saved)
	})
	it("allows resizing only while the external titlebar edit toggle is on", async () => {
		const toolbarHost = document.body.appendChild(document.createElement("header"))
		const binding = bind("a"),
			saved = state(),
			change = vi.fn()
		saved.widgets = [{ key: binding.key }]
		const surface = new ControlSurface({
			state: saved,
			bindings: [binding],
			toolbarHost,
			change
		})
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const toggle = toolbarHost.querySelector<HTMLButtonElement>("button[aria-pressed]")!
		expect(toggle.getAttribute("aria-pressed")).toBe("false")
		expect(surface.element.querySelector(".cs-resize-handle")).toBeNull()
		toggle.click()
		expect(toggle.getAttribute("aria-pressed")).toBe("true")
		const handle = surface.element.querySelector<HTMLButtonElement>(".cs-resize-handle")!
		handle.setPointerCapture = vi.fn()
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_DOWN, {
				pointerId: 7,
				button: 0,
				clientX: 100,
				clientY: 100,
				bubbles: true
			})
		)
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_MOVE, {
				pointerId: 7,
				clientX: 300,
				clientY: 130,
				bubbles: true
			})
		)
		expect(saved.widgets[0].height).toBe(202)
		toggle.click()
		expect(toggle.getAttribute("aria-pressed")).toBe("false")
		expect(surface.element.classList.contains("cs-editing")).toBe(false)
		expect(surface.element.querySelector(".cs-resize-handle")).toBeNull()
		expect(saved.widgets[0]).toEqual({ key: binding.key })
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_MOVE, { pointerId: 7, clientX: 400, clientY: 200 })
		)
		handle.dispatchEvent(new PointerEvent(EVENT_POINTER_UP, { pointerId: 7 }))
		handle.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "ArrowDown" }))
		handle.click()
		expect(saved.widgets[0]).toEqual({ key: binding.key })
		expect(change).not.toHaveBeenCalled()
		expect(document.querySelector("ag-dialog")).toBeNull()
	})
	it("restores automatic sizing when a resize drag is cancelled", async () => {
		const binding = bind("a"),
			saved = state(),
			change = vi.fn()
		saved.widgets = [{ key: binding.key }]
		const surface = new ControlSurface({ state: saved, bindings: [binding], change })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		;[...surface.element.querySelectorAll<HTMLButtonElement>("button")]
			.find((button) => button.textContent === "Edit layout")!
			.click()
		const handle = surface.element.querySelector<HTMLButtonElement>(".cs-resize-handle")!
		handle.setPointerCapture = vi.fn()
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_DOWN, {
				pointerId: 2,
				button: 0,
				clientX: 100,
				clientY: 100,
				bubbles: true
			})
		)
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_MOVE, {
				pointerId: 2,
				clientX: 300,
				clientY: 130,
				bubbles: true
			})
		)
		handle.dispatchEvent(
			new PointerEvent(EVENT_POINTER_CANCEL, { pointerId: 2, bubbles: true })
		)
		expect(saved.widgets[0]).toEqual({ key: binding.key })
		expect(change).not.toHaveBeenCalled()
	})
	it("saves independent sizes, rotation and keyboard sorting without losing focus", async () => {
		const a = bind("a"),
			b = bind("b"),
			saved = state(),
			change = vi.fn()
		saved.widgets = [{ key: a.key }, { key: b.key }]
		const surface = new ControlSurface({ state: saved, bindings: [a, b], change })
		document.body.append(surface.element)
		views.push(surface)
		await settle()
		const button = (name: string) =>
			[...surface.element.querySelectorAll<HTMLButtonElement>("button")].find(
				(b) => b.getAttribute("aria-label") === name
			)!
		;[...surface.element.querySelectorAll<HTMLButtonElement>("button")]
			.find((b) => b.textContent === "Edit layout")!
			.click()
		button("Resize a").dispatchEvent(
			new KeyboardEvent(EVENT_KEY_DOWN, { key: "ArrowRight", bubbles: true })
		)
		button("Resize a").dispatchEvent(
			new KeyboardEvent(EVENT_KEY_DOWN, { key: "ArrowDown", bubbles: true })
		)
		expect(saved.widgets[0]).toMatchObject({ span: 2, height: 196 })
		button("a options").click()
		button("Rotate a").click()
		expect(saved.widgets[0].rotation).toBe(90)
		expect(surface.element.querySelector<HTMLElement>(".cs-widget")!.style.transform).toBe(
			"rotate(90deg)"
		)
		button("a options").click()
		button("Move later a").click()
		expect(saved.widgets.map((w) => w.key)).toEqual([b.key, a.key])
		expect(document.activeElement).toBe(button("a options"))
		expect(change).toHaveBeenCalled()
		expect(validSurfaces([saved])).toBe(true)
		saved.widgets[1].span = 6
		expect(validSurfaces([saved])).toBe(true)
		saved.widgets[1].span = 7
		expect(validSurfaces([saved])).toBe(false)
		saved.widgets[1].span = 2
		saved.widgets[1].height = Infinity
		expect(validSurfaces([saved])).toBe(false)
		const layout = layoutWidgets(
			[{ height: 250 }, { height: 400 }, { height: 132 }, { height: 200 }],
			640
		)
		expect(layout.items[3].y).toBe(0)
	})
	it("maps rotated surface hits back to gadget coordinates", async () => {
		const slider = bind("slide", { widget: "slider" }),
			saved = state()
		saved.widgets = [{ key: slider.key, rotation: 90, height: 300 }]
		const surface = new ControlSurface({ state: saved, bindings: [slider], change: vi.fn() })
		views.push(surface)
		await settle()
		const v = (surface as any).entries[0].visual
		const localX = v.x + v.width * 0.8,
			localY = v.y + v.height / 2
		const world = widgetPoint(localX, localY, { ...v, rotation: -90 })
		expect(surface.pointerDown(31, world.x, world.y)).toBe(true)
		surface.pointerUp(31)
		await settle()
		expect(slider.value).toBeGreaterThan(0.8)
	})
	it("anchors relative notes to the first touch, preserves it after lift and resets for the next gesture", () => {
		const apply = vi.fn(),
			keys = new RelativeKeys(undefined, apply)
		keys.width = 480
		keys.height = 240
		keys.down(1, 0.3, 0.4, 0.25)
		keys.down(2, 0.5, 0.2, 0.75)
		expect(keys.contacts.get(1)!.note).toBe(60)
		expect(keys.contacts.get(2)!.note).toBe(67)
		expect(keys.contacts.get(2)!.pressure).toBe(0.75)
		keys.up(1)
		expect(keys.anchor).toEqual({ x: 0.3, y: 0.4 })
		keys.move(2, 0.6, 0.2, 0.5)
		expect(keys.contacts.get(2)!.note).toBe(68)
		keys.release()
		expect(apply.mock.lastCall).toEqual([[], true])
		keys.down(3, 0.8, 0.8, 1)
		expect(keys.contacts.get(3)!.note).toBe(60)
		expect(keys.anchor).toEqual({ x: 0.8, y: 0.8 })
		expect(
			validateValue(
				createRelativeKeysControl({ id: "r", label: "Relative" }),
				apply.mock.lastCall![0]
			)
		).toEqual(apply.mock.lastCall![0])
	})
	it("releases relative voices on blur and preserves quick note edges through asynchronous bindings", async () => {
		const relative = bind("r", createRelativeKeysControl({ id: "r", label: "Relative" }), []),
			saved = state()
		saved.widgets = [{ key: relative.key }]
		let finish!: () => void
		relative.write.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve
				})
		)
		const surface = new ControlSurface({ state: saved, bindings: [relative], change: vi.fn() })
		views.push(surface)
		await settle()
		expect(surface.pointerDown(1, 80, 80, false, 0.5)).toBe(true)
		window.dispatchEvent(new Event(EVENT_BLUR))
		finish()
		await settle()
		expect(relative.write.mock.calls.map(([value]) => value)).toHaveLength(2)
		expect(relative.write.mock.lastCall![0]).toEqual([])
	})
	it("plays buttons, toggles and pads from hardware triggers with click feedback", async () => {
		const go = bind("go", { widget: "button", defaultValue: 1 }),
			loop = bind("loop", { widget: "toggle" }, false),
			hit = bind("hit", { widget: "pad" }, 0),
			level = bind("level"),
			saved = state()
		saved.widgets = [go, loop, hit, level].map(({ key }) => ({ key }))
		const surface = new ControlSurface({
			state: saved,
			bindings: [go, loop, hit, level],
			change: vi.fn()
		})
		views.push(surface)
		await settle()
		expect(surface.trigger(go.key, true)).toBe(true)
		expect(surface.trigger(loop.key, true)).toBe(true)
		expect(surface.trigger(hit.key, true)).toBe(true)
		await settle()
		expect(go.write).toHaveBeenLastCalledWith(1)
		expect(loop.write).toHaveBeenLastCalledWith(true)
		expect(hit.write).toHaveBeenLastCalledWith(1)
		const entry = (surface as any).entries.find((e: any) => e.config.key === go.key)
		expect(entry.visual.triggeredAt).toBeGreaterThan(0)
		surface.trigger(hit.key, false)
		surface.trigger(go.key, false)
		await settle()
		expect(hit.write).toHaveBeenLastCalledWith(0)
		expect(go.write).toHaveBeenCalledTimes(1)
		expect(surface.trigger(level.key, true)).toBe(false)
		expect(surface.trigger("missing", true)).toBe(false)
	})
	it("learns and clears a gadget trigger in edit mode", async () => {
		const go = bind("go", { widget: "button" }),
			saved = state(),
			change = vi.fn()
		saved.widgets = [{ key: go.key }]
		const learnTrigger = vi.fn(async () => ({ key: "1" }))
		const surface = new ControlSurface({
			state: saved,
			bindings: [go],
			change,
			editing: true,
			learnTrigger
		})
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")]
		buttons()
			.find((b) => b.getAttribute("aria-label") === "Trigger go")!
			.click()
		await dialogTask()
		buttons()
			.find((b) => b.textContent === "Learn")!
			.click()
		await settle()
		expect(saved.widgets[0].trigger).toEqual({ key: "1" })
		expect(change).toHaveBeenCalled()
		expect(openPanel().querySelector("[role=status]")!.textContent).toBe("Key 1")
		buttons()
			.find((b) => b.textContent === "Clear")!
			.click()
		expect(saved.widgets[0].trigger).toBeUndefined()
	})
	it("learns the CCs a dial or XY pad follows and moves them from any input", async () => {
		const level = bind("level", { min: 0, max: 10 }),
			x = bind("x"),
			y = bind("y"),
			saved = state()
		saved.widgets = [{ key: level.key }, { key: x.key, yKey: y.key, widget: "xy" }]
		let cc = 16
		const learnTrigger = vi.fn(async () => ({
			midi: { type: "cc" as const, number: cc++, channel: 0 }
		}))
		const surface = new ControlSurface({
			state: saved,
			bindings: [level, x, y],
			change: vi.fn(),
			editing: true,
			learnTrigger
		})
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")]
		const learn = async (label: string) => {
			buttons()
				.find((b) => b.textContent === label)!
				.click()
			await settle()
		}
		buttons()
			.find((b) => b.getAttribute("aria-label") === "Control level")!
			.click()
		await dialogTask()
		await learn("Learn")
		expect(learnTrigger).toHaveBeenLastCalledWith(expect.any(AbortSignal), "cc")
		expect(saved.widgets[0].trigger).toEqual({
			midi: { type: "cc", number: 16, channel: 0 }
		})
		closeDialog(document.querySelector<HTMLElement>(".cs-trigger-dialog")!)
		buttons()
			.find((b) => b.getAttribute("aria-label") === "Control x / y")!
			.click()
		await dialogTask()
		await learn("Learn X")
		await learn("Learn Y")
		expect(saved.widgets[1].trigger?.midi?.number).toBe(17)
		expect(saved.widgets[1].yTrigger?.midi?.number).toBe(18)
		expect(openPanel().querySelector("[role=status]")!.textContent).toBe(
			"X: MIDI CC 17 · Y: MIDI CC 18"
		)
		closeDialog(document.querySelector<HTMLElement>(".cs-trigger-dialog")!)
		await settle()
		expect(surface.follow(level.key, "x", 0.5)).toBe(true)
		expect(surface.follow(x.key, "y", 1)).toBe(true)
		expect(surface.follow("missing", "x", 1)).toBe(false)
		await settle()
		expect(level.write).toHaveBeenLastCalledWith(5)
		expect(y.write).toHaveBeenLastCalledWith(1)
	})
	it("keeps natural gadget sizes inside a zoomable host so zoom cannot grow the node", async () => {
		const binding = bind("a"),
			saved = state()
		saved.widgets = [{ key: binding.key }]
		const surface = new ControlSurface({
			state: saved,
			bindings: [binding],
			change: vi.fn(),
			fitHeight: false
		})
		views.push(surface)
		document.body.append(surface.element)
		const stage = surface.element.querySelector<HTMLElement>(".cs-stage")!
		const heights = [1, 0.25, 0.05].map((zoom) => {
			stage.getBoundingClientRect = () =>
				({ left: 0, top: 2000, width: 640 * zoom, height: 100, bottom: 2100 }) as DOMRect
			;(surface as any).layout()
			return [(surface as any).entries[0].visual.height, (surface as any).height]
		})
		expect(heights[1]).toEqual(heights[0])
		expect(heights[2]).toEqual(heights[0])
		expect(heights[0][1]).toBeGreaterThan(1)
		expect((surface as any).pageCount).toBe(1)
	})
	it("does not stretch gadgets to the whole window before the surface is attached", async () => {
		const binding = bind("a"),
			saved = state()
		saved.widgets = [{ key: binding.key }]
		const surface = new ControlSurface({ state: saved, bindings: [binding], change: vi.fn() })
		views.push(surface)
		await settle()
		expect((surface as any).entries[0].visual.height).toBeLessThan(innerHeight - 100)
		expect((surface as any).layoutViewportHeight).toBe(-1)
		document.body.append(surface.element)
		// The next frame measures the attached stage before anything is drawn.
		vi.mocked(requestAnimationFrame).mock.lastCall![0](16)
		expect((surface as any).layoutViewportHeight).toBe(innerHeight)
	})
	it("moves focus out of text fields when a gadget is played so note keys keep working", async () => {
		const relative = bind("r", createRelativeKeysControl({ id: "r", label: "Relative" }), []),
			saved = state()
		saved.widgets = [{ key: relative.key }]
		const surface = new ControlSurface({ state: saved, bindings: [relative], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const stage = surface.element.querySelector<HTMLElement>(".cs-stage")!
		stage.setPointerCapture = vi.fn()
		stage.getBoundingClientRect = () =>
			({ left: 0, top: 0, width: 640, height: (surface as any).height }) as DOMRect
		surface.element.querySelector<HTMLInputElement>(".cs-title")!.focus()
		stage.dispatchEvent(
			new PointerEvent(EVENT_POINTER_DOWN, {
				pointerId: 1,
				button: 0,
				clientX: 80,
				clientY: 80,
				bubbles: true,
				cancelable: true
			})
		)
		expect(document.activeElement).toBe(surface.element.querySelector(".cs-viewport"))
		stage.dispatchEvent(new PointerEvent(EVENT_POINTER_UP, { pointerId: 1, bubbles: true }))
	})
	it("keeps the colour key at the very bottom and reserves its space without a hand-layout description", async () => {
		const binding = bind("a"),
			saved = state()
		saved.widgets = [{ key: binding.key }]
		const surface = new ControlSurface({ state: saved, bindings: [binding], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const key = surface.element.querySelector<HTMLElement>(".cs-source-key")!
		expect(surface.element.lastElementChild).toBe(key)
		expect(key.getAttribute("aria-label")).toBe("Control sources")
		expect(key.textContent).toBe("Synth")
		expect(surface.element.querySelector(".cs-play-guide")).toBeNull()
		;(surface as any).layout()
		const before = (surface as any).pageHeight
		vi.spyOn(key, "getBoundingClientRect").mockReturnValue({ height: 40 } as DOMRect)
		;(surface as any).layout()
		expect((surface as any).pageHeight).toBeCloseTo(before - 48)
	})
	it("keeps source themes stable across surfaces and separates identically named components", async () => {
		const a = { ...bind("a"), sourceId: "synth-one" },
			b = { ...bind("b"), sourceId: "synth-one" },
			c = { ...bind("c"), sourceId: "synth-two" }
		const make = (bindings: ControlBinding[]) => {
			const saved = state()
			saved.widgets = bindings.map(({ key }) => ({ key }))
			const surface = new ControlSurface({ state: saved, bindings, change: vi.fn() })
			views.push(surface)
			return surface
		}
		const first = make([a, b, c]),
			second = make([c, { ...a, sourceLabel: "Renamed" }])
		await settle()
		const panels = [...first.element.querySelectorAll<HTMLElement>(".cs-widget")]
		const colour = (element: HTMLElement) => element.style.getPropertyValue("--cs-source")
		expect(colour(panels[0])).toBe(colour(panels[1]))
		expect(colour(panels[0])).not.toBe(colour(panels[2]))
		expect(colour(second.element.querySelectorAll<HTMLElement>(".cs-widget")[1])).toBe(
			colour(panels[0])
		)
		expect(panels[0].getAttribute("aria-label")).toBe("Synth: a")
		expect(sourceTheme("synth-one")).toEqual(sourceTheme("synth-one"))
	})
	it("creates reusable procedural dial descriptors without user-facing configuration", () => {
		expect(createPanControl({ id: "pan", label: "Pan" })).toMatchObject({
			widget: "dial",
			min: -1,
			max: 1,
			defaultValue: 0,
			dial: { mode: "pan", centerDetent: true }
		})
		expect(createPanControl({ id: "balance", label: "Balance", min: 0, max: 1 })).toMatchObject(
			{ defaultValue: 0.5 }
		)
		expect(createRotationControl({ id: "heading", label: "Heading" })).toMatchObject({
			min: 0,
			max: 360,
			unit: "°",
			dial: { mode: "rotation", input: "angular" }
		})
		expect(
			createRotationControl({ id: "phase", label: "Phase", min: 0, max: 1 }).step
		).toBeCloseTo(1 / 360)
		expect(
			createDialControl({
				id: "arc",
				label: "Arc",
				dial: { startAngle: 45, sweepAngle: 120, ticks: 12 }
			}).dial
		).toMatchObject({ startAngle: 45, sweepAngle: 120, ticks: 12 })
		expect(() => createDialControl({ id: "bad", label: "Bad", dial: { ticks: 5000 } })).toThrow(
			RangeError
		)
	})
	it("validates saved dial options and resolves pan and rotation presets", () => {
		expect(dialOptions({ mode: "pan" })).toMatchObject({
			startAngle: -90,
			sweepAngle: 180,
			centerDetent: true
		})
		expect(dialOptions({ mode: "rotation" })).toMatchObject({
			sweepAngle: 360,
			input: "angular"
		})
		expect(dialPosition(0.508, dialOptions({ mode: "pan" }))).toBe(0.5)
		expect(dialPosition(1.1, dialOptions({ mode: "rotation" }))).toBeCloseTo(0.1)
		const saved = state()
		saved.widgets = [{ key: "pan", widget: "dial", dial: { mode: "pan", ticks: 12 } }]
		expect(validSurfaces([saved])).toBe(true)
		saved.widgets[0].dial!.sweepAngle = 0
		expect(validSurfaces([saved])).toBe(false)
		saved.widgets[0].dial = { ticks: 50000 }
		expect(validSurfaces([saved])).toBe(false)
	})
	it("maps a pan dial to its existing bipolar parameter range and snaps to center", async () => {
		const pan = bind("pan", { min: -1, max: 1 }, -0.2),
			saved = state()
		saved.widgets = [{ key: pan.key, dial: { mode: "pan" } }]
		const surface = new ControlSurface({ state: saved, bindings: [pan], change: vi.fn() })
		views.push(surface)
		await settle()
		surface.pointerDown(1, 100, 100)
		surface.pointerMove(1, 100, 84.8)
		surface.pointerUp(1)
		await settle()
		expect(pan.value).toBe(0)
	})
	it("unwraps circular drag angles across the seam and wraps rotational values", async () => {
		const rotation = bind("heading", { min: 0, max: 360 }, 356.4),
			saved = state()
		saved.widgets = [{ key: rotation.key, dial: { mode: "rotation" } }]
		const surface = new ControlSurface({ state: saved, bindings: [rotation], change: vi.fn() })
		views.push(surface)
		await settle()
		const visual = (
			surface as unknown as {
				entries: { visual: { x: number; y: number; width: number; height: number } }[]
			}
		).entries[0].visual
		const cx = visual.x + visual.width / 2,
			cy = visual.y + 48 + (visual.height - 76) / 2
		const point = (angle: number) => [cx + Math.sin(angle) * 35, cy - Math.cos(angle) * 35]
		const start = point(3),
			end = point(-3)
		surface.pointerDown(1, start[0], start[1])
		surface.pointerMove(1, end[0], end[1])
		surface.pointerUp(1)
		await settle()
		expect(rotation.value).toBeCloseTo(12.6253229)
	})
	it("wraps rotation dials using keyboard arrows", async () => {
		const rotation = bind(
				"heading",
				{ min: 0, max: 360, step: 1, dial: { mode: "rotation" } },
				359
			),
			saved = state()
		saved.widgets = [{ key: rotation.key }]
		const surface = new ControlSurface({ state: saved, bindings: [rotation], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const input = surface.element.querySelector<HTMLInputElement>(".cs-dial input")!
		input.value = "359"
		input.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "ArrowRight" }))
		await settle()
		expect(rotation.value).toBe(0)
		input.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "ArrowLeft" }))
		await settle()
		expect(rotation.value).toBe(359)
	})
	it("keeps a dial selected after dragging and while its keyboard control is focused", async () => {
		const dial = bind("cutoff"),
			saved = state()
		saved.widgets = [{ key: dial.key }]
		const surface = new ControlSurface({ state: saved, bindings: [dial], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const entry = (
			surface as unknown as {
				entries: { element: HTMLElement; visual: { focused?: boolean } }[]
			}
		).entries[0]
		surface.pointerDown(1, 90, 90)
		surface.pointerUp(1)
		expect(entry.visual.focused).toBe(true)
		entry.element.querySelector("input")!.focus()
		expect(entry.visual.focused).toBe(true)
		const other = document.createElement("button")
		document.body.append(other)
		other.focus()
		expect(entry.visual.focused).toBe(false)
	})
	it("edits the title and opens control settings from the external title bar", async () => {
		const toolbarHost = document.body.appendChild(document.createElement("header"))
		const saved = state(),
			change = vi.fn(),
			addControls = vi.fn()
		const surface = new ControlSurface({
			state: saved,
			bindings: [],
			change,
			toolbarHost,
			addControls: [{ label: "Add Synth controls…", action: addControls }],
			menuActions: () => [
				{ label: "Open another surface", action: vi.fn() },
				{ label: "Remove control surface", editOnly: true, action: vi.fn() }
			]
		})
		views.push(surface)
		const name = toolbarHost.querySelector<HTMLInputElement>(".cs-title")!
		expect(name.hidden).toBe(false)
		expect(name.readOnly).toBe(true)
		expect(toolbarHost.querySelector(".cs-toolbar")!.firstElementChild).toBe(name)
		const findButton = (text: string) =>
			[...toolbarHost.querySelectorAll<HTMLButtonElement>("button")].find(
				(button) => button.textContent === text
			)!
		const edit = toolbarHost.querySelector<HTMLButtonElement>(".cs-edit-toggle")!
		const add = findButton("Add")
		const arrange = findButton("Auto arrange")
		const vr = findButton("Enter VR")
		expect(add.hidden).toBe(true)
		expect(arrange.hidden).toBe(true)
		expect(vr.hidden).toBe(true)
		expect(edit.textContent).toBe("Edit layout")
		expect(
			toolbarHost
				.querySelector(".cs-toolbar")!
				.lastElementChild!.classList.contains("cs-settings")
		).toBe(true)
		edit.click()
		expect(surface.isEditing).toBe(true)
		expect(name.readOnly).toBe(false)
		expect(add.hidden).toBe(false)
		expect(arrange.hidden).toBe(false)
		expect(edit.textContent).toBe("Done")
		expect(edit.classList.contains("cs-primary-action")).toBe(true)
		name.value = "  My performance  "
		name.dispatchEvent(new Event("change"))
		expect(saved.name).toBe("My performance")
		expect(change).toHaveBeenCalledWith(saved)
		name.value = "   "
		name.dispatchEvent(new Event("change"))
		expect(name.value).toBe("My performance")
		const settings = toolbarHost.querySelector<HTMLButtonElement>(
			'[aria-label="Surface settings"]'
		)!
		const menu = toolbarHost.querySelector<HTMLElement>(".cs-settings-menu")!
		expect(menu.hidden).toBe(true)
		settings.click()
		expect(menu.hidden).toBe(false)
		expect(menu.querySelector("ag-select.cs-theme-setting ui-select")).not.toBeNull()
		expect(menu.textContent).not.toContain("Add Synth")
		expect(menu.textContent).toContain("Remove control surface")
		settings.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "Escape", bubbles: true }))
		add.click()
		await dialogTask()
		expect(isDialogOpen(document.querySelector<HTMLElement>(".cs-add-dialog")!)).toBe(true)
		const chooser = openPanel()
		expect(chooser.getAttribute("aria-labelledby")).toBe(
			chooser.querySelector("ui-dialog-title")!.id
		)
		Array.from(chooser.querySelectorAll<HTMLButtonElement>("button"))
			.find((button) => button.textContent === "Add Synth controls…")!
			.click()
		expect(addControls).toHaveBeenCalledOnce()
		expect(menu.hidden).toBe(true)
		edit.click()
		expect(add.hidden).toBe(true)
		expect(arrange.hidden).toBe(true)
		expect(name.readOnly).toBe(true)
		expect(edit.textContent).toBe("Edit layout")
		settings.click()
		expect(menu.querySelector("ag-select.cs-theme-setting ui-select")).not.toBeNull()
		expect(menu.textContent).not.toContain("Remove control surface")
		expect(menu.textContent).toContain("Open another surface")
		settings.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "Escape", bubbles: true }))
		expect(menu.hidden).toBe(true)
		surface.destroy()
		expect(toolbarHost.children).toHaveLength(0)
	})
	it("only shows Enter VR when WebXR with WebGPU immersive-vr is supported", async () => {
		const saved = state()
		const originalXR = (navigator as unknown as { xr?: unknown }).xr
		const originalBinding = (globalThis as unknown as { XRGPUBinding?: unknown }).XRGPUBinding
		try {
			Object.defineProperty(navigator, "xr", {
				value: { isSessionSupported: vi.fn().mockResolvedValue(true) },
				configurable: true
			})
			;(globalThis as unknown as { XRGPUBinding?: unknown }).XRGPUBinding = function () {}
			const surface = new ControlSurface({ state: saved, bindings: [], change: vi.fn() })
			views.push(surface)
			await settle()
			const vr = [...surface.element.querySelectorAll<HTMLButtonElement>("button")].find(
				(button) => button.textContent === "Enter VR"
			)!
			expect(vr.hidden).toBe(false)
			const edit = surface.element.querySelector<HTMLButtonElement>(".cs-edit-toggle")!
			edit.click()
			expect(vr.hidden).toBe(true)
			edit.click()
			expect(vr.hidden).toBe(false)
		} finally {
			Object.defineProperty(navigator, "xr", { value: originalXR, configurable: true })
			;(globalThis as unknown as { XRGPUBinding?: unknown }).XRGPUBinding = originalBinding
		}
	})
	it("starts dial gestures throughout the whole panel and keeps dragging outside its bounds", async () => {
		const dial = bind("cutoff"),
			saved = state()
		saved.widgets = [{ key: dial.key }]
		const surface = new ControlSurface({ state: saved, bindings: [dial], change: vi.fn() })
		views.push(surface)
		await settle()
		const { x, y, width, height } = (
			surface as unknown as {
				entries: { visual: { x: number; y: number; width: number; height: number } }[]
			}
		).entries[0].visual
		const corners = [
			[x + 2, y + 2],
			[x + width - 2, y + 2],
			[x + 2, y + height - 2],
			[x + width - 2, y + height - 2]
		]
		for (const [index, [px, py]] of corners.entries()) {
			expect(surface.pointerDown(index, px, py)).toBe(true)
			surface.pointerMove(index, px, py - 16)
			surface.pointerUp(index)
			await settle()
			expect(dial.value).toBeCloseTo(0.5 + (index + 1) * 0.1)
		}
		expect(surface.pointerDown(10, x - 1, y + 10)).toBe(false)
		expect(surface.pointerDown(11, x + width + 3, y + 10)).toBe(false)
	})
	it("draws the latest dial value while coalescing a high-rate pointer burst into one engine write", async () => {
		const dial = bind("cutoff"),
			saved = state()
		saved.widgets = [{ key: dial.key }]
		const surface = new ControlSurface({ state: saved, bindings: [dial], change: vi.fn() })
		views.push(surface)
		await settle()
		surface.pointerDown(1, 90, 100)
		for (let i = 0; i < 100; i++) {
			surface.pointerMove(1, 90, 100 - i / 2)
		}
		expect(dial.write).not.toHaveBeenCalled()
		const entry = (surface as unknown as { entries: { visual: { value: number } }[] })
			.entries[0]
		expect(entry.visual.value).toBeGreaterThan(0.8)
		await settle()
		expect(dial.write).toHaveBeenCalledTimes(1)
		expect(dial.value).toBe(entry.visual.value)
	})
	it("uses real pressure, ignores the unsupported-pressure sentinel, and clamps contact values", () => {
		expect(contactPressure(0.5, "mouse")).toBeUndefined()
		expect(contactPressure(0.5, "touch")).toBeUndefined()
		expect(contactPressure(0.25, "touch")).toBe(0.25)
		expect(contactPressure(0.5, "touch", true)).toBe(0.5)
		expect(contactPressure(0.5, "pen")).toBe(0.5)
		expect(contactPressure(2, "pen")).toBe(1)
	})
	it("tracks pad pressure independently and releases the final finger without leaving a held value", async () => {
		const a = bind("kick", { widget: "pad" }, 0),
			b = bind("snare", { widget: "pad" }, 0),
			saved = state()
		saved.widgets = [a, b].map((binding) => ({ key: binding.key }))
		const surface = new ControlSurface({ state: saved, bindings: [a, b], change: vi.fn() })
		views.push(surface)
		await settle()
		surface.pointerDown(1, 90, 90, false, 0.25)
		const second = (surface as any).entries[1].visual
		surface.pointerDown(2, second.x + second.width / 2, second.y + 90, false, 0.8)
		await settle()
		expect(a.value).toBe(0.25)
		expect(b.value).toBe(0.8)
		surface.pointerMove(1, 90, 90, false, 0.6)
		surface.pointerDown(3, 90, 90, false, 0.9)
		await settle()
		surface.pointerUp(3)
		await settle()
		expect(a.value).toBe(0.6)
		surface.pointerUp(1)
		await settle()
		expect(a.value).toBe(0)
		expect(b.value).toBe(0.8)
		window.dispatchEvent(new Event(EVENT_BLUR))
		await settle()
		expect(b.value).toBe(0)
	})
	it("preserves quick pad hits and their releases while an asynchronous write is pending", async () => {
		const pad = bind("hit", { widget: "pad" }, 0),
			saved = state()
		let complete!: () => void
		pad.write.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					complete = resolve
				})
		)
		saved.widgets = [{ key: pad.key }]
		const surface = new ControlSurface({ state: saved, bindings: [pad], change: vi.fn() })
		views.push(surface)
		await settle()
		surface.pointerDown(1, 90, 90, false, 0.3)
		surface.pointerMove(1, 90, 90, false, 0.7)
		surface.pointerUp(1)
		surface.pointerDown(2, 90, 90, false, 0.8)
		surface.pointerUp(2)
		complete()
		await settle()
		expect(pad.write.mock.calls.map(([value]) => value)).toEqual([0.3, 0, 0.8, 0])
	})
	it("supports momentary pad keys, ignores key repeat, and releases on focus loss", async () => {
		const pad = bind("hit", { widget: "pad" }, 0),
			saved = state()
		saved.widgets = [{ key: pad.key }]
		const surface = new ControlSurface({ state: saved, bindings: [pad], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const button = surface.element.querySelector<HTMLButtonElement>(".cs-pad button")!
		button.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: " " }))
		button.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: " ", repeat: true }))
		await settle()
		expect(pad.value).toBe(1)
		expect(pad.write).toHaveBeenCalledTimes(1)
		button.dispatchEvent(new KeyboardEvent(EVENT_KEY_UP, { key: " " }))
		await settle()
		expect(pad.value).toBe(0)
		button.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "Enter" }))
		button.dispatchEvent(new Event(EVENT_BLUR))
		await settle()
		expect(pad.value).toBe(0)
	})
	it("sends pad release after an in-flight write when the surface is destroyed", async () => {
		const pad = bind("hit", { widget: "pad" }, 0),
			saved = state()
		let complete!: () => void
		pad.write.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					complete = resolve
				})
		)
		saved.widgets = [{ key: pad.key }]
		const surface = new ControlSurface({ state: saved, bindings: [pad], change: vi.fn() })
		await settle()
		surface.pointerDown(1, 90, 90, false, 0.5)
		surface.destroy()
		complete()
		await settle()
		expect(pad.write.mock.calls.map(([value]) => value)).toEqual([0.5, 0])
	})
	it("does not lose repeated trigger actions while an earlier write is pending", async () => {
		const trigger = bind("fill", { widget: "button" }, 0),
			saved = state()
		saved.widgets = [{ key: trigger.key }]
		const surface = new ControlSurface({ state: saved, bindings: [trigger], change: vi.fn() })
		views.push(surface)
		await settle()
		for (let id = 1; id <= 3; id++) {
			surface.pointerDown(id, 90, 90)
			surface.pointerUp(id)
		}
		await settle()
		expect(trigger.write).toHaveBeenCalledTimes(3)
	})
	it("supports concurrent pointers on different controls, cancellation, and typed radio choices", async () => {
		const a = bind("cutoff"),
			b = bind("density", { widget: "slider" }),
			radio = bind(
				"wave",
				{
					widget: "radio",
					choices: [
						{ label: "Saw", value: 0 },
						{ label: "Square", value: 1 }
					]
				},
				0
			)
		const saved = state()
		saved.widgets = [a, b, radio].map((binding) => ({ key: binding.key }))
		const surface = new ControlSurface({
			state: saved,
			bindings: [a, b, radio],
			change: vi.fn()
		})
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		expect(surface.pointerDown(1, 100, 90)).toBe(true)
		surface.pointerMove(1, 100, 58)
		const second = (surface as any).entries[1].visual,
			third = (surface as any).entries[2].visual
		expect(surface.pointerDown(2, second.x + second.width / 2, second.y + 90)).toBe(true)
		surface.pointerMove(2, second.x + second.width * 0.9, second.y + 90)
		surface.pointerUp(1)
		surface.pointerUp(2)
		await settle()
		expect(a.value).toBeGreaterThan(0.5)
		expect(b.value).toBeGreaterThan(0.5)
		const calls = a.write.mock.calls.length
		surface.pointerMove(1, 100, 50)
		await settle()
		expect(a.write).toHaveBeenCalledTimes(calls)
		surface.pointerDown(3, third.x + third.width * 0.9, third.y + 90)
		surface.pointerUp(3)
		await settle()
		expect(radio.value).toBe(1)
	})
	it("keeps saved unavailable controls visible and provides semantic controls when WebGPU fails", async () => {
		const saved = state()
		saved.widgets = [{ key: "missing" }]
		const surface = new ControlSurface({ state: saved, bindings: [], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		expect(surface.element.textContent).toContain("Unavailable control")
		expect(surface.element.textContent).toContain("No test GPU")
		expect(saved.widgets).toEqual([{ key: "missing" }])
	})
	it("creates a cross-component XY pad and writes both mapped parameters", async () => {
		const a = bind("cutoff", { min: 20, max: 20000, scale: "log" }, 200),
			b = bind("density")
		const saved = state()
		saved.widgets = [{ key: a.key, yKey: b.key, widget: "xy", span: 2 }]
		const surface = new ControlSurface({ state: saved, bindings: [a, b], change: vi.fn() })
		views.push(surface)
		document.body.append(surface.element)
		await settle()
		const visual = (surface as any).entries[0].visual
		surface.pointerDown(4, visual.x + visual.width * 0.8, visual.y + 40)
		surface.pointerUp(4)
		await settle()
		expect(a.value).toBeGreaterThan(1000)
		expect(b.value).toBeGreaterThan(0.5)
	})
})

describe("TouchOSC-style gadget properties", () => {
	const entryOf = (surface: ControlSurface, key: string) =>
		(surface as any).entries.find((e: any) => e.config.key === key)
	const buttonNamed = (root: ParentNode, name: string) =>
		[...root.querySelectorAll<HTMLButtonElement>("button")].find(
			(b) => b.getAttribute("aria-label") === name || b.textContent === name
		)!
	it("validates per-gadget name, colour, behaviour, steps and lock", () => {
		const saved = state()
		saved.widgets = [
			{
				key: "a",
				label: "Cutoff",
				color: "#ff453a",
				momentary: true,
				response: "relative",
				steps: 5,
				locked: true
			}
		]
		expect(validSurfaces([saved])).toBe(true)
		for (const invalid of [
			{ color: "red" },
			{ steps: 1 },
			{ steps: 49 },
			{ response: "sideways" },
			{ label: "x".repeat(61) },
			{ locked: "yes" }
		]) {
			expect(validSurfaces([{ ...saved, widgets: [{ key: "a", ...invalid }] }])).toBe(false)
		}
	})
	it("renames, recolours and snaps a gadget without changing its control", async () => {
		const level = bind("level", { widget: "slider" }),
			saved = state()
		saved.widgets = [{ key: level.key, label: "Drive", color: "#30d158", steps: 5 }]
		const surface = new ControlSurface({ state: saved, bindings: [level], change: vi.fn() })
		views.push(surface)
		await settle()
		const entry = entryOf(surface, level.key)
		expect(entry.binding.descriptor.label).toBe("Drive")
		expect(entry.visual.color).toEqual([48 / 255, 209 / 255, 88 / 255])
		expect(entry.element.style.getPropertyValue("--cs-source")).toBe("#30d158")
		expect(surface.follow(level.key, "x", 0.6)).toBe(true)
		await settle()
		expect(level.write).toHaveBeenLastCalledWith(0.5)
	})
	it("holds momentary toggles only while pressed", async () => {
		const loop = bind("loop", { widget: "toggle" }, false),
			saved = state()
		saved.widgets = [{ key: loop.key, momentary: true }]
		const surface = new ControlSurface({ state: saved, bindings: [loop], change: vi.fn() })
		views.push(surface)
		await settle()
		const { visual } = entryOf(surface, loop.key)
		expect(surface.pointerDown(1, visual.x + 20, visual.y + 40)).toBe(true)
		await settle()
		expect(loop.write).toHaveBeenLastCalledWith(true)
		surface.pointerUp(1)
		await settle()
		expect(loop.write).toHaveBeenLastCalledWith(false)
		surface.trigger(loop.key, true)
		await settle()
		expect(loop.write).toHaveBeenLastCalledWith(true)
		surface.trigger(loop.key, false)
		await settle()
		expect(loop.write).toHaveBeenLastCalledWith(false)
	})
	it("moves relative faders from their value instead of jumping to the touch", async () => {
		const level = bind("level", { widget: "slider" }, 0.5),
			saved = state()
		saved.widgets = [{ key: level.key, response: "relative" }]
		const surface = new ControlSurface({ state: saved, bindings: [level], change: vi.fn() })
		views.push(surface)
		await settle()
		const { visual } = entryOf(surface, level.key)
		const x = (position: number) =>
			visual.x + 8 + visual.width * 0.08 + position * (visual.width * 0.84 - 16)
		const y = visual.y + visual.height / 2
		expect(surface.pointerDown(1, x(0.9), y)).toBe(true)
		await settle()
		expect(level.write).not.toHaveBeenCalledWith(expect.closeTo(0.9, 2))
		surface.pointerMove(1, x(0.8), y)
		surface.pointerUp(1)
		await settle()
		expect(level.write.mock.lastCall![0]).toBeCloseTo(0.4, 2)
	})
	it("edits properties in one dialog, locks gadgets and undoes layout edits", async () => {
		const level = bind("level", { widget: "slider" }),
			saved = state(),
			change = vi.fn()
		saved.widgets = [{ key: level.key }]
		const surface = new ControlSurface({ state: saved, bindings: [level], change })
		document.body.append(surface.element)
		views.push(surface)
		await settle()
		buttonNamed(surface.element, "Edit layout").click()
		const undo = buttonNamed(surface.element, "Undo")
		expect(undo.hidden).toBe(false)
		expect(undo.disabled).toBe(true)
		buttonNamed(surface.element, "level options").click()
		buttonNamed(surface.element, "Properties of level").click()
		await dialogTask()
		const dialog = openPanel()
		expect(dialog.textContent).toContain("Touch response")
		expect(dialog.textContent).toContain("Steps")
		expect(dialog.textContent).not.toContain("Momentary")
		const name = dialog.querySelector<HTMLInputElement>("ag-input input")!
		name.value = "Drive"
		name.dispatchEvent(new Event("change"))
		expect(saved.widgets[0].label).toBe("Drive")
		expect(entryOf(surface, level.key).binding.descriptor.label).toBe("Drive")
		const lock = [...dialog.querySelectorAll("ui-switch")].at(-1)!
		lock.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: true } }))
		expect(saved.widgets[0].locked).toBe(true)
		closeDialog(document.querySelector<HTMLElement>(".cs-properties-dialog")!)
		const widget = surface.element.querySelector(".cs-widget")!
		expect(widget.classList.contains("cs-locked")).toBe(true)
		expect(widget.querySelector(".cs-widget-move")).toBeNull()
		expect(widget.querySelector(".cs-resize-handle")).toBeNull()
		buttonNamed(surface.element, "Drive options").click()
		expect(buttonNamed(surface.element, "Remove Drive").disabled).toBe(true)
		expect(undo.disabled).toBe(false)
		surface.element.dispatchEvent(
			new KeyboardEvent(EVENT_KEY_DOWN, { key: "z", ctrlKey: true, bubbles: true })
		)
		expect(saved.widgets[0].locked).toBeUndefined()
		expect(saved.widgets[0].label).toBe("Drive")
		expect(surface.undo()).toBe(true)
		expect(saved.widgets[0].label).toBeUndefined()
		expect(surface.undo()).toBe(false)
		expect(surface.redo()).toBe(true)
		expect(saved.widgets[0].label).toBe("Drive")
		expect(validSurfaces([saved])).toBe(true)
	})
})
describe("TouchOSC-style editing tools", () => {
	const entries = (surface: ControlSurface) => (surface as any).entries as any[]
	const buttonNamed = (root: ParentNode, name: string) =>
		[...root.querySelectorAll<HTMLButtonElement>("button")].find(
			(b) => b.getAttribute("aria-label") === name || b.textContent === name
		)!
	async function editing(widgets: SurfaceState["widgets"], bindings: ControlBinding[]) {
		const saved = state()
		saved.widgets = widgets
		const surface = new ControlSurface({ state: saved, bindings, change: vi.fn() })
		document.body.append(surface.element)
		views.push(surface)
		await settle()
		buttonNamed(surface.element, "Edit layout").click()
		return { saved, surface }
	}
	it("duplicates a gadget beside the original without its trigger or lock", async () => {
		const go = bind("go", { widget: "toggle" }, false)
		const { saved, surface } = await editing(
			[{ key: go.key, label: "Go", locked: true, trigger: { key: "g" } }],
			[go]
		)
		buttonNamed(surface.element, "Go options").click()
		buttonNamed(surface.element, "Duplicate Go").click()
		expect(saved.widgets).toEqual([
			{ key: go.key, label: "Go", locked: true, trigger: { key: "g" } },
			{ key: go.key, label: "Go" }
		])
		expect(entries(surface)).toHaveLength(2)
		expect(validSurfaces([saved])).toBe(true)
		expect(surface.undo()).toBe(true)
		expect(saved.widgets).toHaveLength(1)
	})
	it("adds free-text labels that are laid out but never drawn or played", async () => {
		const level = bind("level", { widget: "slider" })
		const { saved, surface } = await editing([{ key: level.key }], [level])
		buttonNamed(surface.element, "Add").click()
		buttonNamed(document.body, "Add label").click()
		await dialogTask()
		await dialogTask()
		const dialog = openPanel()
		expect(dialog.matches(OPEN_DIALOG)).toBe(true)
		expect(dialog.textContent).not.toContain("Style")
		const name = dialog.querySelector<HTMLInputElement>("ag-input input")!
		name.value = "Filters"
		name.dispatchEvent(new Event("change"))
		dialog.querySelector<HTMLButtonElement>('[slot="close"] button')!.click()
		await dialogTask()
		const label = saved.widgets.at(-1)!
		expect(label).toMatchObject({ widget: "label", label: "Filters" })
		expect(label.key.startsWith("label:")).toBe(true)
		expect(validSurfaces([saved])).toBe(true)
		expect(surface.element.querySelector(".cs-label-gadget")!.textContent).toBe("Filters")
		expect(surface.element.querySelector(".cs-source-key")!.textContent).not.toContain("Label")
		const entry = entries(surface).find((e) => e.config === label)
		expect((surface as any).visibleVisuals()).not.toContain(entry.visual)
		buttonNamed(surface.element, "Done").click()
		const visual = entries(surface).find((e) => e.config.key === label.key).visual
		expect(surface.pointerDown(1, visual.x + 4, visual.y + 4)).toBe(false)
	})
	it("changes a gadget's style from Properties and reopens it for the new style", async () => {
		const level = bind("level", { widget: "slider" })
		const { saved, surface } = await editing([{ key: level.key }], [level])
		buttonNamed(surface.element, "level options").click()
		expect(surface.element.querySelector(".cs-widget-menu-panel select")).toBeNull()
		buttonNamed(surface.element, "Properties of level").click()
		await dialogTask()
		let dialog = openPanel()
		const style = [...dialog.querySelectorAll("ag-select")].find((s) =>
			s.textContent!.includes("Style")
		)!
		style
			.querySelector("ui-select")!
			.dispatchEvent(new CustomEvent("valuechange", { detail: { value: "dial" } }))
		expect(saved.widgets[0].widget).toBe("dial")
		await dialogTask()
		dialog = openPanel()
		expect(dialog.matches(OPEN_DIALOG)).toBe(true)
		expect(dialog.textContent).not.toContain("Touch response")
		expect(dialog.textContent).toContain("Steps")
	})
	it("resizes with accessible-gadgets radios and slider", async () => {
		const level = bind("level", { widget: "slider" })
		const { saved, surface } = await editing([{ key: level.key }], [level])
		buttonNamed(surface.element, "level options").click()
		buttonNamed(surface.element, "Resize options for level").click()
		await dialogTask()
		const dialog = openPanel()
		expect(dialog.querySelector("input, select")).toBeNull()
		const [width, column] = dialog.querySelectorAll("ag-radio ui-radio-group")
		width.dispatchEvent(new CustomEvent("valuechange", { detail: { value: "2" } }))
		column.dispatchEvent(new CustomEvent("valuechange", { detail: { value: "0" } }))
		const height = dialog.querySelector<HTMLElement & { value: number }>("ag-slider")!
		Object.defineProperty(height, "value", { value: 240, configurable: true })
		height.dispatchEvent(new Event("change"))
		dialog.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }))
		expect(saved.widgets[0]).toMatchObject({ span: 2, height: 240, column: 0 })
	})
})
describe("graph control connections", () => {
	function chain() {
		const output = {
			name: "Synth",
			getUiDescriptor: () => ({
				controls: [{ id: "cutoff", label: "Cutoff", widget: "dial", min: 20, max: 20000 }]
			}),
			getControlValue: () => 100,
			setControlValue: vi.fn()
		}
		const componentId = deviceId(output),
			s = state()
		s.connections = [{ componentId, controlIds: ["cutoff"] }]
		s.widgets = [{ key: bindingKey(componentId, "cutoff") }]
		const chain: any = {
			inputs: [],
			outputs: [output],
			transformers: [],
			options: { controlSurfaces: [s] },
			removeOutput: vi.fn(),
			setGraphOptions(options: any) {
				Object.assign(this.options, options)
			}
		}
		return { chain, output, componentId }
	}
	it("places surfaces below devices with dedicated control edges and only detaches bindings", () => {
		const { chain, componentId } = chainFixture()
		const { nodes, edges } = getStructure(chain, true, true, "horizontal")
		const surface = nodes.find((n) => n.type === "controlSurface")!,
			output = nodes.find((n) => n.type === "output")!
		expect(surface.position.y).toBeGreaterThan(output.position.y + 240)
		expect(edges.find((e) => e.target === surface.id)).toMatchObject({
			sourceHandle: CONTROL_HANDLE,
			targetHandle: SURFACE_HANDLE,
			data: { controlSurfaceId: "surface", componentId }
		})
		disconnectSurface(chain, "surface", componentId)
		expect(chain.options.controlSurfaces[0].widgets).toEqual([])
		expect(chain.outputs).toHaveLength(1)
		expect(chain.removeOutput).not.toHaveBeenCalled()
	})
	it("includes every component with controls when the featured control limit is full", async () => {
		const { chain, output } = chainFixture()
		chain.inputs = [{ ...output, name: "Player" }]
		chain.transformers = [{ ...output, midiControlId: "transform", name: "Transformer" }]
		chain.options.controlSurfaces[0].connections = []
		chain.options.controlSurfaces[0].widgets = []
		await fillSurface(chain, "surface", 1)
		const connections = chain.options.controlSurfaces[0].connections
		expect(connections).toHaveLength(3)
		// Duplicate saved entries still draw one wire with the union of their controls.
		connections.push({ ...connections[0], controlIds: ["cutoff", "volume"] })
		const { nodes, edges } = getStructure(chain)
		const surface = nodes.find((n) => n.type === "controlSurface")!
		const controlEdges = edges.filter((e) => e.target === surface.id)
		expect(controlEdges).toHaveLength(3)
		expect(new Set(controlEdges.map((e) => e.source)).size).toBe(3)
		expect(
			controlEdges.find((e) => e.data?.componentId === connections[0].componentId)?.label
		).toBe("2 controls")
	})
	const chainFixture = chain
	it("only commits control selections when Apply is pressed", async () => {
		const { chain, componentId } = chainFixture()
		const original = structuredClone(chain.options.controlSurfaces)
		const dialog = selectSurfaceControls(chain, "surface", componentId)
		views.push(dialog)
		await settle()
		const checkbox = openPanel().querySelector("ui-checkbox")!
		expect(checkbox.hasAttribute("default-checked")).toBe(true)
		checkbox.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: false } }))
		expect(chain.options.controlSurfaces).toEqual(original)
		openPanel()
			.querySelector("form")!
			.dispatchEvent(new Event("submit", { cancelable: true }))
		expect(chain.options.controlSurfaces[0].connections).toEqual([])
	})
	it("adds the controls chosen from a node menu to a new surface", async () => {
		const { chain, output, componentId } = chainFixture()
		chain.options.controlSurfaces = []
		const action = surfaceControlsAction(chain, output)
		expect(action.label).toBe("Add to control surface")
		action.run()
		await settle()
		const dialog = openPanel()
		expect(dialog.querySelector("ag-select")).not.toBeNull()
		dialog
			.querySelector("ui-checkbox")!
			.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: true } }))
		dialog.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }))
		expect(chain.options.controlSurfaces).toHaveLength(1)
		expect(chain.options.controlSurfaces[0]).toMatchObject({
			connections: [{ componentId, controlIds: ["cutoff"] }],
			widgets: [{ key: bindingKey(componentId, "cutoff") }]
		})
	})
	it("opens the picker from the device menu and adds its panel to the chosen surface once", async () => {
		const { chain, output, componentId } = chainFixture()
		Object.assign(output, { createGui: () => document.createElement("div") })
		const original = structuredClone(chain.options.controlSurfaces[0])
		chain.options.controlSurfaces.push({ ...state(), id: "second", name: "Stage" })
		const menu = createNodeMenu([surfaceControlsAction(chain, output)])
		views.push(menu)
		document.body.append(menu.element)
		menu.element.querySelector<HTMLButtonElement>(".device-menu")!.click()
		menu.element
			.querySelector<HTMLButtonElement>(
				'[role="menuitem"][aria-label="Add to control surface"]'
			)!
			.click()
		await settle()
		const dialog = openPanel()
		expect(dialog.textContent).toContain("Full Synth panel")
		const select = dialog.querySelector("ui-select")!
		select.dispatchEvent(new CustomEvent("valuechange", { detail: { value: "second" } }))
		dialog
			.querySelector("ui-checkbox")!
			.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: true } }))
		expect(chain.options.controlSurfaces[1].widgets).toEqual([])
		dialog.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }))
		expect(chain.options.controlSurfaces[0]).toEqual(original)
		expect(chain.options.controlSurfaces[1].widgets).toEqual([
			{ key: panelKey(componentId), widget: "panel", span: 2 }
		])
		chain.options.mainSurfaceId = "second"
		surfaceControlsAction(chain, output).run()
		await settle()
		const reopened = openPanel()
		expect(reopened.textContent).toContain("already on this surface")
		reopened
			.querySelector("fieldset ui-checkbox")!
			.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: true } }))
		reopened.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }))
		expect(chain.options.controlSurfaces[1].widgets.map((w: { key: string }) => w.key)).toEqual(
			[panelKey(componentId), bindingKey(componentId, "cutoff")]
		)
	})
	it("keeps an existing XY pad when adding just the device panel", async () => {
		const { chain, output, componentId } = chainFixture()
		Object.assign(output, { createGui: () => document.createElement("div") })
		const pad = {
			key: bindingKey(componentId, "cutoff"),
			yKey: bindingKey(componentId, "volume"),
			widget: "xy"
		}
		const surface = chain.options.controlSurfaces[0]
		surface.widgets = [pad]
		surface.connections[0].controlIds.push("volume")
		surfaceControlsAction(chain, output).run()
		await settle()
		const dialog = openPanel()
		dialog
			.querySelector("ui-checkbox")!
			.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: true } }))
		dialog.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }))
		expect(chain.options.controlSurfaces[0].widgets).toEqual([
			pad,
			{ key: panelKey(componentId), widget: "panel", span: 2 }
		])
	})
	it("supports a panel-only device and creates the populated surface in one update", async () => {
		const { chain, output, componentId } = chainFixture()
		Object.assign(output, {
			createSurfaceView: vi.fn(),
			getUiDescriptor: () => ({ controls: [] })
		})
		chain.options.controlSurfaces = []
		const save = vi.spyOn(chain, "setGraphOptions")
		surfaceControlsAction(chain, output).run()
		await settle()
		const dialog = openPanel()
		expect(dialog.querySelector("ui-checkbox")!.hasAttribute("default-checked")).toBe(true)
		expect(save).not.toHaveBeenCalled()
		dialog.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }))
		expect(save).toHaveBeenCalledTimes(1)
		expect(chain.options.controlSurfaces[0].widgets).toEqual([
			{ key: panelKey(componentId), widget: "panel", span: 2 }
		])
	})
	it("validates saved surface state and projects XR rays into local panel coordinates", () => {
		expect(validSurfaces([state()])).toBe(true)
		expect(validSurfaces([{ ...state(), widgets: [{ key: "bad", span: -10 }] }])).toBe(false)
		const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
		expect(intersectPanel(identity, 600, 300)).toEqual({ x: 300, y: 150 })
		expect(multiplyMatrices(identity, identity)).toEqual(identity)
	})
	it("ends an XR session and releases input if a frame cannot be rendered", async () => {
		let frameCallback: ((time: number, frame: any) => void) | undefined
		const session = Object.assign(new EventTarget(), {
			inputSources: [],
			requestReferenceSpace: async () => ({}),
			updateRenderState: vi.fn(),
			requestAnimationFrame: vi.fn((callback) => {
				frameCallback = callback
				return 1
			}),
			end: vi.fn(async () => {})
		})
		vi.stubGlobal("navigator", { xr: { requestSession: vi.fn(async () => session) } })
		vi.stubGlobal(
			"XRGPUBinding",
			class {
				getPreferredColorFormat() {
					return "bgra8unorm"
				}
				createProjectionLayer() {
					return {}
				}
			}
		)
		const ended = vi.fn(),
			failed = vi.fn(),
			renderer = { device: {}, format: "bgra8unorm", setFormat: vi.fn(async () => {}) }
		await startSurfaceXR(
			renderer as any,
			() => ({ widgets: [], width: 600, height: 300 }),
			{ pointerDown: vi.fn(), pointerMove: vi.fn(), pointerUp: vi.fn() },
			ended,
			failed
		)
		frameCallback!(0, {
			getViewerPose() {
				throw new Error("Tracking failed")
			}
		})
		await settle()
		expect(failed).toHaveBeenCalledOnce()
		expect(ended).toHaveBeenCalledOnce()
		expect(session.end).toHaveBeenCalledOnce()
	})
})

describe("surface choice radios", () => {
	it.each([2, 4, 6, 7])(
		"uses direct radios for %i numeric choices on new and saved surfaces",
		async (count) => {
			const binding = bind(
				"choice",
				{
					widget: "select",
					choices: Array.from({ length: count }, (_, value) => ({
						label: String(value),
						value
					}))
				},
				0
			)
			const saved = state()
			saved.widgets = [{ key: binding.key }, { key: binding.key, widget: "select" }]
			const surface = new ControlSurface({
				state: saved,
				bindings: [binding],
				change: vi.fn()
			})
			views.push(surface)
			await settle()
			const controls = surface.element.querySelectorAll(".cs-semantic")
			expect(controls[0].querySelectorAll('input[type="radio"]').length).toBe(count)
			expect(controls[0].querySelectorAll("select").length).toBe(0)
			expect(controls[1].querySelectorAll('input[type="radio"]').length).toBe(count)
			expect(controls[1].querySelectorAll("select").length).toBe(0)
		}
	)

	it("keeps typed values and isolates native radio groups", () => {
		const binding = bind("chord", {
			widget: "radio",
			choices: [
				{ label: "Major", value: [0, 4, 7] },
				{ label: "Minor", value: [0, 3, 7] }
			]
		})
		const apply = vi.fn()
		const first = createDomControl(binding, apply),
			second = createDomControl(binding, vi.fn())
		document.body.append(first.element, second.element)
		first.update([0, 4, 7])
		second.update([0, 4, 7])
		const radios = first.element.querySelectorAll<HTMLInputElement>('input[type="radio"]')
		radios[1].click()
		expect(apply).toHaveBeenCalledWith([0, 3, 7])
		expect(second.element.querySelector<HTMLInputElement>("input")!.checked).toBe(true)
		first.update([0, 3, 7])
		expect(radios[0].checked).toBe(false)
		expect(radios[1].checked).toBe(true)
	})

	it("renders waveform icons, synchronizes external changes, and blocks disabled radios", () => {
		const binding = bind("shape", {
			widget: "radio",
			disabled: true,
			choices: ["sine", "square", "sawtooth", "triangle"].map((value) => ({
				label: value,
				value
			}))
		})
		const apply = vi.fn(),
			control = createDomControl(binding, apply)
		control.update("sawtooth")
		expect(control.element.querySelectorAll("svg")).toHaveLength(4)
		const radios = control.element.querySelectorAll<HTMLInputElement>("input")
		expect(radios[2].checked).toBe(true)
		radios[0].click()
		expect(apply).not.toHaveBeenCalled()
		control.update("triangle")
		expect(radios[3].checked).toBe(true)
	})

	it("maps each two-row waveform tile to its value", async () => {
		const binding = bind(
			"shape",
			{
				widget: "select",
				choices: ["sine", "square", "sawtooth", "triangle"].map((value) => ({
					label: value,
					value
				}))
			},
			"sine"
		)
		const saved = state()
		saved.widgets = [{ key: binding.key }]
		const surface = new ControlSurface({ state: saved, bindings: [binding], change: vi.fn() })
		views.push(surface)
		await settle()
		const visual = (surface as any).entries[0].visual
		for (let index = 0; index < 4; index++) {
			surface.pointerDown(
				index + 1,
				visual.x + 8 + (((index % 2) + 0.5) * (visual.width - 16)) / 2,
				visual.y + 32 + ((Math.floor(index / 2) + 0.5) * (visual.height - 40)) / 2
			)
			surface.pointerUp(index + 1)
			await settle()
			expect(binding.value).toBe(binding.descriptor.choices![index].value)
		}
	})
})