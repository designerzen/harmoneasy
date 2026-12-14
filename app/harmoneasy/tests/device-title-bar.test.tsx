// @vitest-environment happy-dom
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { DeviceTitleBar } from "../source/components/graph/DeviceTitleBar"
import { DeviceGui } from "../source/components/graph/DeviceGui"
import { ChainContext } from "../source/components/graph/ChainContext"
import InputManager from "../../../packages/audiobus/io/input-manager"
import OutputManager from "../../../packages/audiobus/io/output-manager"
import AbstractInput from "../../../packages/audiobus/io/inputs/abstract-input"
import InputComposer from "../../../packages/audiobus/io/inputs/input-composer"

const manager = Object.assign(new EventTarget(), {
	isGlobalDevice: () => false,
	isGlobalTransformer: () => false
})

vi.mock("../source/components/graph/element-icons", () => ({
	deviceIcon: () => "",
	deviceDescription: () => "Plays test notes"
}))
class Input extends AbstractInput {
	destroy() {}
}

it("exposes labelled title controls and updates the toggle when the manager changes", async () => {
	globalThis.IS_REACT_ACT_ENVIRONMENT = true
	const input = new Input(),
		inputManager = new InputManager(),
		outputManager = new OutputManager()
	inputManager.add(input)
	const chain = {
		inputManager,
		outputManager,
		setInputEnabled: (device: Input, enabled: boolean) =>
			inputManager.setEnabled(device, enabled)
	}
	const host = document.body.appendChild(document.createElement("div"))
	const root = createRoot(host)
	const onRemove = vi.fn(),
		onExpand = vi.fn(),
		onMinimise = vi.fn()
	try {
		await act(async () =>
			root.render(
				<ChainContext.Provider value={{ chain, manager } as any}>
					<DeviceTitleBar
						device={input}
						direction="input"
						expanded={false}
						compact={false}
						onMinimise={onMinimise}
						onRemove={onRemove}
						onExpand={onExpand}
					/>
				</ChainContext.Provider>
			)
		)
		const controls = host.querySelector(".device-title-controls")!
		const controlButtons = controls.querySelectorAll("button")
		const toggle = host.querySelector<HTMLButtonElement>(".device-toggle")!
		expect(controlButtons[0]).toBe(toggle)
		expect(controlButtons[controlButtons.length - 1].className).toBe("device-expand")
		const titleRow = host.querySelector(".node-title-row")!
		expect(titleRow.querySelector(".node-title-heading")).not.toBeNull()
		const infoTrigger = titleRow.querySelector<HTMLButtonElement>(".node-info-trigger")!
		expect(infoTrigger.querySelector(".node-info-icon")).not.toBeNull()
		expect(infoTrigger.getAttribute("aria-haspopup")).toBe("dialog")
		expect(infoTrigger.getAttribute("aria-expanded")).toBe("false")
		const popover = titleRow.querySelector<HTMLElement>(".node-info-popover")!
		expect(popover.hidden).toBe(true)
		await act(async () => infoTrigger.click())
		expect(popover.hidden).toBe(false)
		expect(popover.querySelector(".node-info-summary")!.textContent).toBe("Plays test notes")
		expect(popover.querySelector(".node-info-diagram-svg")).not.toBeNull()
		await act(async () =>
			document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
		)
		expect(popover.hidden).toBe(true)
		expect(host.querySelector(".device-swap")!.textContent).toBe("Swap")
		expect(host.querySelector(".node-actions-left")!.querySelectorAll("button")).toHaveLength(1)
		const minimise = host.querySelector<HTMLButtonElement>(".device-minimise")!
		expect(minimise.getAttribute("aria-label")).toBe("Minimise input")
		await act(async () => minimise.click())
		expect(onMinimise).toHaveBeenCalledOnce()
		expect(
			[...host.querySelectorAll("button")].every(
				(button) => button.title && button.getAttribute("aria-label")
			)
		).toBe(true)
		await act(async () => toggle.click())
		expect(inputManager.isEnabled(input)).toBe(false)
		expect(toggle.getAttribute("aria-pressed")).toBe("false")
		expect(toggle.getAttribute("aria-label")).toBe(`Off: ${input.name} input`)
		await act(async () => inputManager.setEnabled(input, true))
		expect(toggle.getAttribute("aria-pressed")).toBe("true")
		await act(async () => {
			host.querySelector<HTMLButtonElement>(".device-expand")!.click()
			host.querySelector<HTMLButtonElement>(".device-menu")!.click()
			host.querySelector<HTMLButtonElement>(".device-remove")!.click()
		})
		expect(onExpand).toHaveBeenCalledOnce()
		expect(onRemove).toHaveBeenCalledOnce()
		await act(async () =>
			root.render(
				<ChainContext.Provider value={{ chain, manager } as any}>
					<DeviceTitleBar
						device={input}
						direction="input"
						expanded={false}
						compact
						onMinimise={onMinimise}
						onRemove={onRemove}
						onExpand={onExpand}
					/>
				</ChainContext.Provider>
			)
		)
		expect(minimise.getAttribute("aria-label")).toBe("Restore input")
		expect(minimise.getAttribute("aria-expanded")).toBe("false")
	} finally {
		await act(async () => root.unmount())
		host.remove()
		inputManager.destroy()
		outputManager.destroy()
	}
})

it("renders Start/Stop in the top bar and disables other gadgets while stopped", async () => {
	globalThis.IS_REACT_ACT_ENVIRONMENT = true
	const composer = new InputComposer()
	expect(composer.requiresConnectionControl).toBe(false)
	composer.destroy()

	const input = new Input(),
		inputManager = new InputManager(),
		outputManager = new OutputManager()
	inputManager.add(input)
	const chain = {
		inputManager,
		outputManager,
		setInputEnabled: (device: Input, enabled: boolean) =>
			inputManager.setEnabled(device, enabled)
	}
	const host = document.body.appendChild(document.createElement("div"))
	const root = createRoot(host)
	const onStart = vi.fn(),
		onStop = vi.fn()
	try {
		await act(async () =>
			root.render(
				<ChainContext.Provider value={{ chain, manager } as any}>
					<DeviceTitleBar
						device={input}
						direction="input"
						expanded={false}
						compact={false}
						onMinimise={() => {}}
						onRemove={() => {}}
						onExpand={() => {}}
						connectionControl={{ connected: false, onStart, onStop }}
					/>
					<DeviceGui device={input} disabled={true} />
				</ChainContext.Provider>
			)
		)
		const left = host.querySelector(".node-actions-left")!
		const start = left.querySelector<HTMLButtonElement>(".device-connection")!
		const toggle = left.querySelector<HTMLButtonElement>(".device-toggle")!
		const guiHost = host.querySelector<HTMLDivElement>(".device-gui-host")!
		expect(start.textContent).toBe("Start")
		expect(start.getAttribute("aria-label")).toBe(`Start ${input.name}`)
		expect(toggle.disabled).toBe(true)
		expect(guiHost.inert).toBe(true)
		expect(guiHost.hasAttribute("data-disabled")).toBe(true)
		await act(async () => start.click())
		expect(onStart).toHaveBeenCalledOnce()

		await act(async () =>
			root.render(
				<ChainContext.Provider value={{ chain, manager } as any}>
					<DeviceTitleBar
						device={input}
						direction="input"
						expanded={false}
						compact={false}
						onMinimise={() => {}}
						onRemove={() => {}}
						onExpand={() => {}}
						connectionControl={{ connected: true, onStart, onStop }}
					/>
					<DeviceGui device={input} disabled={false} />
				</ChainContext.Provider>
			)
		)
		const stop = left.querySelector<HTMLButtonElement>(".device-connection")!
		expect(stop.textContent).toBe("Stop")
		expect(stop.getAttribute("aria-label")).toBe(`Stop ${input.name}`)
		expect(toggle.disabled).toBe(false)
		expect(guiHost.inert).toBe(false)
		expect(guiHost.hasAttribute("data-disabled")).toBe(false)
		await act(async () => stop.click())
		expect(onStop).toHaveBeenCalledOnce()
	} finally {
		await act(async () => root.unmount())
		host.remove()
		inputManager.destroy()
		outputManager.destroy()
	}
})