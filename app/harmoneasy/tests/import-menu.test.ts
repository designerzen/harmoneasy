// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { closeDialog, isDialogOpen, loadDialogGadget } from "control-surface/dialog"
import { File as NodeFile } from "node:buffer"
import { installImportMenu } from "../source/services/import-menu"
import { installMediaDrop } from "../source/services/media-drop"

beforeAll(loadDialogGadget)
const controllers: AbortController[] = []
afterEach(() => {
	controllers.splice(0).forEach((c) => c.abort())
	document.body.replaceChildren()
	vi.restoreAllMocks()
})
const file = (text: string, name: string) => new NodeFile([text], name) as unknown as File
function setup() {
	const controller = new AbortController(),
		receive = vi.fn(),
		dropped = vi.fn()
	controllers.push(controller)
	installMediaDrop(document, dropped, controller.signal)
	const trigger = document.createElement("button")
	trigger.textContent = "Import File"
	document.body.append(trigger)
	const dialog = installImportMenu(document, trigger, receive, controller.signal)
	const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
	const load = [...document.querySelectorAll("button")].find(
		(b) => b.textContent === "Import files"
	)!
	const choose = (files: File[]) => {
		Object.defineProperty(input, "files", { configurable: true, value: files })
		input.dispatchEvent(new Event("change"))
	}
	trigger.click()
	return { controller, receive, dropped, dialog, input, load, choose }
}
it("opens an accessible Import File menu and offers the centrally registered file types", async () => {
	const { dialog, input, controller } = setup()
	await new Promise((resolve) => setTimeout(resolve))
	expect(isDialogOpen(dialog)).toBe(true)
	const panel = document.querySelector("ui-dialog-content")!
	expect(document.getElementById(panel.getAttribute("aria-labelledby")!)?.textContent).toBe(
		"Import files"
	)
	for (const extension of [".gp5", ".gp", ".capx", ".atex", ".json", ".wav", ".mxl", ".mid"]) {
		expect(input.accept).toContain(extension)
	}
	expect(document.body.textContent).toContain("Supported file types")
	controller.abort()
	expect(document.getElementById("import-file-dialog")).toBeNull()
})
it("shows detected destinations, keeps unsupported files visible, and imports only ready files", async () => {
	const { dialog, receive, load, choose } = setup()
	const midi = file("MThd0000", "renamed.bin"),
		audio = file("RIFF0000WAVEdata", "loop.dat"),
		pdf = file("%PDF0000", "score.pdf")
	choose([midi, audio, pdf])
	await vi.waitFor(() =>
		expect(document.querySelector('[role="status"]')?.textContent).toBe(
			"2 of 3 files ready to import."
		)
	)
	expect(document.body.textContent).toContain("renamed.bin: MIDI → Playable notes")
	expect(document.body.textContent).toContain("loop.dat: Audio → Loop Player")
	expect(document.body.textContent).toContain("score.pdf: Unsupported file type")
	expect(receive).not.toHaveBeenCalled()
	load.click()
	expect(receive.mock.calls).toEqual([[midi], [audio]])
	expect(isDialogOpen(dialog)).toBe(false)
})
it("keeps drops inside the menu in the preview rather than importing twice", async () => {
	const { dialog, receive, dropped, load } = setup()
	const midi = file("MThd0000", "tune.mid")
	const event = new Event("drop", { bubbles: true, cancelable: true })
	Object.defineProperty(event, "dataTransfer", {
		value: { files: [midi], types: ["Files"], getData: () => "" }
	})
	dialog.dispatchEvent(event)
	await vi.waitFor(() => expect(load.disabled).toBe(false))
	expect(dropped).not.toHaveBeenCalled()
	expect(receive).not.toHaveBeenCalled()
	load.click()
	expect(receive).toHaveBeenCalledExactlyOnceWith(midi)
})
it("ignores a stale detection result after a newer file selection", async () => {
	const { choose, load, receive } = setup()
	let resolve!: (buffer: ArrayBuffer) => void
	const pending = new Promise<ArrayBuffer>((done) => {
		resolve = done
	})
	const slow = file("MThd0000", "slow.mid")
	Object.defineProperty(slow, "slice", { value: () => ({ arrayBuffer: () => pending }) })
	choose([slow])
	const fast = file("MThd0000", "fast.mid")
	choose([fast])
	await vi.waitFor(() => expect(load.disabled).toBe(false))
	resolve(new TextEncoder().encode("MThd0000").buffer)
	await Promise.resolve()
	await Promise.resolve()
	expect(document.body.textContent).toContain("fast.mid: MIDI")
	expect(document.body.textContent).not.toContain("slow.mid: MIDI")
	load.click()
	expect(receive).toHaveBeenCalledExactlyOnceWith(fast)
})
it("closing the menu invalidates an in-flight file detection", async () => {
	const { dialog, choose, load, receive } = setup()
	let resolve!: (buffer: ArrayBuffer) => void
	const pending = new Promise<ArrayBuffer>((done) => {
			resolve = done
		}),
		slow = file("MThd0000", "slow.mid")
	Object.defineProperty(slow, "slice", { value: () => ({ arrayBuffer: () => pending }) })
	choose([slow])
	closeDialog(dialog)
	resolve(new TextEncoder().encode("MThd0000").buffer)
	await Promise.resolve()
	await Promise.resolve()
	expect(load.disabled).toBe(true)
	expect(document.querySelector('[role="status"]')?.textContent).toBe("No files selected.")
	expect(receive).not.toHaveBeenCalled()
})
it("removes a selected file from the import and updates the summary", async () => {
	const { choose, load, receive } = setup()
	const keep = file("MThd0000", "keep.mid"),
		drop = file("MThd0000", "drop.mid")
	choose([keep, drop])
	await vi.waitFor(() => expect(load.disabled).toBe(false))
	document.querySelector<HTMLButtonElement>('[aria-label="Remove drop.mid"]')!.click()
	expect(document.querySelector('[role="status"]')?.textContent).toBe(
		"1 of 1 file ready to import."
	)
	expect(load.textContent).toBe("Import file")
	load.click()
	expect(receive).toHaveBeenCalledExactlyOnceWith(keep)
})
it("accepts audio above the old 4 MB limit and rejects audio above 64 MB", async () => {
	const { choose, load, receive } = setup()
	const accepted = file("RIFF0000WAVEdata", "track.wav")
	Object.defineProperty(accepted, "size", { value: 6 * 1024 * 1024 })
	choose([accepted])
	await vi.waitFor(() => expect(load.disabled).toBe(false))
	load.click()
	expect(receive).toHaveBeenCalledExactlyOnceWith(accepted)
	const oversized = file("RIFF0000WAVEdata", "large.wav")
	Object.defineProperty(oversized, "size", { value: 64 * 1024 * 1024 + 1 })
	choose([oversized])
	await vi.waitFor(() => expect(document.body.textContent).toContain("up to 64 MB"))
	expect(load.disabled).toBe(true)
})
it("shows audio chosen with a project as going to its Timeline", async () => {
	const { receive, load, choose } = setup()
	const project = file("riff0000", "song.acd"),
		audio = file("RIFF0000WAVEdata", "drums.wav")
	choose([audio, project])
	await vi.waitFor(() => expect(load.disabled).toBe(false))
	const results = [...document.querySelectorAll(".import-file-result")].map((e) => e.textContent)
	expect(results).toEqual(["Audio → Timeline", "ACID project → Timeline"])
	load.click()
	expect(receive.mock.calls).toEqual([[audio], [project]])
})