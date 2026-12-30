// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { EVENT_CHANGE, EVENT_CLICK, EVENT_KEY_DOWN } from "audiobus/events/event-constants"
import { EXPORT_FORMATS } from "audiobus/exporters/registry"
import { createAppMenu } from "../source/services/app-menu"
import { paletteControls } from "../source/services/command-palette"
import { domMidiTargets } from "../source/services/midi-control-panel"
import { createThemeControls } from "../source/services/theme"

const markup = readFileSync("index.html", "utf8")
let dispose: () => void
const bar = () => document.querySelector<HTMLElement>("#app-menu")!
const alias = (id: string) => bar().querySelector<HTMLElement>(`[data-control="${id}"]`)!
const control = (id: string) => document.getElementById(id) as HTMLButtonElement
const catchUp = () =>
	window.dispatchEvent(new KeyboardEvent(EVENT_KEY_DOWN, { key: "Control", ctrlKey: true }))

beforeEach(() => {
	const page = new DOMParser().parseFromString(markup, "text/html")
	page.querySelectorAll("script").forEach((script) => script.remove())
	document.body.innerHTML = page.body.innerHTML
	createThemeControls(document)
	dispose = createAppMenu(document)
})
afterEach(() => {
	dispose()
	localStorage.clear()
	delete document.documentElement.dataset.shortcuts
	document.body.replaceChildren()
})

it("gives every item a label, and every command an icon and a control that exists", () => {
	const exported = new Set(EXPORT_FORMATS.map(({ id }) => `btn-${id}-export`))
	for (const item of bar().querySelectorAll<HTMLElement>("button, a")) {
		const label = item.textContent!.trim()
		expect(label).not.toBe("")
		const onBar = item.parentElement!.parentElement!.parentElement === bar()
		if (!onBar && !item.dataset.select) {
			expect(item.querySelector(":scope > svg"), label).not.toBeNull()
		}
		const target = item.dataset.control
		if (target && !exported.has(target)) {
			expect(control(target), label).not.toBeNull()
		}
		if (item.dataset.shortcut && !item.hidden) {
			expect(item.dataset.hotkey, label).toBeTruthy()
		}
	}
	for (const id of exported) {
		expect(alias(id), id).not.toBeNull()
	}
})

it("mirrors the controls it presses", () => {
	const metronome = control("btn-metronome")
	expect(alias("btn-metronome").getAttribute("aria-disabled")).toBe("true")
	metronome.disabled = false
	const press = vi.fn(() => metronome.setAttribute("aria-pressed", "true"))
	metronome.addEventListener(EVENT_CLICK, press)
	catchUp()
	expect(alias("btn-metronome").getAttribute("aria-disabled")).toBe("false")
	alias("btn-metronome").click()
	expect(press).toHaveBeenCalledOnce()
	expect(alias("btn-metronome").getAttribute("aria-checked")).toBe("true")
})

it("shows Play or Stop, with their shared hotkey on whichever is shown", () => {
	const [play, stop] = [alias("btn-transport-start"), alias("btn-transport-stop")]
	expect([play.hidden, stop.hidden]).toEqual([false, true])
	expect([play.dataset.hotkey, stop.dataset.hotkey]).toEqual(["Mod+Enter", undefined])
	control("btn-transport-start").hidden = true
	control("btn-transport-stop").hidden = false
	catchUp()
	expect([play.hidden, stop.hidden]).toEqual([true, false])
	expect([play.dataset.hotkey, stop.dataset.hotkey]).toEqual([undefined, "Mod+Enter"])
})

it("chooses the theme through the settings field", () => {
	const changed = vi.fn()
	control("theme-mode").addEventListener(EVENT_CHANGE, changed)
	const dark = bar().querySelector<HTMLElement>('[data-select="theme-mode"][data-value="dark"]')!
	dark.click()
	expect(changed).toHaveBeenCalledOnce()
	expect(document.documentElement.dataset.themeMode).toBe("dark")
	expect(dark.getAttribute("aria-checked")).toBe("true")
})

it("turns its hotkeys off with the app's keyboard shortcuts", () => {
	expect(bar().hasAttribute("no-hotkeys")).toBe(false)
	document.documentElement.dataset.shortcuts = "off"
	catchUp()
	expect(bar().hasAttribute("no-hotkeys")).toBe(true)
})

it("offers each control once to the command palette and MIDI mapping", () => {
	control("btn-metronome").disabled = false
	catchUp()
	const listed = paletteControls(document)
		.map(({ element }) => element)
		.filter((element) => bar().contains(element))
	expect(listed.map(({ id }) => id)).toContain("btn-import")
	expect(listed.some((element) => element.matches("[data-control], [data-select]"))).toBe(false)
	expect(listed.some((element) => element.nextElementSibling)).toBe(false)
	const targets = domMidiTargets(document).map(({ id }) => id)
	expect(targets).toContain("app:btn-import")
	expect(targets).toContain("app:btn-metronome")
	expect(targets.some((id) => id.startsWith("app-menu:") && !id.includes("DAW plugin"))).toBe(
		false
	)
})