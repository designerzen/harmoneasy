// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import {
	closeDialog,
	createDialogGadget,
	dialogCloser,
	isDialogOpen,
	loadDialogGadget,
	onDialogClose,
	OPEN_DIALOG,
	openDialog
} from "control-surface/dialog"

beforeAll(loadDialogGadget)
afterEach(() => document.body.replaceChildren())

const settled = () => new Promise((resolve) => setTimeout(resolve))

it("opens, reports open to shortcuts and closes once from its close button", async () => {
	const { host, content, addActions } = createDialogGadget({ title: "Rename", id: "rename" })
	addActions(dialogCloser("Cancel"))
	document.body.append(host)
	const closed = vi.fn()
	onDialogClose(host, closed)
	openDialog(host)
	expect(isDialogOpen(host)).toBe(true)
	await settled()
	expect(document.querySelector(OPEN_DIALOG)).toBe(content)
	expect(content.getAttribute("role")).toBe("dialog")
	expect(document.getElementById(content.getAttribute("aria-labelledby")!)?.textContent).toBe(
		"Rename"
	)
	content.querySelector<HTMLButtonElement>('[slot="close"] button')!.click()
	await settled()
	expect(isDialogOpen(host)).toBe(false)
	expect(document.querySelector(OPEN_DIALOG)).toBeNull()
	expect(closed).toHaveBeenCalledOnce()
})

it("reports a close made in code", async () => {
	const { host } = createDialogGadget({ title: "Busy", dismissible: false })
	document.body.append(host)
	const closed = vi.fn()
	onDialogClose(host, closed, { once: true })
	openDialog(host)
	await settled()
	closeDialog(host)
	await settled()
	expect(isDialogOpen(host)).toBe(false)
	expect(closed).toHaveBeenCalledOnce()
})