// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"
import {
	parsePlayerMode,
	createUnlockHold,
	editorUrl
} from "../source/services/player-mode"
import { createEncodedStateURL } from "../source/libs/location"
import { buildPlayerShareUrl } from "../source/services/player-share"
import { readSharedSurface } from "../source/components/graph/control-surface-share"
import { readAccessProfileFromUrl } from "../source/services/access-profile"
import { parsePartsUrl } from "../source/services/parts-url"
import { loadPresetPage } from "../source/services/preset-page"
import type { SurfaceState } from "control-surface/types"

describe("player URL flags", () => {
	it("accepts query, hash and parts flags with explicit precedence", () => {
		expect(parsePlayerMode("https://example.test/?player=1&lock=1#pin=1234")).toEqual({
			player: true,
			locked: true,
			pin: "1234"
		})
		expect(parsePlayerMode("https://example.test/#player=1&lock=1").locked).toBe(true)
		expect(parsePlayerMode("https://example.test/parts/v1/player/1/lock/1/").locked).toBe(true)
		expect(
			parsePlayerMode("https://example.test/parts/v1/player/1/lock/1/?lock=0#lock=1").locked
		).toBe(false)
		expect(parsePlayerMode("https://example.test/?player=true&pin=1234")).toEqual({
			player: false,
			locked: false
		})
		expect(parsePlayerMode("https://example.test/#lock=1&pin=12")).toEqual({
			player: true,
			locked: true
		})
	})
	it("accepts player pass-through flags on parts routes", () => {
		expect(
			parsePartsUrl(
				"https://example.test/parts/v1/inputs/pads/player/1/lock/1/?access=abc&player=1",
				"/"
			)?.options.get("inputs")
		).toBe("pads")
	})
})

describe("player bookmarks", () => {
	it("preserves preset identity and every composition query through a state rewrite", () => {
		const url = createEncodedStateURL(
			"saved",
			"https://example.test/presets/activities/first-notes/parts/v1/outputs/moog/?player=1&lock=1&access=abc&midi=song.mid&inputs=pads&config=%7B%7D&tempo=120&io=old#pin=1234&surface=layout"
		)
		expect(url.pathname).toContain("/presets/activities/first-notes/parts/v1/outputs/moog/")
		expect(url.searchParams.get("player")).toBe("1")
		for (const key of ["lock", "access", "midi", "inputs", "config"])
			{expect(url.searchParams.has(key)).toBe(true)}
		expect(url.searchParams.has("io")).toBe(false)
		expect(url.searchParams.has("tempo")).toBe(false)
		expect(new URLSearchParams(url.hash.slice(1)).get("pin")).toBe("1234")
		expect(new URLSearchParams(url.hash.slice(1)).get("harmoneasy-state")).toBe("saved")
	})
	it("still resolves the original preset after saving a bookmark", async () => {
		const fetcher = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					format: "harmoneasy-preset",
					version: 1,
					name: "My preset",
					description: "Play",
					clock: { bpm: 110, swing: 0, divisions: 24, bars: 4 },
					midiControls: { enabled: true, bindings: [] },
					workspace: {
						version: 2,
						activeChainId: "test",
						devices: [],
						chains: [
							{
								id: "test",
								options: { name: "Test", active: true },
								inputs: [],
								outputs: [],
								transformers: "[]"
							}
						]
					}
				})
			)
		)
		const url = createEncodedStateURL(
			"saved",
			"https://example.test/presets/activities/first-notes/?player=1"
		)
		expect((await loadPresetPage(url.href, "/", fetcher))?.name).toBe("My preset")
		expect(fetcher.mock.calls[0][0]).toContain("presets/activities/first-notes/preset.json")
	})
})

describe("unlock hold", () => {
	it("requires three continuous seconds and resets on cancellation", () => {
		let now = 0
		const hold = createUnlockHold(() => now)
		hold.start()
		now = 2999
		expect(hold.complete()).toBe(false)
		hold.start()
		now += 1500
		expect(hold.progress()).toBe(0.5)
		hold.cancel()
		now += 10000
		expect(hold.complete()).toBe(false)
		hold.start()
		now += 3000
		expect(hold.complete()).toBe(true)
		expect(hold.complete()).toBe(false)
	})
	it("ignores repeated start signals", () => {
		let now = 0
		const hold = createUnlockHold(() => now)
		hold.start()
		now = 2000
		hold.start()
		now = 3000
		expect(hold.complete()).toBe(true)
	})
})

describe("device PIN", () => {
	// A fresh module keeps the one-way unlock flag from leaking between tests.
	async function fresh() {
		vi.resetModules()
		localStorage.clear()
		return await import("../source/services/player-mode")
	}
	it("moves a URL PIN into a salted hash and removes it from the address bar", async () => {
		const mode = await fresh()
		window.history.replaceState(
			null,
			"",
			"http://localhost:3000/?player=1&lock=1#pin=1234&surface=layout"
		)
		await mode.adoptUrlPin()
		expect(window.location.hash).toBe("#surface=layout")
		const stored = localStorage.getItem("harmoneasy-player-pin")!
		expect(stored).not.toContain("1234")
		expect(JSON.parse(stored)).toMatchObject({
			salt: expect.any(String),
			hash: expect.stringMatching(/^[0-9a-f]{64}$/)
		})
		expect(mode.playerMode()).toMatchObject({ locked: true, hasPin: true })
		expect(mode.playerMode().pin).toBeUndefined()
		expect(await mode.unlockPlayer("0000")).toBe(false)
		expect(await mode.unlockPlayer()).toBe(false)
		expect(mode.playerMode().locked).toBe(true)
		expect(await mode.unlockPlayer("1234")).toBe(true)
		expect(mode.playerMode()).toMatchObject({ player: true, locked: false })
	})
	it("keeps the stored PIN for later visits and unlocks without one when none is set", async () => {
		const mode = await fresh()
		window.history.replaceState(null, "", "http://localhost:3000/?player=1&lock=1")
		expect(mode.playerMode().hasPin).toBe(false)
		expect(await mode.setDevicePin("12")).toBe(false)
		expect(await mode.setDevicePin("4321")).toBe(true)
		expect(mode.playerMode().hasPin).toBe(true)
		mode.clearDevicePin()
		expect(mode.playerMode().hasPin).toBe(false)
		expect(await mode.unlockPlayer()).toBe(true)
	})
})

describe("complete player share links", () => {
	it("keeps workspace-only bookmarks but removes redundant state for routed presets", () => {
		const root = buildPlayerShareUrl({
			location: "https://example.test/#harmoneasy-state=workspace",
			profile: {},
			view: "pads"
		})
		expect(new URL(root).hash).toContain("harmoneasy-state=workspace")
		expect(parsePlayerMode(root).view).toBe("pads")
		const routed = buildPlayerShareUrl({
			location:
				"https://example.test/presets/activities/first-notes/#harmoneasy-state=workspace",
			profile: {}
		})
		expect(new URL(routed).hash).not.toContain("harmoneasy-state")
	})
	it("combines the original composition, surface and access profile", () => {
		const surface: SurfaceState = {
			id: "surface-1",
			name: "Play",
			connections: [],
			widgets: [],
			theme: "neon"
		}
		const link = buildPlayerShareUrl({
			location:
				"https://example.test/presets/activities/first-notes/parts/v1/outputs/moog/?midi=song.mid#pin=1234",
			profile: { padCount: 4, targetSize: "xlarge" },
			surface,
			locked: true
		})
		const url = new URL(link)
		expect(url.pathname).toContain("/presets/activities/first-notes/parts/v1/outputs/moog/")
		expect(url.searchParams.get("midi")).toBe("song.mid")
		expect(readSharedSurface(link)?.surface).toContain('"name":"Play"')
		expect(readAccessProfileFromUrl(link)).toMatchObject({ padCount: 4, targetSize: "xlarge" })
		expect(parsePlayerMode(link)).toEqual({ player: true, locked: true })
		expect(link).not.toContain("1234")
	})
	it("never puts a PIN in a share link, locked or not", () => {
		for (const locked of [true, false])
			{expect(
				new URL(
					buildPlayerShareUrl({
						location: "https://example.test/?player=1&lock=1#pin=9876&pin=1111",
						profile: {},
						locked
					})
				).hash
			).not.toContain("pin")}
	})
	it("builds an editor link without player settings but with the preset route", () => {
		expect(
			editorUrl(
				"https://example.test/presets/activities/first-notes/parts/v1/player/1/lock/1/outputs/moog/?player=1&lock=1&midi=song.mid#pin=1234&player-view=pads&harmoneasy-state=abc"
			)
		).toBe(
			"https://example.test/presets/activities/first-notes/parts/v1/outputs/moog/?midi=song.mid#harmoneasy-state=abc"
		)
		expect(editorUrl("https://example.test/parts/v1/player/1/?player=1")).toBe(
			"https://example.test/"
		)
		expect(parsePlayerMode(editorUrl("https://example.test/?player=1&lock=1"))).toEqual({
			player: false,
			locked: false
		})
	})
	it("can share an unlocked link from a locked parts route", () => {
		const link = buildPlayerShareUrl({
			location: "https://example.test/parts/v1/lock/1/#lock=1&pin=1234",
			profile: {},
			locked: false
		})
		expect(parsePlayerMode(link)).toEqual({ player: true, locked: false })
	})
})