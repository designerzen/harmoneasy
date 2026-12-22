// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { closeDialog, isDialogOpen, loadDialogGadget } from "control-surface/dialog"
import { createAboutDialog } from "../source/services/about-dialog"
import { createHelpMenu } from "../source/services/help-menu"
import { createPluginGuide } from "../source/services/plugin-guide"
import { version } from "../../../package.json"

beforeAll(loadDialogGadget)
afterEach(() => {
	document.body.replaceChildren()
	vi.restoreAllMocks()
})

const settled = () => new Promise((resolve) => setTimeout(resolve))

it("opens About from either logo without starting a session and keeps credits inside the dialog", async () => {
	const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html")
	page.querySelectorAll("script").forEach((script) => script.remove())
	document.body.innerHTML = page.body.innerHTML
	const dialog = document.querySelector<HTMLElement>("#about-dialog")!
	createAboutDialog(document)
	expect(isDialogOpen(dialog)).toBe(false)
	expect(document.querySelector("body > footer")).toBeNull()
	expect(document.querySelector("#about-version")!.textContent).toContain(version)
	const buildVersion = __APP_VERSION__
	expect(buildVersion).toMatch(/^\d+\.\d+\.\d+\+\d+$/)
	expect(document.querySelector("#about-version")!.textContent).toBe(`Version ${buildVersion}`)
	expect(document.querySelector("#start-title + [data-app-version]")!.textContent).toBe(
		`v${buildVersion}`
	)
	for (const logo of document.querySelectorAll<HTMLElement>("[data-about]")) {
		expect(logo.title).toBe(`Harmoneasy v${buildVersion}`)
	}
	const brandLinks = [
		document.querySelector<HTMLAnchorElement>("#start-dialog a.brand-attribution"),
		document.querySelector<HTMLAnchorElement>("#about-dialog footer a.brand-attribution")
	]
	for (const link of brandLinks) {
		expect(link).not.toBeNull()
		expect(link!.href).toBe("https://awesmth.com/")
		expect(link!.target).toBe("_blank")
		expect(link!.rel).toBe("noopener noreferrer")
		expect(link!.querySelector("img")?.getAttribute("src")).toContain(
			"awesomething-logo-blue.svg"
		)
	}
	const logos = document.querySelectorAll<HTMLButtonElement>("[data-about]")
	expect(logos).toHaveLength(2)
	logos[0].click()
	await settled()
	expect(isDialogOpen(dialog)).toBe(true)
	expect(isDialogOpen(document.querySelector<HTMLElement>("#start-dialog")!)).toBe(true)
	await vi.waitFor(() =>
		expect(document.querySelectorAll("#about-credits li").length).toBeGreaterThan(20)
	)
	expect(document.querySelector("#about-credits")!.textContent).toContain("react")
	expect(document.querySelector("#about-credits")!.textContent).not.toContain("Loading")
	expect(document.querySelectorAll("#about-asset-credits a").length).toBeGreaterThan(0)
	closeDialog(dialog)
	await settled()
	expect(isDialogOpen(dialog)).toBe(false)
	logos[1].click()
	await settled()
	expect(isDialogOpen(dialog)).toBe(true)
})

it("opens About and the DAW plugin guide from the Help menu and from About", async () => {
	const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html")
	page.querySelectorAll("script").forEach((script) => script.remove())
	document.body.innerHTML = page.body.innerHTML
	const [about, guide] = ["#about-dialog", "#plugin-dialog"].map((selector) =>
		document.querySelector<HTMLElement>(selector)!
	)
	const aboutDialog = createAboutDialog(document)
	const pluginGuide = createPluginGuide(document)
	createHelpMenu(document, { openAbout: aboutDialog.open, openPluginGuide: pluginGuide.open })
	const help = document.querySelector<HTMLButtonElement>("#btn-help")!
	expect(help.previousElementSibling).toBeNull()
	expect(help.closest(".help-menu")!.previousElementSibling).toBe(
		document.querySelector("#action-bar > .backlink")
	)
	expect(help.textContent).toBe("Help")
	help.click()
	const items = [...document.querySelectorAll<HTMLButtonElement>(".help-menu [role=menuitem]")]
	expect(items.map((item) => item.textContent)).toContain("DAW plugin guide")
	items.find((item) => item.textContent === "DAW plugin guide")!.click()
	await settled()
	expect(isDialogOpen(guide)).toBe(true)
	// Before a session starts there is no Harmony workspace to open.
	expect(document.querySelector<HTMLButtonElement>("#plugin-open-daw")!.disabled).toBe(true)
	expect(document.querySelector<HTMLElement>("#plugin-open-daw-hint")!.hidden).toBe(false)
	closeDialog(guide)
	await settled()
	help.click()
	document.querySelectorAll<HTMLButtonElement>(".help-menu [role=menuitem]")[0].click()
	await settled()
	expect(isDialogOpen(about)).toBe(true)
	await vi.waitFor(() =>
		expect(document.querySelector("#about-credits")!.textContent).not.toContain("Loading")
	)
	document
		.querySelector("#about-version")!
		.closest(".about-content")!
		.querySelector<HTMLButtonElement>("[data-plugin-guide]")!
		.click()
	await settled()
	expect(isDialogOpen(about)).toBe(false)
	expect(isDialogOpen(guide)).toBe(true)
	const open = vi.spyOn(window, "open").mockReturnValue(null)
	help.click()
	items.find((item) => item.textContent?.startsWith("Report an issue"))!.click()
	expect(open).toHaveBeenCalledWith(
		"https://github.com/designerzen/harmoneasy/issues",
		"_blank",
		"noopener,noreferrer"
	)
})