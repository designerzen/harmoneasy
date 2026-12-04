// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { createAppFullscreen, EVENT_FULLSCREEN_CHANGE } from "../source/services/app-fullscreen"

vi.mock("audiobus/io/action-button", () => ({
	createActionButton: (label: string) => {
		const host = document.createElement("ag-button")
		const button = document.createElement("button")
		button.textContent = label
		host.append(button)
		return { host, button }
	}
}))

let dispose: (() => void) | undefined
afterEach(() => {
	dispose?.()
	vi.restoreAllMocks()
	for (const key of ["fullscreenElement", "fullscreenEnabled", "exitFullscreen"]) {
		Reflect.deleteProperty(document, key)
	}
	Reflect.deleteProperty(document.documentElement, "requestFullscreen")
	document.body.replaceChildren()
})

function setup(enabled = true) {
	document.body.innerHTML = '<header><button id="btn-kill-switch">Panic</button></header>'
	let fullscreen: Element | null = null
	Object.defineProperties(document, {
		fullscreenElement: { configurable: true, get: () => fullscreen },
		fullscreenEnabled: { configurable: true, get: () => enabled }
	})
	const setFullscreen = (element: Element | null) => {
		fullscreen = element
		document.dispatchEvent(new Event(EVENT_FULLSCREEN_CHANGE))
	}
	const enter = vi.fn(async () => setFullscreen(document.documentElement))
	const exit = vi.fn(async () => setFullscreen(null))
	Object.defineProperty(document.documentElement, "requestFullscreen", {
		configurable: true,
		value: enter
	})
	Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit })
	dispose = createAppFullscreen(document)
	const button = document.getElementById("btn-app-fullscreen") as HTMLButtonElement
	return { button, enter, exit, setFullscreen }
}

it("enters whole-document fullscreen and exits from the same control beside Panic", async () => {
	const { button, enter, exit } = setup()
	expect(button.closest("ag-button")?.nextElementSibling?.id).toBe("btn-kill-switch")
	button.click()
	await vi.waitFor(() => expect(button.disabled).toBe(false))
	expect(enter).toHaveBeenCalledOnce()
	expect(button.textContent).toBe("Exit fullscreen")
	expect(button.getAttribute("aria-pressed")).toBe("true")
	button.click()
	await vi.waitFor(() => expect(button.disabled).toBe(false))
	expect(exit).toHaveBeenCalledOnce()
	expect(button.textContent).toBe("Fullscreen")
})

it("tracks external exits such as Escape", () => {
	const { button, setFullscreen } = setup()
	setFullscreen(document.documentElement)
	setFullscreen(null)
	expect(button.getAttribute("aria-pressed")).toBe("false")
	expect(button.textContent).toBe("Fullscreen")
})

it("disables fullscreen when the browser disallows it", () => {
	const { button, enter } = setup(false)
	button.click()
	expect(button.disabled).toBe(true)
	expect(enter).not.toHaveBeenCalled()
})

it("reports a failed request and allows retrying", async () => {
	const { button, enter } = setup()
	vi.spyOn(console, "warn").mockImplementation(() => {})
	enter.mockRejectedValueOnce(new Error("Denied"))
	button.click()
	await vi.waitFor(() => expect(button.disabled).toBe(false))
	expect(document.querySelector('[role="status"]')?.textContent).toContain("Please try again")
	expect(button.getAttribute("aria-pressed")).toBe("false")
	button.click()
	await vi.waitFor(() => expect(button.textContent).toBe("Exit fullscreen"))
})