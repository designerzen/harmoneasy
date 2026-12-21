import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
	applySocialMeta,
	canonicalUrl,
	presetSocialMeta,
	siteRootUrl,
	truncateDescription
} from "../scripts/social-meta.js"
import { presetPagesPlugin } from "../scripts/preset-pages.js"
import { roomFallbackHtml, roomPagesPlugin } from "../scripts/room-pages.js"
import { playDirectoryHtml } from "../scripts/play-directory.js"

const REQUIRED_SOCIAL_PATTERNS = [
	/<title>[^<]+<\/title>/i,
	/<meta\b[^>]*name=["']description["'][^>]*content=["'][^"']+["']/i,
	/<link\b[^>]*rel=["']canonical["'][^>]*href=["'][^"']+["']/i,
	/<meta\b[^>]*property=["']og:type["'][^>]*content=["']website["']/i,
	/<meta\b[^>]*property=["']og:site_name["'][^>]*content=["']Harmoneasy["']/i,
	/<meta\b[^>]*property=["']og:title["'][^>]*content=["'][^"']+["']/i,
	/<meta\b[^>]*property=["']og:description["'][^>]*content=["'][^"']+["']/i,
	/<meta\b[^>]*property=["']og:url["'][^>]*content=["'][^"']+["']/i,
	/<meta\b[^>]*property=["']og:image["'][^>]*content=["'][^"']+social-preview\.png["']/i,
	/<meta\b[^>]*name=["']twitter:card["'][^>]*content=["']summary_large_image["']/i,
	/<meta\b[^>]*name=["']twitter:title["'][^>]*content=["'][^"']+["']/i,
	/<meta\b[^>]*name=["']twitter:description["'][^>]*content=["'][^"']+["']/i,
	/<meta\b[^>]*name=["']twitter:image["'][^>]*content=["'][^"']+social-preview\.png["']/i
]

function expectCompleteSocialMeta(html: string, label: string) {
	for (const pattern of REQUIRED_SOCIAL_PATTERNS) {
		expect(html, `${label} missing ${pattern}`).toMatch(pattern)
	}
}

describe("social head meta tags", () => {
	it("resolves site URLs for GitHub Pages, Cloudflare Pages and custom SITE_URL", () => {
		expect(siteRootUrl({})).toBe("https://designerzen.github.io/harmoneasy/")
		expect(siteRootUrl({ CF_PAGES: "1" })).toBe("https://harmoneasy.pages.dev/")
		expect(siteRootUrl({ SITE_URL: "https://music.example.com" })).toBe(
			"https://music.example.com/"
		)
		expect(canonicalUrl("presets/chords-accompaniment/classic-chord")).toBe(
			"https://designerzen.github.io/harmoneasy/presets/chords-accompaniment/classic-chord/"
		)
		expect(canonicalUrl("hardware.html")).toBe(
			"https://designerzen.github.io/harmoneasy/hardware.html"
		)
	})

	it("truncates long preset descriptions cleanly at sentence or word boundaries", () => {
		const long =
			"Play the Cosmo Dots or press their paired keyboard keys. Notes pass through Quantiser, Harmoniser and Chordifier into Yoshimi Strings. Change the instrument, sound and transformer settings on the control surface; use Edit chain to change routing."
		const trimmed = truncateDescription(long, 200)
		expect(trimmed.length).toBeLessThanOrEqual(200)
		expect(trimmed).toBe(
			"Play the Cosmo Dots or press their paired keyboard keys. Notes pass through Quantiser, Harmoniser and Chordifier into Yoshimi Strings."
		)
	})

	it("builds specific social metadata for a preset explaining what it does", () => {
		const preset = JSON.parse(
			readFileSync(
				fileURLToPath(new URL("../presets/activities/chord-pulse.json", import.meta.url)),
				"utf8"
			)
		)
		const meta = presetSocialMeta(preset, "presets/activities/chord-pulse")
		expect(meta.title).toBe("Turn a note into a chord pulse · Harmoneasy")
		expect(meta.description).toContain(
			"Make one root note trigger four evenly spaced C major chord strikes."
		)
		expect(meta.description).toContain("110 BPM")
		expect(meta.description).toContain("Harmoniser")
		expect(meta.url).toBe(
			"https://designerzen.github.io/harmoneasy/presets/activities/chord-pulse/"
		)
		expect(meta.image).toBe("https://designerzen.github.io/harmoneasy/social-preview.png")
	})

	it("replaces generic index.html social tags without leaving duplicates", () => {
		const indexHtml = readFileSync(
			fileURLToPath(new URL("../index.html", import.meta.url)),
			"utf8"
		)
		const updated = applySocialMeta(indexHtml, {
			title: "Classic Chord · Harmoneasy",
			description: "Play diatonic C major triads with one finger.",
			url: "https://designerzen.github.io/harmoneasy/presets/chords-accompaniment/classic-chord/",
			image: "https://designerzen.github.io/harmoneasy/social-preview.png",
			imageAlt: "Classic Chord preset in Harmoneasy"
		})
		expectCompleteSocialMeta(updated, "updated preset page")
		expect(updated.match(/property="og:title"/g)).toHaveLength(1)
		expect(updated.match(/name="twitter:title"/g)).toHaveLength(1)
		expect(updated.match(/<title>/g)).toHaveLength(1)
		expect(updated).toContain('property="og:title" content="Classic Chord · Harmoneasy"')
		expect(updated).not.toContain("Make music together in your browser.")
	})

	it.each([
		"../index.html",
		"../hardware.html",
		"../stream-deck.html",
		"../chain-window.html",
		"../protocol-remote.html",
		"../public/midi-devices.html",
		"../../../docs/ai-agents.html"
	])("includes complete social meta tags in static page %s", (relativePath) => {
		const html = readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8")
		expectCompleteSocialMeta(html, relativePath)
	})

	it("emits specific social meta tags on every published preset page and directory", async () => {
		const plugin = presetPagesPlugin()
		plugin.configResolved({
			base: "/harmoneasy/",
			publicDir: fileURLToPath(new URL("../public", import.meta.url))
		})
		const indexHtml = readFileSync(
			fileURLToPath(new URL("../index.html", import.meta.url)),
			"utf8"
		)
		const files = new Map<string, string>()
		await plugin.generateBundle.call(
			{
				emitFile(asset: any) {
					files.set(asset.fileName, asset.source)
				}
			},
			{},
			{ "index.html": { type: "asset", source: indexHtml } }
		)
		expectCompleteSocialMeta(files.get("presets/index.html")!, "presets/index.html")
		const catalogue = JSON.parse(files.get("presets/index.json")!)
		expect(catalogue.length).toBeGreaterThan(50)
		for (const item of catalogue) {
			const html = files.get(`${item.route}/index.html`)!
			expectCompleteSocialMeta(html, `${item.route}/index.html`)
			expect(html).toContain(`${item.route}/`)
			expect(html).not.toContain("Make music together in your browser.")
		}

		const transformed = plugin.transformIndexHtml(indexHtml, {
			originalUrl: "/harmoneasy/hardware/cosmo/dots/"
		})
		expect(transformed).toContain(
			'property="og:title" content="Cosmo Dots Strings · Harmoneasy"'
		)
		expect(transformed).toContain("Play the Cosmo Dots or press their paired keyboard keys.")
	})

	it("emits social meta tags on room, parts, play and 404 pages", () => {
		const plugin = roomPagesPlugin()
		plugin.configResolved({ base: "/harmoneasy/" })
		const indexHtml = readFileSync(
			fileURLToPath(new URL("../index.html", import.meta.url)),
			"utf8"
		)
		const files = new Map<string, string>()
		plugin.generateBundle.call(
			{
				emitFile(asset: any) {
					files.set(asset.fileName, asset.source)
				}
			},
			{},
			{ "index.html": { type: "asset", source: indexHtml } }
		)
		expectCompleteSocialMeta(files.get("room/index.html")!, "room/index.html")
		expect(files.get("room/index.html")!).toContain("Shared room · Harmoneasy")
		expectCompleteSocialMeta(files.get("parts/v1/index.html")!, "parts/v1/index.html")
		expect(files.get("parts/v1/index.html")!).toContain("Custom setup · Harmoneasy")
		expectCompleteSocialMeta(files.get("play/index.html")!, "play/index.html")
		expectCompleteSocialMeta(files.get("404.html")!, "404.html")
		expectCompleteSocialMeta(playDirectoryHtml([], "/harmoneasy/"), "playDirectoryHtml")
		expectCompleteSocialMeta(
			roomFallbackHtml("/harmoneasy/room/", "/harmoneasy/play/"),
			"roomFallbackHtml"
		)
	})
})