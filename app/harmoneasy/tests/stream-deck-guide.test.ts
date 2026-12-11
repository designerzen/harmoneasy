// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { createStreamDeckGuide } from "../source/services/stream-deck-guide"
import { createHelpMenu } from "../source/services/help-menu"
import { loadPresetPage, parsePresetPage, presetPageUrl } from "../source/services/preset-page"
import { contrastRatio } from "../../../packages/audiobus/io/stream-deck-render"
import { acceptsOutputChannel } from "../../../packages/audiobus/io/outputs/output-channel-filter"
import { NOTE_ON } from "../../../packages/audiobus/commands/commands"
import { EVENT_VALUE_CHANGE } from "../../../packages/audiobus/events/event-constants"

afterEach(() => {
	document.body.replaceChildren()
	vi.restoreAllMocks()
})

describe("Stream Deck setup", () => {
	it.each(["/", "/harmoneasy/", "./"])(
		"links to real downloads and ready-to-play setups under %s",
		(base) => {
			const guide = createStreamDeckGuide(base)
			document.body.append(guide)
			const downloads = [...guide.querySelectorAll<HTMLAnchorElement>("a[download]")]
			expect(downloads).toHaveLength(2)
			for (const [index, model] of ["regular", "xl"].entries()) {
				expect(downloads[index].getAttribute("href")).toBe(
					`${base}stream-deck/HarmonEasy-${model}.streamDeckProfile`
				)
				const archive = readFileSync(
					`public/stream-deck/HarmonEasy-${model}.streamDeckProfile`
				)
				expect(archive.readUInt32LE(0)).toBe(0x04034b50)
				const preset = parsePresetPage(
					readFileSync(`presets/hardware/stream-deck/${model}.json`, "utf8")
				)
				const devices = preset.workspace.devices
				expect(devices[0].definition.options).toMatchObject({
					model: model === "regular" ? "standard" : "xl",
					screen: "menu"
				})
				expect(
					guide.querySelector(
						`a[href='${base === "./" ? `./index.html?stream-deck=${model}` : `${base}hardware/stream-deck/${model}/`}']`
					)
				).not.toBeNull()
				const voice = { options: devices[1].definition.options },
					drums = { options: devices[2].definition.options }
				expect(acceptsOutputChannel(voice, { type: NOTE_ON, channel: 1 } as any)).toBe(true)
				expect(acceptsOutputChannel(voice, { type: NOTE_ON, channel: 10 } as any)).toBe(
					false
				)
				expect(acceptsOutputChannel(drums, { type: NOTE_ON, channel: 10 } as any)).toBe(
					true
				)
				expect(acceptsOutputChannel(drums, { type: NOTE_ON, channel: 1 } as any)).toBe(
					false
				)
				const sampler = devices.find((device: any) => device.id === "deck-samples")
				expect(sampler.definition.type).toBe("chromatic-sampler")
				expect(
					acceptsOutputChannel({ options: sampler.definition.options }, {
						type: NOTE_ON,
						channel: 2
					} as any)
				).toBe(true)
				expect(
					acceptsOutputChannel({ options: sampler.definition.options }, {
						type: NOTE_ON,
						channel: 1
					} as any)
				).toBe(false)
				expect(sampler.definition.options.layers[60][0]).toEqual({
					root: 60,
					oneShot: true
				})
				expect(preset.workspace.chains[0].outputs).toContain("deck-samples")
				const url = presetPageUrl(
					`https://example.test/harmoneasy/hardware/stream-deck/${model}/`,
					"/harmoneasy/"
				)
				expect(url?.pathname).toBe(`/harmoneasy/hardware/stream-deck/${model}/preset.json`)
			}
		}
	)

	it("shows every mode preview on both device sizes using an accessible-gadgets selector", () => {
		const guide = createStreamDeckGuide("/")
		document.body.append(guide)
		expect(guide.querySelectorAll("input, select")).toHaveLength(0)
		expect(guide.querySelector("ag-select")).not.toBeNull()
		for (const [model, count] of [
			["xl", 32],
			["regular", 15]
		] as const) {
			guide
				.querySelector("ui-select")!
				.dispatchEvent(new CustomEvent(EVENT_VALUE_CHANGE, { detail: { value: model } }))
			for (const screen of ["home", "pads", "drums", "chords", "notes", "samples"]) {
				guide.querySelector<HTMLAnchorElement>(`[data-screen='${screen}']`)!.click()
				expect(guide.querySelectorAll("[aria-current]")).toHaveLength(1)
				expect(guide.querySelector("[aria-current]")?.getAttribute("data-screen")).toBe(
					screen
				)
				expect(guide.querySelectorAll(".deck-preview img")).toHaveLength(count)
				expect(
					guide.querySelector("[data-deck-screen] h3")?.textContent?.toLowerCase()
				).toBe(screen)
			}
		}
	})

	it("makes the setup page discoverable from Help, startup and the input", async () => {
		document.body.innerHTML = '<div id="action-bar"><a class="backlink">Home</a></div>'
		const open = vi.spyOn(window, "open").mockReturnValue(null)
		createHelpMenu(document, { openAbout: vi.fn(), openPluginGuide: vi.fn() })
		const item = [...document.querySelectorAll<HTMLButtonElement>(".help-menu button")].find(
			(item) => item.textContent?.startsWith("Stream Deck setup")
		)!
		item.click()
		expect(open).toHaveBeenCalledWith(
			`${import.meta.env.BASE_URL}stream-deck.html`,
			"_blank",
			"noopener,noreferrer"
		)
		expect(readFileSync("index.html", "utf8")).toContain('href="%BASE_URL%stream-deck.html"')
		const { default: InputStreamDeck } =
			await import("../../../packages/audiobus/io/inputs/input-stream-deck")
		const input = new InputStreamDeck()
		try {
			const panel = await input.createGui()
			expect(panel.querySelector<HTMLAnchorElement>("a")?.getAttribute("href")).toBe(
				`${import.meta.env.BASE_URL}stream-deck.html`
			)
		} finally {
			input.destroy()
		}
	})

	it("keeps the guide's text palette above AAA contrast", () => {
		for (const background of ["#0c1220", "#17233b"]) {
			for (const foreground of ["#ffffff", "#c0cce0", "#d2dcf0", "#c5e9ff", "#b9d8f5"]) {
				expect(contrastRatio(background, foreground)).toBeGreaterThanOrEqual(7)
			}
		}
		expect(contrastRatio("#d5e8ff", "#101b30")).toBeGreaterThanOrEqual(7)
	})
	it.each(["regular", "xl"])(
		"opens the %s music setup from the desktop guide without a network request",
		async (model) => {
			const fetcher = vi.fn()
			const page = await loadPresetPage(
				`file:///C:/app/index.html?stream-deck=${model}`,
				"./",
				fetcher
			)
			expect(page?.workspace.devices[0].definition.type).toBe("stream-deck")
			expect(page?.workspace.devices[0].definition.options.model).toBe(
				model === "regular" ? "standard" : "xl"
			)
			expect(fetcher).not.toHaveBeenCalled()
		}
	)
})