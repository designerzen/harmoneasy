// @vitest-environment happy-dom
import React from "react"
import { createRoot } from "react-dom/client"
import { flushSync } from "react-dom"
import { describe, expect, it, vi } from "vitest"
import { ReactFlowProvider } from "@xyflow/react"
import {
	GUI_PRIORITY,
	isDynamicDeviceGui,
	mountDeviceGui
} from "../source/components/graph/device-gui-views"
import { NodeCornerResizer } from "../source/components/graph/NodeCornerResizer"

describe("graph node corner resizing", () => {
	it("detects dynamic GUIs and rejects empty or fixed-size plugin GUIs", () => {
		const host = document.createElement("div")
		expect(isDynamicDeviceGui(host)).toBe(false)

		host.textContent = "Controls are shown in another view of this device."
		expect(isDynamicDeviceGui(host)).toBe(false)

		const panel = document.createElement("div")
		panel.className = "device-panel"
		host.replaceChildren(panel)
		expect(isDynamicDeviceGui(host)).toBe(true)

		const clap = document.createElement("div")
		clap.className = "webclap-gui"
		host.replaceChildren(clap)
		expect(isDynamicDeviceGui(host)).toBe(false)

		const wam = document.createElement("div")
		const wamInner = document.createElement("div")
		wamInner.dataset.fixedSize = ""
		wam.append(wamInner)
		host.replaceChildren(wam)
		expect(isDynamicDeviceGui(host)).toBe(false)

		const frameHost = document.createElement("div")
		frameHost.append(document.createElement("iframe"))
		host.replaceChildren(frameHost)
		expect(isDynamicDeviceGui(host)).toBe(false)
	})

	it("reports dynamic GUI state changes when mounting and when fixed-size attributes mutate", async () => {
		const gui = document.createElement("div")
		gui.className = "device-panel"
		const device = { name: "Test Synth", createGui: () => gui }
		const host = document.createElement("div")
		const states: boolean[] = []
		const unmount = mountDeviceGui(device, host, GUI_PRIORITY.node, (dynamic) => states.push(dynamic))

		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(states.at(-1)).toBe(true)

		gui.dataset.fixedSize = ""
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(states.at(-1)).toBe(false)

		delete gui.dataset.fixedSize
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(states.at(-1)).toBe(true)

		unmount()
		expect(states.at(-1)).toBe(false)
	})

	it("only renders corner drag graphics when enabled", () => {
		const container = document.createElement("div")
		document.body.append(container)
		const root = createRoot(container)
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

		try {
			flushSync(() => {
				root.render(
					<ReactFlowProvider>
						<NodeCornerResizer enabled={false} />
					</ReactFlowProvider>
				)
			})
			expect(container.querySelectorAll(".graph-node-resize-corner")).toHaveLength(0)
			expect(container.querySelectorAll(".graph-node-resize-grip")).toHaveLength(0)

			flushSync(() => {
				root.render(
					<ReactFlowProvider>
						<NodeCornerResizer enabled={true} />
					</ReactFlowProvider>
				)
			})
			expect(container.querySelectorAll(".graph-node-resize-corner")).toHaveLength(4)
			expect(container.querySelectorAll(".graph-node-resize-grip svg")).toHaveLength(4)
		} finally {
			flushSync(() => root.unmount())
			container.remove()
			warn.mockRestore()
		}
	})
})
