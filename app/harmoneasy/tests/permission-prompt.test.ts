// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { EVENT_DEVICES_AWAITING_PERMISSION } from "../../../packages/audiobus/events/event-constants"
import type { MediaPermission } from "../../../packages/audiobus/io/media-permissions"
import { createPermissionPrompt } from "../source/services/permission-prompt"

function fakeManager(initial: Array<{ device: object; permissions: MediaPermission[] }>) {
	let waiting = initial
	const manager = Object.assign(new EventTarget(), {
		devicesAwaitingPermission: () => waiting,
		startDevicesAwaitingPermission: vi.fn(async (permission?: MediaPermission) => {
			waiting = waiting.filter(
				(entry) => permission && !entry.permissions.includes(permission)
			)
			manager.dispatchEvent(new Event(EVENT_DEVICES_AWAITING_PERMISSION))
		})
	})
	return { manager, set: (next: typeof initial) => (waiting = next) }
}
const buttons = (root: HTMLElement) =>
	[...root.querySelectorAll("button")].map((button) => button.textContent)

afterEach(() => {
	document.body.replaceChildren()
})

describe("permission prompt", () => {
	it("stays hidden until devices wait for the microphone or camera", () => {
		const { manager, set } = fakeManager([])
		const prompt = createPermissionPrompt(manager)
		expect(prompt.element.hidden).toBe(true)
		set([{ device: {}, permissions: ["microphone"] }])
		manager.dispatchEvent(new Event(EVENT_DEVICES_AWAITING_PERMISSION))
		expect(prompt.element.hidden).toBe(false)
		expect(prompt.element.getAttribute("role")).toBe("region")
		expect(document.body.contains(prompt.element)).toBe(true)
		expect(buttons(prompt.element)).toEqual(["Allow microphone", "Not now"])
		expect(prompt.element.textContent).toContain("singing or clapping")
	})

	it("starts the waiting devices for that permission from the click", async () => {
		const { manager } = fakeManager([
			{ device: {}, permissions: ["microphone"] },
			{ device: {}, permissions: ["camera"] }
		])
		const prompt = createPermissionPrompt(manager)
		expect(buttons(prompt.element)).toEqual(["Allow microphone", "Allow camera", "Not now"])
		prompt.element.querySelector("button")!.click()
		await vi.waitFor(() =>
			expect(manager.startDevicesAwaitingPermission).toHaveBeenCalledWith("microphone")
		)
		await vi.waitFor(() => expect(buttons(prompt.element)).toEqual(["Allow camera", "Not now"]))
	})

	it("explains when the browser still says no, and hides on Not now", async () => {
		const { manager } = fakeManager([{ device: {}, permissions: ["camera"] }])
		manager.startDevicesAwaitingPermission.mockResolvedValue(undefined)
		const prompt = createPermissionPrompt(manager)
		prompt.element.querySelector("button")!.click()
		await vi.waitFor(() => expect(prompt.element.textContent).toContain("site settings"))
		;[...prompt.element.querySelectorAll("button")].at(-1)!.click()
		expect(prompt.element.hidden).toBe(true)
	})

	it("is removed on destroy", () => {
		const { manager } = fakeManager([{ device: {}, permissions: ["microphone"] }])
		const prompt = createPermissionPrompt(manager)
		prompt.destroy()
		expect(document.body.contains(prompt.element)).toBe(false)
		const before = prompt.element.childElementCount
		manager.dispatchEvent(new Event(EVENT_DEVICES_AWAITING_PERMISSION))
		expect(prompt.element.childElementCount).toBe(before)
	})
})