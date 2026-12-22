// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import {
	closeDialog,
	createDialogGadget,
	loadDialogGadget,
	openDialog
} from "control-surface/dialog"
import InputStreamDeck from "../../../packages/audiobus/io/inputs/input-stream-deck"
import InputPads from "../../../packages/audiobus/io/inputs/input-pads"
import { deckNavigationHotkey } from "../../../packages/audiobus/io/stream-deck-keys"
import { addKeyboardDownEvents } from "../../../packages/audiobus/hardware/keyboard/keyboard"
import { NOTE_ON, NOTE_OFF } from "../../../packages/audiobus/commands/commands"
import {
	INPUT_EVENT,
	EVENT_CHECKED_CHANGE,
	EVENT_SUBMIT,
	EVENT_VALUE_CHANGE
} from "../../../packages/audiobus/events/event-constants"

const cleanup: Array<() => void> = []
const send = (type: string, key: string, code: string, extra: KeyboardEventInit = {}) =>
	window.dispatchEvent(
		new KeyboardEvent(type, { key, code, cancelable: true, bubbles: true, ...extra })
	)
const down = (key: string, extra: KeyboardEventInit = {}) =>
	send("keydown", key, `Digit${key}`, extra)
const up = (key: string) => send("keyup", key, `Digit${key}`)
const select = (mode: "pads" | "chords" | "samples" | "drums" | "notes") => {
	const hotkey = deckNavigationHotkey(`mode-${mode}`)
	send("keydown", hotkey.code, hotkey.code, hotkey)
}
function setup(mode = "pads", banks = {}) {
	const input = new InputStreamDeck({ mode, banks, screen: "play", minimumNote: 0, root: 48 })
	cleanup.push(() => input.destroy())
	const received: any[] = []
	input.addEventListener(INPUT_EVENT, (event) => received.push((event as any).command))
	return { input, received }
}
const ons = (received: any[]) =>
	received
		.filter((command) => command.type === NOTE_ON)
		.map((command) => [command.number, command.channel])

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
	cleanup
		.splice(0)
		.reverse()
		.forEach((dispose) => dispose())
	document.body.replaceChildren()
	delete document.documentElement.dataset.shortcuts
	vi.useRealTimers()
	vi.restoreAllMocks()
})

describe("numbered pad banks", () => {
	it.each(["before", "after"])(
		"routes numbers only to the selected bank with QWERTY registered %s it",
		(order) => {
			const keyboard = vi.fn()
			const register = () => cleanup.push(addKeyboardDownEvents(keyboard))
			if (order === "before") {
				register()
			}
			const { received } = setup()
			if (order === "after") {
				register()
			}
			for (const mode of ["pads", "chords", "samples"] as const) {
				select(mode)
				down("2")
				up("2")
			}
			expect(ons(received)).toEqual([
				[49, 1],
				[50, 1],
				[53, 1],
				[57, 1],
				[61, 2]
			])
			expect(received.filter((command) => command.type === NOTE_OFF)).toHaveLength(5)
			expect(keyboard).not.toHaveBeenCalled()
			send("keydown", "q", "KeyQ")
			send("keyup", "q", "KeyQ")
			expect(keyboard.mock.calls.map((call) => call.slice(0, 3))).toEqual([
				[NOTE_ON, "q", 41],
				[NOTE_OFF, "q", 41]
			])
		}
	)

	it("keeps each bank's mapping independent and restores saved mappings", () => {
		const { input, received } = setup()
		input.setPad(0, { label: "Bass", trigger: "0", notes: [36] })
		select("chords")
		input.setPad(0, { label: "Sus", trigger: "0", notes: [48, 53, 55] })
		select("samples")
		input.setPad(0, { label: "Voice", trigger: "0", notes: [72] })
		const saved = structuredClone(input.options.banks)
		for (const mode of ["pads", "chords", "samples"] as const) {
			select(mode)
			down("0")
			up("0")
		}
		expect(ons(received)).toEqual([
			[36, 1],
			[48, 1],
			[53, 1],
			[55, 1],
			[72, 2]
		])
		expect(() => input.setPad(0, { trigger: "2", notes: [60] })).toThrow("already belongs")
		input.destroy()
		const restored = setup("samples", saved)
		down("0")
		up("0")
		expect(ons(restored.received)).toEqual([[72, 2]])
		expect(restored.input.layout().find((key) => key.padIndex === 0)?.label).toBe("Voice")
	})

	it("does not consume numbers on Home or the non-bank screens", () => {
		const keyboard = vi.fn()
		cleanup.push(addKeyboardDownEvents(keyboard))
		const { input, received } = setup()
		const home = deckNavigationHotkey("home")
		send("keydown", home.code, home.code, home)
		down("2")
		up("2")
		for (const mode of ["drums", "notes"] as const) {
			select(mode)
			down("2")
			up("2")
		}
		expect(received).toHaveLength(0)
		expect(keyboard.mock.calls.filter((call) => call[0] === NOTE_ON)).toHaveLength(3)
		expect(input.options.mode).toBe("notes")
	})

	it("protects text editing, dialogs and modifiers, and suppresses repeat notes", async () => {
		const { received } = setup()
		const field = document.body.appendChild(document.createElement("input"))
		field.focus()
		down("1")
		up("1")
		field.remove()
		const dialog = await openOtherDialog()
		down("1")
		up("1")
		closeDialog(dialog.host)
		dialog.host.remove()
		await new Promise((resolve) => setTimeout(resolve))
		for (const extra of [
			{ ctrlKey: true },
			{ altKey: true },
			{ shiftKey: true },
			{ isComposing: true }
		]) {
			down("1", extra)
			up("1")
		}
		document.documentElement.dataset.shortcuts = "off"
		down("1")
		up("1")
		delete document.documentElement.dataset.shortcuts
		expect(received).toHaveLength(0)
		down("1")
		down("1", { repeat: true })
		up("1")
		expect(ons(received)).toEqual([[48, 1]])
	})

	it("plays with a focused performance pad and releases on bank changes and blur", async () => {
		const { input, received } = setup("samples")
		document.body.append(await input.createGui())
		const button = document.querySelector<HTMLButtonElement>(".stream-deck-key:not(:disabled)")!
		button.focus()
		down("1")
		expect(ons(received)).toEqual([[60, 2]])
		select("pads")
		expect(received.at(-1)).toMatchObject({ type: NOTE_OFF, number: 60, channel: 2 })
		down("1")
		window.dispatchEvent(new Event("blur"))
		expect(received.at(-1)).toMatchObject({ type: NOTE_OFF, number: 48, channel: 1 })
	})

	it("edits a pad using gadgets and saves its mapping", async () => {
		const { input } = setup()
		const panel = await input.createGui()
		document.body.append(panel)
		panel
			.querySelector("ui-switch")!
			.dispatchEvent(new CustomEvent(EVENT_CHECKED_CHANGE, { detail: { value: true } }))
		input.press("edit", 0, 2)
		await new Promise((resolve) => setTimeout(resolve))
		const dialog = document.querySelector<HTMLElement>("ui-dialog-content[data-open]")!
		expect(dialog.querySelectorAll("ag-input")).toHaveLength(3)
		const fields = dialog.querySelectorAll<HTMLInputElement>("ag-input input")
		fields[0].value = "Bell"
		fields[1].value = "0"
		fields[2].value = "72, 79"
		dialog.querySelector("form")!.dispatchEvent(new Event(EVENT_SUBMIT, { cancelable: true }))
		expect(input.options.banks.pads[0]).toEqual({
			label: "Bell",
			trigger: "0",
			notes: [72, 79]
		})
	})

	it("uses the same bindings and active-bank behavior in the existing Pads input", async () => {
		vi.useFakeTimers()
		const input = new InputPads({ mode: "pads" })
		cleanup.push(() => input.destroy())
		const received: any[] = []
		input.addEventListener(INPUT_EVENT, (event) => received.push((event as any).command))
		const panel = await input.createGui()
		document.body.append(panel)
		expect(panel.querySelector("select")).toBeNull()
		expect(panel.querySelector("ag-select")).not.toBeNull()
		input.setPad(0, { label: "Custom", trigger: "0", notes: [65] })
		down("0")
		up("0")
		vi.advanceTimersByTime(121)
		panel
			.querySelector("ui-select")!
			.dispatchEvent(new CustomEvent(EVENT_VALUE_CHANGE, { detail: { value: "samples" } }))
		down("1")
		up("1")
		vi.advanceTimersByTime(121)
		expect(ons(received)).toEqual([
			[65, 1],
			[60, 2]
		])
		expect(
			received
				.filter((command) => command.type === NOTE_OFF)
				.map((command) => command.channel)
		).toEqual([1, 2])
	})
})