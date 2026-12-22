// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
	closeDialog,
	createDialogGadget,
	isDialogOpen,
	loadDialogGadget,
	openDialog
} from "control-surface/dialog"
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { createCommandPalette } from "../source/services/command-palette"
import type { SelectGadget, SliderGadget } from "../source/libs/gadget-controls"
import { defineGadgetStubs } from "./gadget-stubs"
import {
	EVENT_BLUR,
	EVENT_CHANGE,
	EVENT_CLICK,
	EVENT_INPUT,
	EVENT_KEY_DOWN,
	EVENT_KEY_UP,
	EVENT_SUBMIT
} from "../../../packages/audiobus/events/event-constants"

const markup = readFileSync(resolve("index.html"), "utf8")
let lifetime: AbortController
const settled = () => new Promise((resolve) => setTimeout(resolve))
const palette = () => document.querySelector<HTMLElement>("#command-palette")!
const search = () => document.querySelector<HTMLInputElement>("#command-search")!
const value = () =>
	document.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
		"#command-value"
	)!
const status = () => document.getElementById("command-status")!.textContent
const rows = () => [...document.querySelectorAll<HTMLElement>('#command-results [role="option"]')]
const key = (key: string, target: EventTarget = search(), modifiers = {}) => {
	const event = new KeyboardEvent(EVENT_KEY_DOWN, {
		key,
		bubbles: true,
		cancelable: true,
		...modifiers
	})
	target.dispatchEvent(event)
	return event
}
const find = (query: string) => {
	search().value = query
	search().dispatchEvent(new Event(EVENT_INPUT, { bubbles: true }))
}
const apply = () =>
	document
		.querySelector("#command-editor")!
		.dispatchEvent(new Event(EVENT_SUBMIT, { bubbles: true, cancelable: true }))

beforeAll(loadDialogGadget)
beforeEach(() => {
	defineGadgetStubs()
	lifetime = new AbortController()
	const page = new DOMParser().parseFromString(markup, "text/html")
	document.body.replaceChildren(page.querySelector("#command-palette")!.cloneNode(true))
	document.body.insertAdjacentHTML(
		"beforeend",
		`<button id="btn-command-palette">Commands</button>
        <ag-slider id="tempo" label="Tempo" min="10" max="303" value="120" units="BPM"></ag-slider>
        <label>Scale <select id="scale"><option value="major">Major</option><option value="minor">Minor</option><option disabled value="none">Disabled</option></select></label>
        <label><input id="enabled" type="checkbox">Enable metronome</label>
        <button id="play" title="Start playback">Play</button>`
	)
})
afterEach(() => {
	lifetime.abort()
	document.body.replaceChildren()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe("command palette", () => {
	it("ranks fuzzy results and runs the selected command with Enter", () => {
		document.body.insertAdjacentHTML("beforeend", '<button id="tempo-up">Tempo up</button>')
		const play = vi.fn()
		document.getElementById("play")!.addEventListener(EVENT_CLICK, play)
		createCommandPalette(document, lifetime.signal)()
		find("temop")
		expect(rows()[0].querySelector("strong")!.textContent).toBe("Tempo")
		expect(rows()).toHaveLength(2)
		key("ArrowDown")
		find("sp")
		expect(rows()[0].getAttribute("aria-selected")).toBe("true")
		expect(search().getAttribute("aria-activedescendant")).toBe(rows()[0].id)
		key("Enter")
		expect(play).toHaveBeenCalledTimes(1)
		expect(isDialogOpen(palette())).toBe(false)
	})

	it("opens with Mod+K and the button, filters and navigates results, and restores focus", async () => {
		const trigger = document.getElementById("btn-command-palette")!
		trigger.focus()
		createCommandPalette(document, lifetime.signal)
		expect(key("k", trigger, { ctrlKey: true }).defaultPrevented).toBe(true)
		expect(isDialogOpen(palette())).toBe(true)
		await settled()
		expect(document.activeElement).toBe(search())
		expect(rows()).toHaveLength(4)
		key("ArrowDown")
		expect(search().getAttribute("aria-activedescendant")).toBe(rows()[1].id)
		key("ArrowUp")
		key("ArrowUp")
		expect(rows().at(-1)!.getAttribute("aria-selected")).toBe("true")
		find("minor")
		expect(rows()).toHaveLength(1)
		expect(rows()[0].textContent).toContain("Scale")
		find("no such command")
		expect(rows()).toHaveLength(0)
		expect(search().hasAttribute("aria-activedescendant")).toBe(false)
		expect(status()).toContain("No matching commands")
		key("Enter")
		key("Escape")
		await settled()
		expect(isDialogOpen(palette())).toBe(false)
		expect(document.activeElement).toBe(trigger)
		key("K", trigger, { ctrlKey: true })
		expect(isDialogOpen(palette())).toBe(true)
		key("k", search(), { ctrlKey: true, repeat: true })
		expect(isDialogOpen(palette())).toBe(true)
		key("k", search(), { ctrlKey: true })
		expect(isDialogOpen(palette())).toBe(false)
		trigger.click()
		expect(isDialogOpen(palette())).toBe(true)
	})

	it("edits numeric values in their original units and preserves validation and native handlers", () => {
		const input = document.querySelector<SliderGadget>("#tempo")!
		const onInput = vi.fn(),
			onChange = vi.fn()
		input.addEventListener(EVENT_INPUT, onInput)
		input.addEventListener(EVENT_CHANGE, onChange)
		createCommandPalette(document, lifetime.signal)()
		find("tempo")
		key("Enter")
		const editor = value() as HTMLInputElement
		expect(editor.type).toBe("number")
		expect(editor.value).toBe("120")
		editor.value = "999"
		apply()
		expect(input.value).toBe(120)
		expect(editor.min).toBe("10")
		expect(editor.max).toBe("303")
		editor.value = "999"
		apply()
		expect(input.value).toBe(120)
		editor.value = "138"
		apply()
		expect(input.value).toBe(138)
		expect(onInput).toHaveBeenCalledTimes(1)
		expect(onChange).toHaveBeenCalledTimes(1)
		expect(status()).toContain("Tempo updated to 138")
		expect(isDialogOpen(palette())).toBe(true)
	})

	it("changes selects and toggles through existing events and closes before running an action", () => {
		const change = vi.fn()
		document.getElementById("scale")!.addEventListener(EVENT_CHANGE, change)
		const play = vi.fn(() => expect(isDialogOpen(palette())).toBe(false))
		document.getElementById("play")!.addEventListener(EVENT_CLICK, play)
		const open = createCommandPalette(document, lifetime.signal)
		open()
		find("scale")
		rows()[0].click()
		value().value = "minor"
		apply()
		expect((document.getElementById("scale") as HTMLSelectElement).value).toBe("minor")
		expect(change).toHaveBeenCalledTimes(1)
		find("metronome")
		key("Enter")
		expect((document.getElementById("enabled") as HTMLInputElement).checked).toBe(true)
		open()
		find("playback")
		key("Enter")
		expect(play).toHaveBeenCalledTimes(1)
	})

	it("discovers new device controls with nested labels and context and skips unavailable controls", () => {
		const open = createCommandPalette(document, lifetime.signal)
		open()
		document.body.insertAdjacentHTML(
			"beforeend",
			`<section data-midi-label="Synth">
            <label><span>Cutoff</span><input type="number" value="440"><small>Help text</small></label></section>
            <fieldset disabled><input aria-label="Disabled"></fieldset>
            <input type="hidden" aria-label="Hidden"><input type="file" aria-label="File"><input type="password" aria-label="Secret">
            <input readonly aria-label="Read only"><button style="display:none">Invisible</button>
            <div hidden><button>Hidden ancestor</button></div>
            <ag-dialog><ui-dialog><ui-dialog-content><button>Closed dialog</button></ui-dialog-content></ui-dialog></ag-dialog>`
		)
		find("synth cutoff")
		expect(rows()).toHaveLength(1)
		expect(rows()[0].textContent).not.toContain("Help text")
		find("")
		expect(rows().map((row) => row.querySelector("strong")!.textContent)).toEqual([
			"Tempo",
			"Scale",
			"Enable metronome",
			"Start playback",
			"Cutoff"
		])
		find("cutoff")
		key("Enter")
		document.querySelector("[data-midi-label]")!.remove()
		value().value = "800"
		apply()
		expect(status()).toContain("no longer available")
	})

	it("restricts commands to the originating dialog and supports text fields that commit on blur", async () => {
		const origin = createDialogGadget({ title: "Origin", dismissible: false })
		origin.content.insertAdjacentHTML(
			"beforeend",
			'<label>Name <input id="name" value="Original"></label>'
		)
		document.body.append(origin.host)
		const input = origin.content.querySelector<HTMLInputElement>("#name")!
		openDialog(origin.host, input)
		await settled()
		const blur = vi.fn()
		input.addEventListener(EVENT_BLUR, blur)
		input.focus()
		createCommandPalette(document, lifetime.signal)()
		expect(rows()).toHaveLength(1)
		key("Enter")
		value().value = "<script>just text</script>"
		apply()
		expect(input.value).toBe("<script>just text</script>")
		expect(blur).toHaveBeenCalled()
		expect(document.querySelector("script")).toBeNull()
	})

	it("keeps palette typing out of the musical keyboard and ignores composition and unrelated shortcuts", () => {
		createCommandPalette(document, lifetime.signal)
		key("k", window, { altKey: true, ctrlKey: true })
		key("k", window, { ctrlKey: true, isComposing: true })
		expect(isDialogOpen(palette())).toBe(false)
		key("k", window, { ctrlKey: true })
		const down = vi.fn(),
			up = vi.fn()
		window.addEventListener(EVENT_KEY_DOWN, down, { signal: lifetime.signal })
		window.addEventListener(EVENT_KEY_UP, up, { signal: lifetime.signal })
		key("a")
		search().dispatchEvent(new KeyboardEvent(EVENT_KEY_UP, { key: "a", bubbles: true }))
		expect(down).not.toHaveBeenCalled()
		expect(up).not.toHaveBeenCalled()
		find("tempo")
		key("Enter", search(), { isComposing: true })
		expect(value()).toBeNull()
	})

	it("updates React controlled selects, text fields and blur handlers", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
		const host = document.createElement("div")
		document.body.append(host)
		const reactRoot = createRoot(host)
		const change = vi.fn(),
			blur = vi.fn(),
			textChange = vi.fn()
		await act(async () =>
			reactRoot.render(
				React.createElement(
					"div",
					{},
					React.createElement(
						"select",
						{ "aria-label": "Preset", value: "a", onChange: change },
						React.createElement("option", { value: "a" }, "A"),
						React.createElement("option", { value: "b" }, "B")
					),
					React.createElement("input", {
						"aria-label": "Chain name",
						value: "Old",
						onChange: textChange,
						onBlur: blur
					})
				)
			)
		)
		createCommandPalette(document, lifetime.signal)()
		find("preset")
		key("Enter")
		value().value = "b"
		await act(async () => apply())
		expect(change).toHaveBeenCalledTimes(1)
		find("chain name")
		key("Enter")
		value().value = "New"
		await act(async () => apply())
		expect(textChange).toHaveBeenCalledTimes(1)
		expect(blur).toHaveBeenCalledTimes(1)
		await act(async () => reactRoot.unmount())
	})

	it("rejects stale select choices and releases hotkeys when its lifetime ends", () => {
		createCommandPalette(document, lifetime.signal)()
		find("scale")
		key("Enter")
		value().value = "minor"
		document.querySelector<HTMLOptionElement>('#scale option[value="minor"]')!.disabled = true
		apply()
		expect(status()).toContain("no longer available")
		expect((document.getElementById("scale") as HTMLSelectElement).value).toBe("major")
		closeDialog(palette())
		lifetime.abort()
		key("k", window, { ctrlKey: true })
		expect(isDialogOpen(palette())).toBe(false)
	})

	it("lists and drives gadget sliders, selects and checkboxes, but not their inner buttons", () => {
		document.body.insertAdjacentHTML(
			"beforeend",
			`<section aria-label="Session">
            <ag-select><ui-select id="clock-source" default-value="internal">
            <ui-select-label as-child><label>Clock source</label></ui-select-label>
            <ui-select-trigger><button type="button" class="select-trigger" title="Pick a clock"><ui-select-value></ui-select-value></button></ui-select-trigger>
            <ui-select-content>
            <ui-select-item value="internal"><ui-select-item-text>Internal</ui-select-item-text></ui-select-item>
            <ui-select-item value="manual"><ui-select-item-text>Manual</ui-select-item-text></ui-select-item>
            <ui-select-item value="midi" disabled><ui-select-item-text>MIDI</ui-select-item-text></ui-select-item>
            </ui-select-content></ui-select></ag-select>
            <ag-checkbox><ui-field><label class="choice-label"><ui-checkbox id="restart"><ui-checkbox-indicator aria-hidden="true">✓</ui-checkbox-indicator></ui-checkbox><span>Restart on start</span></label></ui-field></ag-checkbox>
            </section>`
		)
		const slider = document.querySelector<SliderGadget>("#tempo")!
		const select = document.querySelector<SelectGadget>("#clock-source")!
		const checkbox = document.querySelector<HTMLElement & { checked: boolean }>("#restart")!
		const chosen = vi.fn(),
			checked = vi.fn(),
			moved = vi.fn(),
			committed = vi.fn()
		select.addEventListener("valuechange", (event) =>
			chosen((event as CustomEvent).detail.value)
		)
		checkbox.addEventListener("checkedchange", (event) =>
			checked((event as CustomEvent).detail.value)
		)
		slider.addEventListener(EVENT_INPUT, moved)
		slider.addEventListener(EVENT_CHANGE, committed)
		createCommandPalette(document, lifetime.signal)()
		const labels = rows().map((row) => row.querySelector("strong")!.textContent)
		expect(labels).toEqual(
			expect.arrayContaining(["Tempo", "Clock source", "Restart on start"])
		)
		expect(labels).not.toContain("Pick a clock")
		expect(rows()).toHaveLength(6)

		find("clock source")
		expect(rows()[0].querySelector(".command-current-value")!.textContent).toBe("Internal")
		key("Enter")
		const choice = value() as HTMLSelectElement
		expect([...choice.options].map((option) => [option.value, option.disabled])).toEqual([
			["internal", false],
			["manual", false],
			["midi", true]
		])
		choice.value = "midi"
		apply()
		expect(status()).toContain("no longer available")
		expect(select.value).toBe("internal")
		choice.value = "manual"
		apply()
		expect(select.value).toBe("manual")
		expect(chosen).toHaveBeenCalledExactlyOnceWith("manual")
		expect(status()).toBe("Clock source updated to Manual.")

		find("restart on")
		expect(rows()[0].querySelector(".command-current-value")!.textContent).toBe("Off")
		key("Enter")
		expect(checkbox.checked).toBe(true)
		expect(checked).toHaveBeenCalledExactlyOnceWith(true)
		expect(isDialogOpen(palette())).toBe(false)

		openDialog(palette(), search())
		find("tempo")
		key("Enter")
		const editor = value() as HTMLInputElement
		editor.value = "150"
		apply()
		expect(slider.value).toBe(150)
		expect(moved).toHaveBeenCalledTimes(1)
		expect(committed).toHaveBeenCalledTimes(1)

		slider.setAttribute("disabled", "")
		select.setAttribute("disabled", "")
		find("tempo")
		expect(rows()).toHaveLength(0)
		find("clock source")
		expect(rows()).toHaveLength(0)
	})

	it("distinguishes identical actions by chain and device names", () => {
		document.body.insertAdjacentHTML(
			"beforeend",
			`<section id="iochain-one" aria-label="Lead">
            <div data-midi-scope="lead:synth"><header><h6>Synth</h6></header><button>Remove output</button></div>
            <div data-midi-scope="lead:drums"><header><h6>Drums</h6></header><button>Remove output</button></div></section>`
		)
		createCommandPalette(document, lifetime.signal)()
		find("lead synth remove")
		expect(rows()).toHaveLength(1)
		expect(rows()[0].textContent).toContain("Lead / Synth")
	})
})