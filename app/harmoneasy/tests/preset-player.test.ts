// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest"
import { closeDialog, loadDialogGadget } from "control-surface/dialog"
import type { AuditionPhase, AuditionState } from "../source/services/preset-audition"

const audition = vi.hoisted(() => ({
	state: { id: "", phase: "idle", message: "", duration: 0 } as AuditionState,
	onChange: (_state: AuditionState) => {},
	listen: vi.fn(),
	press: vi.fn(),
	let: vi.fn(),
	stop: vi.fn(),
	destroy: vi.fn()
}))
const become = (phase: AuditionPhase, id = audition.state.id, message = "") => {
	audition.state = { id, phase, message, duration: 8 }
	audition.onChange(audition.state)
}
vi.mock("../source/services/preset-audition", () => ({
	createPresetAudition: (options: { onChange: (state: AuditionState) => void }) => {
		audition.onChange = options.onChange
		return {
			get state() {
				return audition.state
			},
			progress: 0.5,
			elapsed: 1,
			listen: audition.listen,
			press: audition.press,
			let: audition.let,
			stop: audition.stop,
			destroy: audition.destroy
		}
	}
}))
const { createPresetBrowser } = await import("../source/components/graph/PresetBrowser")

let browser: ReturnType<typeof createPresetBrowser>
const onApply = vi.fn()
const one = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const rows = () => [...document.querySelectorAll<HTMLElement>("nav .preset-card")]
const listen = (row: HTMLElement) => row.querySelector<HTMLButtonElement>(".preset-listen")!
const title = (row: HTMLElement) => row.querySelector(".preset-card-title")!.textContent
const find = (name: string) => {
	const search = one<HTMLInputElement>(".preset-search input")
	search.value = name
	search.dispatchEvent(new Event("input"))
	return rows().find((row) => title(row) === name)!
}

beforeAll(loadDialogGadget)
beforeEach(() => {
	vi.clearAllMocks()
	vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} })
	audition.state = { id: "", phase: "idle", message: "", duration: 0 }
	audition.listen.mockImplementation((id: string) => become("loading", id))
	audition.stop.mockImplementation(() => become("idle"))
	browser = createPresetBrowser({ onApply })
	document.body.append(browser.element)
	browser.open()
})
afterEach(() => {
	browser.destroy()
	document.body.replaceChildren()
	vi.unstubAllGlobals()
})

it("plays from the list without applying, and chooses what is heard", () => {
	expect(audition.listen).not.toHaveBeenCalled()
	const row = rows()[1]
	const button = listen(row)
	expect(button.getAttribute("aria-label")).toBe(`Listen to ${title(row)}`)
	button.focus()
	button.click()
	expect(audition.listen).toHaveBeenCalledOnce()
	expect(audition.listen.mock.calls[0][1]().chains.length).toBeGreaterThan(0)
	expect(one(".preset-apply-bar strong").textContent).toBe(title(row))
	expect(one(".preset-details h3").textContent).toBe(title(row))
	expect(button.dataset.phase).toBe("loading")
	expect(one(".preset-player-live").textContent).toBe(`Loading ${title(row)}…`)
	become("playing")
	expect(button.getAttribute("aria-label")).toBe(`Stop ${title(row)}`)
	expect(document.activeElement).toBe(button)
	expect(one(".preset-stage").hasAttribute("data-notes")).toBe(true)
	button.click()
	expect(audition.stop).toHaveBeenCalled()
	expect(button.getAttribute("aria-label")).toBe(`Listen to ${title(row)}`)
	expect(onApply).not.toHaveBeenCalled()
})

it("keeps focus on the player's own button", () => {
	const button = one<HTMLButtonElement>(".preset-player .preset-listen")
	button.focus()
	button.click()
	expect(document.activeElement).toBe(button)
	expect(button.textContent).toBe("Stop")
})

it("stops when another preset is chosen, on closing and on applying", () => {
	listen(rows()[0]).click()
	become("playing")
	rows()[1].querySelector<HTMLButtonElement>(".preset-card-inspect")!.click()
	expect(audition.stop).toHaveBeenCalledOnce()
	listen(rows()[0]).click()
	closeDialog(one("ag-dialog.preset-browser"))
	expect(audition.stop).toHaveBeenCalledTimes(2)
	browser.open()
	listen(rows()[0]).click()
	one<HTMLButtonElement>(".preset-apply-button").click()
	expect(audition.stop.mock.calls.length).toBeGreaterThanOrEqual(3)
	expect(onApply).toHaveBeenCalledOnce()
})

it("explains a preset that cannot be heard, rather than offering a dead button", () => {
	const row = find("Show notation")
	expect(row.querySelector(".preset-listen")).toBeNull()
	expect(row.textContent).toContain("No sound to hear")
	row.querySelector<HTMLButtonElement>(".preset-card-inspect")!.click()
	expect(one(".preset-player-status").textContent).toContain("nothing to hear")
	expect(one(".preset-player .preset-listen")).toBeNull()
	expect(one(".preset-keys").hidden).toBe(true)
})

it("says what went wrong, in view and to a screen reader", () => {
	listen(rows()[0]).click()
	become("error", undefined, "This preset is taking too long to load.")
	for (const selector of [".preset-player-status", ".preset-player-live"]) {
		expect(one(selector).textContent).toBe("This preset is taking too long to load.")
	}
	expect(listen(rows()[0]).getAttribute("aria-label")).toMatch(/^Listen to/)
})

it("holds and releases a key, and moves between keys with the arrows", () => {
	const keys = [...document.querySelectorAll<HTMLButtonElement>(".preset-key")]
	expect(keys.map((key) => key.tabIndex).filter((index) => index === 0)).toHaveLength(1)
	const key = (type: string, name: string, target = keys[0], repeat = false) =>
		target.dispatchEvent(
			new KeyboardEvent(type, { key: name, repeat, bubbles: true, cancelable: true })
		)
	keys[0].focus()
	key("keydown", " ")
	key("keydown", " ", keys[0], true)
	expect(audition.press).toHaveBeenCalledOnce()
	expect(audition.press.mock.calls[0][2]).toBe(60)
	key("keyup", " ")
	expect(audition.let).toHaveBeenCalledWith(60)
	key("keydown", "ArrowRight")
	expect(document.activeElement).toBe(keys[1])
	expect(keys[1].tabIndex).toBe(0)
	// Moving away lets go of a key that is still held.
	key("keydown", "Enter", keys[1])
	keys[1].blur()
	expect(audition.let).toHaveBeenCalledWith(62)
})