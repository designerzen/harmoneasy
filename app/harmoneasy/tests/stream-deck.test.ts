// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import InputStreamDeck from "../../../packages/audiobus/io/inputs/input-stream-deck"
import { createInputById } from "../../../packages/audiobus/io/input-factory"
import {
	applyControl,
	controlStrip,
	deckLayout,
	type DeckState
} from "../../../packages/audiobus/io/stream-deck-layout"
import { keySvg } from "../../../packages/audiobus/io/stream-deck-render"
import {
	deckHotkey,
	deckPosition,
	deckShortcut,
	DECK_SHORTCUT_ROWS,
	DECK_NAVIGATION,
	deckNavigationHotkey
} from "../../../packages/audiobus/io/stream-deck-keys"
import { addKeyboardDownEvents } from "../../../packages/audiobus/hardware/keyboard/keyboard"
import { INPUT_EVENT } from "../../../packages/audiobus/events/event-constants"
import { NOTE_OFF, NOTE_ON } from "../../../packages/audiobus/commands/commands"

const xl: DeckState = { mode: "pads", root: 48, scale: "major", columns: 8, rows: 4 }
const labels = (state: DeckState, row: number) =>
	deckLayout(state)
		.filter((key) => key.row === row)
		.map((key) => key.label)

describe("Stream Deck layouts", () => {
	it("turns the last row into a control strip and plays on the rest", () => {
		const keys = deckLayout(xl)
		expect(keys).toHaveLength(32)
		expect(keys.filter((key) => key.row === 3).every((key) => key.kind === "control")).toBe(
			true
		)
		expect(keys.filter((key) => key.row < 3).every((key) => key.kind === "play")).toBe(true)
		expect(labels(xl, 3)).toEqual([
			"HOME",
			"DRUMS",
			"CHORDS",
			"NOTES",
			"SAMPLES",
			"OCT −",
			"OCT +",
			"SILENCE"
		])
	})

	it("fits the control strip to narrow decks", () => {
		expect(controlStrip(5)).toHaveLength(5)
		expect(controlStrip(4)).toEqual(["mode-next", "octave-down", "octave-up"])
		expect(controlStrip(3)).toEqual(["mode-next", "octave-down", "octave-up"])
		const mini = deckLayout({ ...xl, columns: 3, rows: 2 })
		expect(mini).toHaveLength(6)
		expect(mini.slice(3).map((key) => key.control)).toEqual([
			"mode-next",
			"octave-down",
			"octave-up"
		])
	})

	it("lays single-note pads out from the bottom left with numeric triggers", () => {
		expect(labels(xl, 2)).toEqual(["C3", "C#3", "D3", "D#3", "E3", "F3", "F#3", "G3"])
		expect(deckLayout(xl)[2 * 8 + 4].notes).toEqual([52])
		expect(deckLayout(xl)[1 * 8].notes).toEqual([56])
		expect(deckLayout(xl)[2 * 8].trigger).toBe("1")
	})

	it("places the kick, snare and hats on the bottom row of the drum pads", () => {
		const drums = { ...xl, mode: "drums" as const }
		expect(labels(drums, 2).slice(0, 4)).toEqual(["KICK", "SNARE", "HAT", "OPEN"])
		expect(deckLayout(drums)[2 * 8].notes).toEqual([36])
	})

	it("stacks triads, sevenths and ninths in the chord grid", () => {
		const chords = { ...xl, mode: "chords" as const }
		expect(labels(chords, 2).slice(0, 7)).toEqual(["C", "Dm", "Em", "F", "G", "Am", "Bdim"])
		expect(labels(chords, 1).slice(0, 7)).toEqual([
			"Cmaj7",
			"Dm7",
			"Em7",
			"Fmaj7",
			"G7",
			"Am7",
			"Bm7b5"
		])
		expect(labels(chords, 0)[4]).toBe("G9")
		expect(deckLayout(chords)[0].notes).toEqual([48, 52, 55, 59, 62])
	})

	it("runs the notes up the scale a row at a time", () => {
		const notes = { ...xl, mode: "notes" as const }
		expect(labels(notes, 2)).toEqual(["C", "D", "E", "F", "G", "A", "B", "C"])
		expect(deckLayout(notes)[2 * 8].notes).toEqual([48])
		expect(deckLayout(notes)[1 * 8].notes).toEqual([60])
	})

	it("leaves unused drum pads empty and never exceeds the MIDI range", () => {
		const drums = deckLayout({ ...xl, mode: "drums", columns: 3, rows: 2 })
		expect(drums.filter((key) => key.kind === "play")).toHaveLength(3)
		for (const mode of ["pads", "drums", "chords", "notes", "samples"] as const) {
			for (const key of deckLayout({ ...xl, mode, root: 96 })) {
				for (const note of key.notes) {
					expect(note).toBeGreaterThanOrEqual(0)
				}
			}
		}
	})

	it("applies controls to the mode and root", () => {
		expect(applyControl(xl, "mode-drums").mode).toBe("drums")
		expect(applyControl(xl, "mode-next").mode).toBe("drums")
		expect(applyControl(xl, "octave-up").root).toBe(60)
		expect(applyControl({ ...xl, root: 12 }, "octave-down").root).toBe(12)
		expect(applyControl(xl, "root-up").root).toBe(49)
	})
})

describe("Stream Deck key images", () => {
	it("draws a valid SVG and escapes label text", () => {
		const svg = keySvg({ ...deckLayout(xl)[0], label: `<b>&"'`, sub: "x" })
		expect(svg.startsWith("<svg")).toBe(true)
		expect(svg).not.toContain("<b>")
		expect(svg).toContain("&#60;b&#62;")
	})

	it("looks different when lit", () => {
		const key = deckLayout(xl)[0]
		expect(keySvg(key, true)).not.toBe(keySvg(key, false))
	})
})

describe("Stream Deck keyboard shortcuts", () => {
	it("uses 32 distinct shortcuts made entirely from F13–F24", () => {
		expect(new Set(DECK_SHORTCUT_ROWS.flat()).size).toBe(32)
		for (let row = 0; row < 4; row++) {
			for (let column = 0; column < 8; column++) {
				const hotkey = deckHotkey(column, row)!
				expect(hotkey.code).toMatch(/^F(1[3-9]|2[0-4])$/)
				expect(deckPosition(hotkey, 8, 4)).toEqual({ column, row })
				expect(deckShortcut(hotkey)).toBe(DECK_SHORTCUT_ROWS[row][column])
			}
		}
		expect(deckHotkey(8, 0)).toBeUndefined()
	})

	it("only recognises exact shortcuts that exist on a deck of that size", () => {
		expect(deckPosition(deckHotkey(1, 2)!, 5, 3)).toEqual({ column: 1, row: 2 })
		expect(deckPosition(deckHotkey(7, 2)!, 5, 3)).toBeUndefined()
		expect(deckPosition(deckHotkey(0, 3)!, 3, 2)).toBeUndefined()
		expect(deckPosition({ ...deckHotkey(0, 0)!, code: "KeyQ" }, 8, 4)).toBeUndefined()
		expect(deckPosition({ ...deckHotkey(0, 0)!, shiftKey: true }, 8, 4)).toBeUndefined()
		expect(deckPosition({ ...deckHotkey(0, 0)!, metaKey: true }, 8, 4)).toBeUndefined()
	})

	it("announces the function key and its modifier bank", () => {
		expect(deckShortcut(deckHotkey(0, 0)!)).toBe("F13")
		expect(deckShortcut(deckHotkey(0, 2)!)).toBe("Control+F17")
		expect(deckShortcut(deckHotkey(0, 3)!)).toBe("Control+Alt+F13")
	})
})

const devices: InputStreamDeck[] = []
function setup(options = {}) {
	const input = new InputStreamDeck({
		now: () => 3,
		minimumNote: 0,
		screen: "play",
		mode: "chords",
		...options
	})
	devices.push(input)
	const received: any[] = []
	input.addEventListener(INPUT_EVENT, (event) => received.push((event as any).command))
	return { input, received }
}
const chord = { ctrlKey: true }
const cleanup: Array<() => void> = []
const down = (code: string, init: KeyboardEventInit = chord) =>
	window.dispatchEvent(
		new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true, ...init })
	)
// The modifiers are usually let go first, so a real key-up carries none.
const up = (code: string, init: KeyboardEventInit = {}) =>
	window.dispatchEvent(new KeyboardEvent("keyup", { code, key: code, bubbles: true, ...init }))
const noteOns = (received: any[]) => received.filter((c) => c.type === NOTE_ON).map((c) => c.number)
const noteOffs = (received: any[]) =>
	received.filter((c) => c.type === NOTE_OFF).map((c) => c.number)

afterEach(() => {
	cleanup.splice(0).forEach((dispose) => dispose())
	devices.splice(0).forEach((input) => input.destroy())
	document.body.replaceChildren()
	vi.useRealTimers()
})

describe("Stream Deck input", () => {
	it("is created by the input factory", async () => {
		const input = await createInputById("stream-deck")
		devices.push(input as InputStreamDeck)
		expect(input?.name).toBe("Stream Deck")
	})

	it("plays chords from on-screen keys and releases them", async () => {
		const { input, received } = setup()
		const panel = await input.createGui()
		document.body.append(panel)
		const keys = panel.querySelectorAll<HTMLButtonElement>(".stream-deck-key")
		expect(keys).toHaveLength(32)
		input.press("a", 0, 2)
		expect(noteOns(received)).toEqual([48, 52, 55])
		input.release("a")
		expect(noteOffs(received)).toEqual([48, 52, 55])
		expect(keys[2 * 8].getAttribute("aria-label")).toBe("C KEY 1")
		expect(keys[0].getAttribute("aria-keyshortcuts")).toBe("F13")
	})

	it("plays the key a Stream Deck sends, and releases it when the key comes up", () => {
		const { received } = setup()
		// Row 3 (counting from 1), column 5: the G chord. The deck sends Control+F21.
		down("F21")
		expect(noteOns(received)).toEqual([55, 59, 62])
		expect(noteOffs(received)).toEqual([])
		up("F21")
		expect(noteOffs(received)).toEqual([55, 59, 62])
	})

	it("ignores QWERTY keys, unsupported modifiers and repeats", () => {
		const { received } = setup()
		down("KeyG", {})
		down("F21", { ctrlKey: true, altKey: true })
		down("F21", { ...chord, metaKey: true })
		down("Space", chord)
		expect(received).toHaveLength(0)
		down("F21")
		down("F21", { ...chord, repeat: true })
		expect(noteOns(received)).toHaveLength(3)
	})

	it("claims the shortcut so the browser does not act on it", () => {
		setup()
		const event = new KeyboardEvent("keydown", { code: "F13", key: "F13", cancelable: true })
		window.dispatchEvent(event)
		expect(event.defaultPrevented).toBe(true)
		const plain = new KeyboardEvent("keydown", { code: "KeyQ", cancelable: true })
		window.dispatchEvent(plain)
		expect(plain.defaultPrevented).toBe(false)
	})

	it("holds a tapped key for the minimum note length", () => {
		vi.useFakeTimers()
		const { received } = setup({ minimumNote: 200 })
		down("F17")
		up("F17")
		expect(noteOffs(received)).toEqual([])
		vi.advanceTimersByTime(199)
		expect(noteOffs(received)).toEqual([])
		vi.advanceTimersByTime(2)
		expect(noteOffs(received)).toEqual([48, 52, 55])
	})

	it("restarts a note that is tapped again before it ends", () => {
		vi.useFakeTimers()
		const { received } = setup({ minimumNote: 200 })
		down("F17")
		up("F17")
		down("F17")
		expect(noteOffs(received)).toEqual([48, 52, 55])
		expect(noteOns(received)).toHaveLength(6)
		vi.advanceTimersByTime(500)
		up("F17")
		vi.advanceTimersByTime(500)
		expect(noteOffs(received)).toHaveLength(6)
	})

	it("lights the on-screen key while the shortcut is held", async () => {
		const { input } = setup()
		const panel = await input.createGui()
		const image = () =>
			(panel.querySelectorAll(".stream-deck-key img")[2 * 8] as HTMLImageElement).src
		const idle = image()
		down("F17")
		expect(image()).not.toBe(idle)
		up("F17")
		expect(image()).toBe(idle)
	})

	it("changes mode from a control key and silences held notes", async () => {
		const { input, received } = setup()
		await input.createGui()
		input.press("held", 0, 2)
		// Row 4, column 2 is the DRUMS key: Control+Alt+F14.
		down("F14", { ctrlKey: true, altKey: true })
		expect(input.options.mode).toBe("drums")
		expect(noteOffs(received)).toHaveLength(3)
		down("F17")
		expect(received.at(-1)).toEqual(expect.objectContaining({ type: NOTE_ON, number: 36 }))
	})

	it("uses only the shortcuts belonging to the selected smaller deck", () => {
		const { received } = setup({ model: "standard" })
		down("F24")
		expect(received).toHaveLength(0)
		down("F22", {})
		expect(noteOns(received)).toHaveLength(3)
	})

	it("releases everything when the window loses focus and stops listening when destroyed", () => {
		const { input, received } = setup()
		down("F17")
		window.dispatchEvent(new Event("blur"))
		expect(noteOffs(received)).toEqual([48, 52, 55])
		input.destroy()
		down("F17")
		expect(noteOns(received)).toHaveLength(3)
	})
	it.each(["before", "after"])(
		"keeps every deck shortcut out of custom QWERTY bindings registered %s it",
		(order) => {
			const keyboard = vi.fn()
			const register = () =>
				cleanup.push(
					addKeyboardDownEvents(keyboard, undefined, {
						mode: "custom",
						bindings: Array.from({ length: 12 }, (_, index) => ({
							key: `F${index + 13}`,
							command: NOTE_ON,
							value: 60
						}))
					})
				)
			if (order === "before") {
				register()
			}
			setup({ model: "mini" })
			if (order === "after") {
				register()
			}
			for (let row = 0; row < 4; row++) {
				for (let column = 0; column < 8; column++) {
					const hotkey = deckHotkey(column, row)!
					down(hotkey.code, hotkey)
					up(hotkey.code)
				}
			}
			expect(keyboard).not.toHaveBeenCalled()
		}
	)

	it("leaves QWERTY letters playable while reserving numbers for the active bank", () => {
		const keyboard = vi.fn()
		cleanup.push(addKeyboardDownEvents(keyboard))
		const { received } = setup()
		down("KeyQ", { key: "q" })
		down("Digit2", { key: "2" })
		down("F17")
		up("KeyQ", { key: "Q", ctrlKey: true, altKey: true })
		up("Digit2", { key: "2", ctrlKey: true })
		up("F17")
		expect(keyboard.mock.calls.map((call) => call.slice(0, 3))).toEqual([
			[NOTE_ON, "q", 41],
			[NOTE_OFF, "q", 41]
		])
		expect(noteOns(received)).toEqual([50, 53, 57, 48, 52, 55])
		expect(noteOffs(received)).toEqual([50, 53, 57, 48, 52, 55])
	})

	it("ignores the old letter and number shortcuts", () => {
		const { received } = setup()
		for (const code of ["KeyQ", "KeyA", "Digit1", "Comma"]) {
			down(code, { ctrlKey: true, altKey: true, shiftKey: true })
			up(code)
		}
		expect(received).toHaveLength(0)
	})

	it("keeps minimum-length notes in separate modifier banks independent", () => {
		vi.useFakeTimers()
		const { received } = setup({ minimumNote: 200, mode: "notes" })
		down("F17", {})
		up("F17")
		vi.advanceTimersByTime(100)
		down("F17", { ctrlKey: true })
		up("F17")
		expect(noteOns(received)).toEqual([79, 48])
		vi.advanceTimersByTime(101)
		expect(noteOffs(received)).toEqual([79])
		vi.advanceTimersByTime(100)
		expect(noteOffs(received)).toEqual([79, 48])
	})
	it.each(["standard", "xl"])(
		"opens all five screens from Home on %s and returns with notes released",
		async (model) => {
			const { input, received } = setup({ model, screen: "menu" })
			const panel = await input.createGui()
			const home = input.layout()
			expect(
				home.filter((key) => key.control?.startsWith("mode-")).map((key) => key.control)
			).toEqual(["mode-pads", "mode-drums", "mode-chords", "mode-notes", "mode-samples"])
			for (const mode of ["pads", "drums", "chords", "notes", "samples"] as const) {
				const navigation = deckNavigationHotkey(`mode-${mode}`)
				down(navigation.code, navigation)
				expect(input.options.mode).toBe(mode)
				expect(input.options.screen).toBe("play")
				expect(
					panel.querySelector(".stream-deck-screen-title")!.textContent?.toLowerCase()
				).toBe(mode)
				const key = input.layout().find((key) => key.kind === "play")!
				input.press("test", key.column, key.row)
				const before = noteOns(received).length
				down(navigation.code, navigation)
				expect(noteOffs(received).length).toBeLessThan(before)
				const homeKey = input.layout().find((key) => key.control === "home")!
				input.press("home", homeKey.column, homeKey.row)
				expect(input.options.screen).toBe("menu")
				expect(noteOns(received).length).toBe(noteOffs(received).length)
			}
		}
	)

	it("uses MIDI channel 10 for drum hits and releases", () => {
		const { input, received } = setup({ mode: "drums" })
		input.press("kick", 0, 2)
		input.release("kick")
		expect(received).toEqual([
			expect.objectContaining({ type: NOTE_ON, number: 36, channel: 10 }),
			expect.objectContaining({ type: NOTE_OFF, number: 36, channel: 10 })
		])
	})

	it("claims every navigation shortcut before custom QWERTY bindings", () => {
		const keyboard = vi.fn()
		cleanup.push(
			addKeyboardDownEvents(keyboard, undefined, {
				mode: "custom",
				bindings: Array.from({ length: 12 }, (_, index) => ({
					key: `F${index + 13}`,
					command: NOTE_ON,
					value: 60
				}))
			})
		)
		setup()
		for (const control of Object.values(DECK_NAVIGATION)) {
			const hotkey = deckNavigationHotkey(control)
			down(hotkey.code, hotkey)
			up(hotkey.code)
		}
		expect(keyboard).not.toHaveBeenCalled()
	})
})