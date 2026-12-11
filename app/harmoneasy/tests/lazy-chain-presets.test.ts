// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { createLazyChainPresets } from "../source/components/graph/lazy-chain-presets"

const opened = vi.hoisted(() => ({ create: vi.fn(), click: vi.fn(), destroy: vi.fn() }))
vi.mock("../source/components/graph/IOChainManagerUI", () => ({
	createIOChainManagerUI: (...args: unknown[]) => {
		opened.create(...args)
		const element = document.createElement("button")
		element.onclick = opened.click
		return { element, destroy: opened.destroy }
	}
}))
afterEach(() => {
	document.body.replaceChildren()
	vi.clearAllMocks()
})

it("constructs and opens the preset browser only when New is requested", async () => {
	const view = createLazyChainPresets({} as any)
	document.body.append(view.element)
	expect(opened.create).not.toHaveBeenCalled()
	view.element.click()
	await vi.waitFor(() => expect(opened.click).toHaveBeenCalledOnce())
	expect(opened.create).toHaveBeenCalledOnce()
	view.element.click()
	expect(opened.create).toHaveBeenCalledOnce()
	view.destroy()
	expect(opened.destroy).toHaveBeenCalledOnce()
})

it("does not construct detached preset dialogs after the workspace is destroyed", async () => {
	const view = createLazyChainPresets({} as any)
	view.element.click()
	view.destroy()
	await new Promise((resolve) => setTimeout(resolve, 0))
	expect(opened.create).not.toHaveBeenCalled()
})