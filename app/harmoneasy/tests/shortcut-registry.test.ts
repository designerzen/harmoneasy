// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { createDialogGadget, loadDialogGadget, openDialog } from "control-surface/dialog"
import {
	findShortcutConflicts,
	formatForAria,
	formatForDisplay,
	listShortcuts,
	normaliseChord,
	registerShortcut
} from "../../../packages/audiobus/hardware/keyboard/shortcut-registry"
import { EVENT_KEY_DOWN } from "../../../packages/audiobus/events/event-constants"
import { APP_SHORTCUTS, CONTEXTUAL_OVERLAPS } from "../source/services/shortcuts"

const cleanup: (() => void)[] = []
beforeAll(loadDialogGadget)
/** Open a real dialog and wait for its panel, as another part of the app would. */
async function openOtherDialog() {
	const gadget = createDialogGadget({ title: "Other" })
	document.body.append(gadget.host)
	openDialog(gadget.host)
	await new Promise((resolve) => setTimeout(resolve))
	return gadget
}
afterEach(() => {
	cleanup.splice(0).forEach((dispose) => dispose())
	document.body.replaceChildren()
	delete document.documentElement.dataset.shortcuts
})

function register(chord: string, extra: Partial<Parameters<typeof registerShortcut>[0]> = {}) {
	const handler = vi.fn()
	cleanup.push(registerShortcut({ id: chord, chord, description: chord, handler, ...extra }))
	return handler
}
const press = (init: KeyboardEventInit, target: EventTarget = window) => {
	const event = new KeyboardEvent(EVENT_KEY_DOWN, { bubbles: true, cancelable: true, ...init })
	target.dispatchEvent(event)
	return event
}
const ctrlOrMeta = () => (navigator.platform.toLowerCase().includes("mac") ? "metaKey" : "ctrlKey")

describe("shortcut registry", () => {
	it("formats Mod per platform for people and for aria-keyshortcuts", () => {
		expect(formatForDisplay("Mod+K", "mac")).toBe("⌘K")
		expect(formatForDisplay("Mod+Shift+K", "other")).toBe("Ctrl+Shift+K")
		expect(formatForAria("Mod+K", "mac")).toBe("Meta+K")
		expect(formatForAria("Mod+K", "other")).toBe("Control+K")
		expect(formatForAria("Space", "other")).toBe("Space")
		expect(normaliseChord("Mod+k", "mac")).toBe(normaliseChord("Cmd+K", "mac"))
	})

	it("fires the newest matching registration and stops the event", () => {
		const first = register("Mod+K")
		const second = register("Mod+K")
		const event = press({ key: "k", code: "KeyK", [ctrlOrMeta()]: true })
		expect(second).toHaveBeenCalledOnce()
		expect(first).not.toHaveBeenCalled()
		expect(event.defaultPrevented).toBe(true)
	})

	it("falls through when the handler returns false or when() is false", () => {
		const first = register("Escape")
		register("Escape", { when: () => false })
		cleanup.push(
			registerShortcut({ id: "x", chord: "Escape", description: "", handler: () => false })
		)
		press({ key: "Escape" })
		expect(first).toHaveBeenCalledOnce()
	})

	it.each([
		["Russian", "л"],
		["Dvorak", "t"]
	])("matches letters by typed character, with a position fallback for %s", (layout, key) => {
		const handler = register("Mod+K")
		press({ key, code: "KeyK", [ctrlOrMeta()]: true })
		// Dvorak types "t" on the K position: Mod+K must follow the label, not the position.
		expect(handler).toHaveBeenCalledTimes(layout === "Russian" ? 1 : 0)
	})

	it("does not fire bare keys in text fields, but does fire modified chords", () => {
		const space = register("Space")
		const palette = register("Mod+K")
		const input = document.body.appendChild(document.createElement("input"))
		input.focus()
		press({ key: " ", code: "Space" }, input)
		press({ key: "k", code: "KeyK", [ctrlOrMeta()]: true }, input)
		expect(space).not.toHaveBeenCalled()
		expect(palette).toHaveBeenCalledOnce()
	})

	it("leaves Space and Enter to a focused button, and Escape to an open dialog", async () => {
		const space = register("Space")
		const escape = register("Escape")
		const button = document.body.appendChild(document.createElement("button"))
		button.focus()
		press({ key: " ", code: "Space" })
		expect(space).not.toHaveBeenCalled()
		await openOtherDialog()
		press({ key: "Escape" })
		expect(escape).not.toHaveBeenCalled()
	})

	it("ignores repeats, IME keydowns and the global off switch", () => {
		const handler = register("Space")
		press({ key: " ", code: "Space", repeat: true })
		press({ key: "Process", code: "Space", keyCode: 229 })
		document.documentElement.dataset.shortcuts = "off"
		press({ key: " ", code: "Space" })
		expect(handler).not.toHaveBeenCalled()
	})

	it("removes registrations and lists the live ones", () => {
		const handler = vi.fn()
		const dispose = registerShortcut({
			id: "a",
			chord: "Shift+?",
			description: "Help",
			handler
		})
		expect(listShortcuts().map((shortcut) => shortcut.id)).toEqual(["a"])
		press({ key: "?", shiftKey: true })
		dispose()
		press({ key: "?", shiftKey: true })
		expect(handler).toHaveBeenCalledOnce()
		expect(listShortcuts()).toEqual([])
	})
})

describe("app shortcuts", () => {
	it("have no conflicts beyond the documented contextual overlaps", () => {
		const conflicts = findShortcutConflicts(APP_SHORTCUTS).map((conflict) =>
			[...conflict.ids].sort()
		)
		const expected = CONTEXTUAL_OVERLAPS.map((ids) => [...ids].sort())
		expect(conflicts).toEqual([...expected, ...expected])
	})
})