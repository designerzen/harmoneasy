// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { mountMicrophoneTempoControls } from "../source/services/microphone-tempo-controls"
import { defineGadgetStubs } from "./gadget-stubs"

afterEach(() => {
	document.body.replaceChildren()
	vi.restoreAllMocks()
})

it("sets the reference tempo from four taps and resets an abandoned tap sequence", () => {
	const host = document.createElement("details")
	document.body.append(host)
	const setTempo = vi.fn()
	const controls = mountMicrophoneTempoControls(host, setTempo, vi.fn(), vi.fn())
	const tap = host.querySelector("button")!
	let now = 0
	vi.spyOn(performance, "now").mockImplementation(() => now)
	controls.reset()
	for (const time of [0, 500, 1000]) {
		now = time
		tap.click()
	}
	expect(setTempo).not.toHaveBeenCalled()
	now = 1500
	tap.click()
	expect(setTempo).toHaveBeenCalledWith(120)
	setTempo.mockClear()
	now = 6000
	tap.click()
	expect(setTempo).not.toHaveBeenCalled()
	expect(host.textContent).toContain("1 of 4 taps")
	controls.reset()
	expect(host.textContent).toContain("Tap at least 4 times")
})

it("changes detection, closes with Escape, and stops through the clock source control", () => {
	defineGadgetStubs()
	document.body.innerHTML =
		'<ui-select id="clock-source" default-value="microphone"><ui-select-content><ui-select-item value="microphone"></ui-select-item><ui-select-item value="internal"></ui-select-item></ui-select-content></ui-select>'
	const host = document.createElement("details")
	document.body.append(host)
	const threshold = vi.fn()
	const controls = mountMicrophoneTempoControls(host, vi.fn(), threshold, vi.fn())
	const select = host.querySelector("select")!
	select.value = "5"
	select.dispatchEvent(new Event("change"))
	expect(threshold).toHaveBeenCalledWith(5)
	controls.reset()
	controls.status("Following your beat · 120 BPM")
	expect(host.querySelector("summary")!.textContent).toContain("Following your beat")
	host.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
	expect(host.open).toBe(false)
	expect(document.activeElement).toBe(host.querySelector("summary"))
	const source = document.getElementById("clock-source") as HTMLElement & { value: string }
	const change = vi.fn()
	source.addEventListener("valuechange", (event) => change((event as CustomEvent).detail.value))
	const stop = [...host.querySelectorAll("button")].find(
		(button) => button.textContent === "Stop following microphone"
	)!
	stop.click()
	expect(source.value).toBe("internal")
	expect(change).toHaveBeenCalledExactlyOnceWith("internal")
})

it("offers a retry when reconnecting the microphone fails", async () => {
	const host = document.createElement("details")
	document.body.append(host)
	const restart = vi.fn().mockRejectedValue(new Error("Microphone access denied"))
	mountMicrophoneTempoControls(host, vi.fn(), vi.fn(), restart)
	const button = [...host.querySelectorAll("button")].find(
		(item) => item.textContent === "Restart listening"
	)!
	button.click()
	expect(button.disabled).toBe(true)
	await vi.waitFor(() => expect(button.disabled).toBe(false))
	expect(host.querySelector("summary")!.textContent).toContain("Microphone access denied")
	expect(restart).toHaveBeenCalledOnce()
})