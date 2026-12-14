// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"
import { createNodeInfo } from "../source/components/graph/node-info"
import { resolveDeviceInfo, resolveTransformerInfo } from "../source/components/graph/node-info-guide"
import { TRANSFORMER_DEFINITIONS } from "../../../packages/audiobus/io/transformer-definitions"
import { EFFECT_REGISTRY } from "../../../packages/audiobus/effects/effect-registry"
import { defineDevice } from "../../../packages/audiobus/io/device-definition"

describe("createNodeInfo", () => {
	it("opens a positioned dialog via Popover API, closes on outside click and Escape, and keeps only one open", () => {
		const host = document.body.appendChild(document.createElement("div"))
		const first = createNodeInfo(resolveTransformerInfo("harmoniser", "Harmoniser"))
		const second = createNodeInfo(resolveTransformerInfo("arpeggiator", "Arpeggiator"))
		const showPopover = vi.fn()
		const hidePopover = vi.fn()
		;(first.panel as any).showPopover = showPopover
		;(first.panel as any).hidePopover = hidePopover
		host.append(first.element, second.element)

		try {
			expect(first.panel.hidden).toBe(true)
			expect(first.trigger.getAttribute("aria-expanded")).toBe("false")

			first.trigger.click()
			expect(first.panel.hidden).toBe(false)
			expect(first.trigger.getAttribute("aria-expanded")).toBe("true")
			expect(showPopover).toHaveBeenCalledOnce()
			expect(first.panel.getAttribute("popover")).toBe("manual")
			expect(first.panel.querySelector(".node-info-diagram-svg")).not.toBeNull()
			expect(first.panel.querySelector(".node-info-tip")).not.toBeNull()

			// Opening a second info dialog closes the first one
			second.trigger.click()
			expect(first.panel.hidden).toBe(true)
			expect(hidePopover).toHaveBeenCalledOnce()
			expect(second.panel.hidden).toBe(false)

			// Clicking inside the dialog does not close it
			second.panel.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
			expect(second.panel.hidden).toBe(false)

			// Clicking outside closes it
			document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
			expect(second.panel.hidden).toBe(true)

			// Escape closes and restores focus to trigger
			first.trigger.click()
			expect(first.panel.hidden).toBe(false)
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
			expect(first.panel.hidden).toBe(true)
			expect(document.activeElement).toBe(first.trigger)
		} finally {
			first.destroy()
			second.destroy()
			host.remove()
		}
	})
})

describe("node-info-guide", () => {
	it("provides diagrams and descriptions for every registered transformer", () => {
		for (const def of Object.values(TRANSFORMER_DEFINITIONS)) {
			const entry = resolveTransformerInfo(def.id, def.name, def.description)
			expect(entry.summary.length).toBeGreaterThan(0)
			expect(entry.details.length).toBeGreaterThan(0)
			expect(entry.diagram).toContain("<svg")
			expect(entry.signalFlow.length).toBeGreaterThan(0)
		}
	})

	it("provides effect-specific guides and diagrams for every registered audio effect", () => {
		for (const effect of EFFECT_REGISTRY) {
			const device = { name: effect.name, description: effect.description, audioInput: {} }
			defineDevice(device, {
				factory: "output",
				type: effect.id === "impulse-response" ? "impulse-response" : `effect:${effect.id}`
			})
			const entry = resolveDeviceInfo(device, "output")
			expect(entry.kind).toBe("effect")
			expect(entry.diagram).toContain("<svg")
			expect(entry.signalFlow).toContain("Audio")
		}
	})

	it("resolves input and instrument device guides with diagrams", () => {
		const input = { name: "Step Sequencer", description: "" }
		defineDevice(input, { factory: "input", type: "step-sequencer" })
		const inputInfo = resolveDeviceInfo(input, "input")
		expect(inputInfo.kind).toBe("input")
		expect(inputInfo.diagram).toContain("<svg")
		expect(inputInfo.tip).toBeTruthy()

		const synth = { name: "TB-303", description: "" }
		defineDevice(synth, { factory: "output", type: "tb303" })
		const synthInfo = resolveDeviceInfo(synth, "output")
		expect(synthInfo.kind).toBe("instrument")
		expect(synthInfo.diagram).toContain("<svg")
		expect(synthInfo.signalFlow).toBe("Notes → Audio")
	})
})
