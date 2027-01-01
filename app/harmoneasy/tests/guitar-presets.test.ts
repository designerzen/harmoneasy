// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import IOChainManager from "audiobus/io/IO-chain-manager"
import { componentBindings } from "audiobus/io/component-ui"
import { EVENT_CHECKED_CHANGE, EVENT_CONTROL_SCHEMA_CHANGED } from "audiobus/events/event-constants"
import { GUITAR_MODELS, findGuitarTuning } from "audiobus/instruments/guitar/models"
import type OutputGuitar from "audiobus/io/outputs/output-guitar"
import { PUBLISHED_PRESETS } from "../source/services/preset-files"
import { presetWorkspace } from "../source/services/preset-page"
import { createPresetBrowser } from "../source/components/graph/PresetBrowser"
import { presetTags } from "../source/components/graph/preset-tags"

const guitars = PUBLISHED_PRESETS.filter(({ preset }) => preset.category === "Guitar")

afterEach(() => {
	vi.unstubAllGlobals()
	document.body.replaceChildren()
})

it("offers each guitar model on the Guitar shelf and combines model, style and input filters", () => {
	vi.stubGlobal("localStorage", { getItem: () => null })
	const browser = createPresetBrowser({ startup: true, onApply: vi.fn(), onChooseSetup: vi.fn() })
	document.body.append(browser.element)
	try {
		const root = browser.element
		const shelf = [...root.querySelectorAll(".preset-shelf")].find(
			(s) => s.querySelector("h3")?.textContent === "Guitar"
		)
		expect(shelf).toBeDefined()
		shelf!.querySelector<HTMLButtonElement>(".preset-show-all")?.click()
		const expanded = [...root.querySelectorAll(".preset-shelf")].find(
			(s) => s.querySelector("h3")?.textContent === "Guitar"
		)
		for (const { preset } of guitars) {
			expect(expanded!.textContent).toContain(preset.name)
			expect(presetTags(preset).map((t) => t.id)).toContain("sounds:guitar")
		}
		expect(document.querySelector('ui-select-item[value="Guitar"]')).toBeTruthy()
		expect(
			[...document.querySelectorAll(".preset-tag-groups legend")].map((n) => n.textContent)
		).toContain("Guitar")
		for (const model of GUITAR_MODELS) {
			expect(
				document.querySelector(`[data-tag="guitar:${model.id}"]`),
				model.name
			).toBeTruthy()
		}
		for (const id of [
			"guitar:electric",
			"styles:harmonics",
			"inputs:chrome-music-lab-strings"
		]) {
			document
				.querySelector(`[data-tag="${id}"]`)!
				.dispatchEvent(new CustomEvent(EVENT_CHECKED_CHANGE, { detail: { value: true } }))
		}
		expect(root.querySelector("nav")!.textContent).toContain("Glass Bridge")
		expect(root.querySelector("nav")!.textContent).not.toContain("High Wire")
	} finally {
		browser.destroy()
	}
})

it.each(guitars)(
	"restores $route with a playable panel and working guitar controls",
	async ({ page, route }) => {
		vi.stubGlobal("AudioWorkletNode", class {})
		const context = {
			currentTime: 0,
			createGain: () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })
		} as unknown as AudioContext
		const manager = new IOChainManager({
			timer: { now: 0, BPM: page.clock.bpm } as any,
			outputMixer: context.createGain(),
			audioContext: context
		})
		try {
			expect(route).toMatch(/^presets\/guitar\//)
			await manager.restoreWorkspace(presetWorkspace(page))
			expect(manager.restoreWarnings).toEqual([])
			const chain = manager.getChain(page.workspace.activeChainId)!
			const surface = chain.options.controlSurfaces!.find(
				(s) => s.id === chain.options.mainSurfaceId
			)!
			const voice = manager.devices.find((d) => d.id === "voice")!.device as OutputGuitar
			expect(voice.options).toMatchObject(
				page.workspace.devices.find((d: any) => d.id === "voice").definition.options
			)
			const { tuning, capo } = voice.options
			const openNotes = findGuitarTuning(tuning).notes.map((n) => n + capo)
			expect(surface.panels?.length).toBeGreaterThan(0)
			for (const id of surface.panels!) {
				const device = manager.devices.find((d) => d.id === id)!.device
				const panel = await device.createGui!()
				if (panel.localName === "strum-strings") {
					document.body.append(panel)
					expect((panel as HTMLElement & { notes: number[] }).notes).toEqual(openNotes)
				}
			}
			const bindings = await componentBindings(voice, "voice")
			const ids = surface.connections.find((c) => c.componentId === "voice")!.controlIds
			expect(bindings.map((b) => b.descriptor.id)).toEqual(expect.arrayContaining(ids))
			for (const widget of surface.widgets) {
				const binding = bindings.find((b) => b.key === widget.key)!
				expect(ids).toContain(binding.descriptor.id)
				if (widget.widget === "strum" || widget.widget === "guitar-tab") {
					expect(binding.descriptor.widget).toBe(widget.widget)
					expect((binding.descriptor.strum ?? binding.descriptor.music)?.tuning).toEqual(
						[...openNotes].reverse()
					)
				} else {
					expect(binding.read()).toBe(
						voice.options[binding.descriptor.id as keyof typeof voice.options]
					)
				}
			}
			await bindings.find((b) => b.descriptor.id === "volume")!.write(0.41)
			expect(voice.options.volume).toBeCloseTo(0.41)
			const changed = vi.fn()
			voice.addEventListener(EVENT_CONTROL_SCHEMA_CHANGED, changed)
			voice.configure({ capo: 3 })
			expect(changed).toHaveBeenCalledOnce()
			expect(voice.guitarLayout.tuning).toEqual(
				[...openNotes].reverse().map((n) => n - capo + 3)
			)
		} finally {
			manager.destroy()
		}
	}
)