// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
	adoptCheckbox,
	adoptNumber,
	adoptRange,
	adoptSelect,
	checkField,
	selectField
} from "../source/services/gadget-fields"
import { upgradeSessionBar } from "../source/services/session-bar-gadgets"
import { available } from "../source/services/command-palette"

// Without form-associated custom elements the gadgets stay plain elements, which tests drive directly.
type Slider = HTMLElement & { value: number }

afterEach(() => document.body.replaceChildren())

function range(
	markup = `<input id="swing" type="range" min="0" max="1" step="0.01" value="0.25" />`
) {
	document.body.innerHTML = `<label for="swing">Swing</label>${markup}`
	const model = document.querySelector<HTMLInputElement>("input")!
	return model
}

describe("adoptRange", () => {
	it("shows the model on the gadget, scaled", () => {
		const model = range()
		const view = adoptRange(model, "Swing", { units: "%", scale: 100 })
		const slider = view.querySelector<Slider>("ag-slider")!
		expect(model.nextElementSibling).toBe(view)
		expect(model.hasAttribute("id")).toBe(true)
		expect(slider.getAttribute("max")).toBe("100")
		expect(slider.getAttribute("step")).toBe("1")
		expect(slider.getAttribute("units")).toBe("%")
		expect(slider.getAttribute("value")).toBe("25")
		expect(model.tabIndex).toBe(-1)
	})

	it("follows programmatic writes to the model", () => {
		const model = range()
		const slider = adoptRange(model, "Swing", { scale: 100 }).querySelector<Slider>(
			"ag-slider"
		)!
		model.value = "0.5"
		expect(slider.getAttribute("value")).toBe("50")
		model.disabled = true
		expect(slider.hasAttribute("disabled")).toBe(true)
		model.max = "0.5"
		expect(slider.getAttribute("max")).toBe("50")
	})

	it("writes the model and fires input and change once when the gadget moves", async () => {
		const model = range()
		const slider = adoptRange(model, "Swing", { scale: 100 }).querySelector<Slider>(
			"ag-slider"
		)!
		const seen: string[] = []
		document.body.addEventListener("input", (event) =>
			seen.push(`input:${(event.target as Element).localName}`)
		)
		document.body.addEventListener("change", (event) =>
			seen.push(`change:${(event.target as Element).localName}`)
		)
		await Promise.resolve()
		slider.value = 40
		slider.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
		slider.dispatchEvent(new Event("change", { bubbles: true, composed: true }))
		expect(model.value).toBe("0.4")
		expect(model.valueAsNumber).toBe(0.4)
		expect(seen).toEqual(["input:input", "change:input"])
	})

	it("does not echo its own write back to the model", async () => {
		const model = range()
		const slider = adoptRange(model, "Swing", { scale: 100 }).querySelector<Slider>(
			"ag-slider"
		)!
		const listener = vi.fn()
		model.addEventListener("input", listener)
		model.value = "0.6"
		// The gadget reports a programmatic write in a microtask of its own.
		queueMicrotask(() => slider.dispatchEvent(new Event("input", { bubbles: true })))
		await Promise.resolve()
		await Promise.resolve()
		expect(listener).not.toHaveBeenCalled()
		expect(model.value).toBe("0.6")
	})

	it("redraws when code moves the model natively and announces it", () => {
		const model = range()
		const slider = adoptRange(model, "Swing", { scale: 100 }).querySelector<Slider>(
			"ag-slider"
		)!
		// stepUp() writes the value without going through the property setter.
		Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
			model,
			"0.26"
		)
		model.dispatchEvent(new Event("input", { bubbles: true }))
		expect(slider.getAttribute("value")).toBe("26")
	})

	it("stays unscaled by default", () => {
		const model = range(`<input id="tempo" type="range" min="10" max="303" value="120" />`)
		const slider = adoptRange(model, "Tempo", { units: "BPM" }).querySelector<Slider>(
			"ag-slider"
		)!
		expect(slider.getAttribute("min")).toBe("10")
		expect(slider.getAttribute("value")).toBe("120")
	})
})

describe("adopt in place", () => {
	it("hides the model's label and seats a select after it", () => {
		document.body.innerHTML = `<label id="l">Source <select id="s"><option value="a">A</option><option value="b">B</option></select></label>`
		const model = document.querySelector<HTMLSelectElement>("#s")!
		const view = adoptSelect(model, "Source")
		const label = document.querySelector<HTMLElement>("#l")!
		expect(label.nextElementSibling).toBe(view)
		expect(label.hasAttribute("data-gadget-label")).toBe(true)
		expect(model.hasAttribute("data-gadget-model")).toBe(true)
		expect(view.querySelectorAll("ui-select-item")).toHaveLength(2)
	})

	it("redraws the select when its options change, keeping the model", async () => {
		document.body.innerHTML = `<select id="s"><option value="a">A</option></select>`
		const model = document.querySelector<HTMLSelectElement>("#s")!
		const view = adoptSelect(model, "Source")
		const option = document.createElement("option")
		option.value = "b"
		option.textContent = "B"
		model.append(option)
		await new Promise((resolve) => setTimeout(resolve))
		expect(view.querySelectorAll("ui-select-item")).toHaveLength(2)
		option.disabled = true
		await new Promise((resolve) => setTimeout(resolve))
		expect(view.querySelectorAll("ui-select-item")).toHaveLength(1)
		model.value = "b"
		expect(model.value).toBe("b")
	})

	it("announces a chosen value on the model, bubbling", () => {
		document.body.innerHTML = `<select id="s"><option value="a">A</option><option value="b">B</option></select>`
		const model = document.querySelector<HTMLSelectElement>("#s")!
		const view = adoptSelect(model, "Source")
		const change = vi.fn()
		document.body.addEventListener("change", change)
		view.querySelector("ui-select")!.dispatchEvent(
			new CustomEvent("valuechange", { detail: { value: "b" } })
		)
		expect(model.value).toBe("b")
		expect(change).toHaveBeenCalledTimes(1)
	})

	it("keeps a checkbox in step both ways", () => {
		document.body.innerHTML = `<label><input id="c" type="checkbox" /> Restart</label>`
		const model = document.querySelector<HTMLInputElement>("#c")!
		const view = adoptCheckbox(model, "Restart")
		const control = view.querySelector("ui-checkbox") as HTMLElement & { checked: boolean }
		model.checked = true
		expect(control.checked).toBe(true)
		model.disabled = true
		expect(control.hasAttribute("disabled")).toBe(true)
		const change = vi.fn()
		model.addEventListener("change", change)
		control.dispatchEvent(new CustomEvent("checkedchange", { detail: { value: false } }))
		expect(model.checked).toBe(false)
		expect(change).toHaveBeenCalledTimes(1)
	})

	it("mirrors a number input and its limits", () => {
		document.body.innerHTML = `<input id="n" type="number" min="20" max="300" step="0.1" value="120" />`
		const model = document.querySelector<HTMLInputElement>("#n")!
		const view = adoptNumber(model, "Track BPM")
		const shown = view.querySelector("input")!
		expect(shown.value).toBe("120")
		expect(shown.getAttribute("max")).toBe("300")
		model.value = "90"
		expect(shown.value).toBe("90")
		model.disabled = true
		expect(shown.disabled).toBe(true)
	})
})

describe("create functions", () => {
	it("still build their own hidden model", () => {
		const host = document.createElement("div")
		const select = selectField(host, "Mode", [{ name: "A", value: "a" }], "a")
		const check = checkField(host, "On")
		expect(host.querySelectorAll("label[hidden]")).toHaveLength(2)
		expect(host.querySelectorAll(".gadget-field")).toHaveLength(2)
		check.checked = true
		expect(select.value).toBe("a")
	})
})

describe("upgradeSessionBar", () => {
	it("keeps every id and seats a gadget by each model", () => {
		document.body.innerHTML = `
			<div id="tempo-control">
				<label for="clock-source">Tempo<select id="clock-source" disabled><option value="internal">Internal</option></select></label>
				<label for="tempo">Tempo</label><input id="tempo" type="range" min="10" max="303" />
				<button id="btn-tempo-down">-</button>
			</div>
			<div id="swing-control"><label for="swing">Swing</label><input id="swing" type="range" min="0" max="1" step="0.01" /></div>
			<div id="volume-control"><label for="volume">Volume</label><input id="volume" type="range" min="0" max="100" /></div>`
		upgradeSessionBar()
		for (const id of ["clock-source", "tempo", "swing", "volume"]) {
			expect(document.getElementById(id)!.hasAttribute("data-gadget-model")).toBe(true)
		}
		expect(document.querySelectorAll("ag-slider")).toHaveLength(3)
		expect(
			document.querySelector("#swing + .gadget-field ag-slider")!.getAttribute("units")
		).toBe("%")
		expect(document.getElementById("btn-tempo-down")!.getAttribute("tabindex")).toBe("-1")
		const source = document.querySelector<HTMLSelectElement>("#clock-source")!
		source.disabled = false
		expect(source.disabled).toBe(false)
	})

	it("hides the models from screen readers but keeps them commandable", () => {
		document.body.innerHTML = `
			<div id="volume-control">
				<label for="volume">Volume</label><input id="volume" type="range" min="0" max="100" />
				<span class="control-value"><output id="volume-output">100</output></span>
				<div class="control-stepper"><button id="btn-volume-up" aria-label="Increase volume">+</button></div>
			</div>`
		upgradeSessionBar()
		const volume = document.getElementById("volume")!
		const up = document.getElementById("btn-volume-up")!
		expect(volume.getAttribute("aria-hidden")).toBe("true")
		expect(document.querySelector('label[for="volume"]')!.getAttribute("aria-hidden")).toBe(
			"true"
		)
		expect(document.querySelector(".control-stepper")!.getAttribute("aria-hidden")).toBe("true")
		expect(document.querySelector(".control-value")!.getAttribute("aria-hidden")).toBe("true")
		expect(document.querySelector(".gadget-field")!.hasAttribute("data-midi-ignore")).toBe(true)
		expect(available(up)).toBe(true)
	})
})