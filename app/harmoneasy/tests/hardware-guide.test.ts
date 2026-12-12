// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest"
import { existsSync } from "node:fs"
import { createHardwareGuide, HARDWARE_SECTIONS } from "../source/services/hardware-guide"

afterEach(() => {
	document.body.replaceChildren()
})

describe("Supported hardware page", () => {
	it("gives every section and device a unique anchor", () => {
		const ids = HARDWARE_SECTIONS.flatMap((section) => [
			section.id,
			...section.entries.map((entry) => entry.id)
		])
		expect(new Set(ids).size).toBe(ids.length)
	})

	it.each(["/", "/harmoneasy/"])("links only to real presets and pages under %s", (base) => {
		const guide = createHardwareGuide(base)
		document.body.append(guide)
		const links = [...guide.querySelectorAll<HTMLAnchorElement>(".hardware-links a")]
		expect(links.length).toBeGreaterThan(10)
		for (const link of links) {
			const target = link.getAttribute("href")!
			expect(target.startsWith(base)).toBe(true)
			const path = target.slice(base.length)
			const file = path.startsWith("presets/")
				? `${path.replace(/\/$/, "")}.json`
				: existsSync(path)
					? path
					: `public/${path}`
			expect(existsSync(file), `${link.textContent} → ${file}`).toBe(true)
		}
	})

	it("lets the section links reach every section", () => {
		const guide = createHardwareGuide("/")
		document.body.append(guide)
		for (const link of guide.querySelectorAll<HTMLAnchorElement>(".hardware-nav a")) {
			expect(guide.querySelector(link.getAttribute("href")!)).not.toBeNull()
		}
	})
})