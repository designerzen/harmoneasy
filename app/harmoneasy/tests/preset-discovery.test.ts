// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import {
	AUDIENCE_FILTERS,
	buildPresetShelves,
	detectPresetDevices,
	matchesAudienceFilters,
	rankDiscoveryPresets,
	type AudienceFilters,
	type DiscoveryPreset
} from "../source/components/graph/preset-discovery"
import type { PresetAudience } from "../source/services/preset-audience"
import { PUBLISHED_PRESETS } from "../source/services/preset-files"

const preset = (id: string, audience: PresetAudience = {}): DiscoveryPreset => ({
	id,
	name: id,
	category: "Music",
	description: "",
	useCase: "",
	steps: [],
	audience
})
const emptyUsage = { favourites: [], recent: [], playCounts: {} }
const filters = (): AudienceFilters => ({
	players: new Set(),
	ages: new Set(),
	devices: new Set(),
	needs: new Set()
})
afterEach(() => vi.unstubAllGlobals())

it("orders shelves, preserves usage order and excludes advanced presets from every situation shelf", () => {
	const presets = [
		preset("first", {
			featured: true,
			difficulty: 1,
			ages: ["young-child"],
			players: { min: 2, max: 4 },
			access: ["cognitive"]
		}),
		preset("pad", { requires: ["gamepad"], difficulty: 2 }),
		preset("advanced", { difficulty: 3, featured: true, access: ["blind"] })
	]
	const shelves = buildPresetShelves(
		presets,
		{
			favourites: ["pad", "first", "advanced", "deleted"],
			recent: ["first", "pad"],
			playCounts: { first: 2, pad: 5, advanced: 10 }
		},
		["gamepad"]
	)
	expect(shelves.map((shelf) => shelf.id)).toEqual([
		"favourites",
		"recent",
		"featured",
		"devices",
		"players",
		"young",
		"access",
		"popular",
		"all"
	])
	expect(shelves[0].presets.map((preset) => preset.id)).toEqual(["pad", "first"])
	expect(shelves[1].presets.map((preset) => preset.id)).toEqual(["first", "pad"])
	expect(
		shelves.find((shelf) => shelf.id === "popular")!.presets.map((preset) => preset.id)
	).toEqual(["pad", "first"])
	expect(
		shelves
			.slice(0, -1)
			.every((shelf) => !shelf.presets.some((preset) => preset.id === "advanced"))
	).toBe(true)
	expect(shelves.at(-1)!.presets).toHaveLength(3)
})

it("treats presets without listed ages as suiting every age and shelves them for little hands", () => {
	const open = preset("open", { difficulty: 1 })
	const older = preset("older", { difficulty: 1, ages: ["child", "teen", "adult"] })
	const shared = preset("shared", { difficulty: 2, players: { min: 1, max: 2 } })
	const selected = filters()
	selected.ages.add("young-child")
	expect(matchesAudienceFilters(open.audience, selected)).toBe(true)
	expect(matchesAudienceFilters(older.audience, selected)).toBe(false)
	const shelves = buildPresetShelves([open, older, shared], emptyUsage, ["screen"])
	expect(shelves.find((shelf) => shelf.id === "young")!.presets.map(({ id }) => id)).toEqual([
		"open"
	])
	// A solo preset two people can share is not a group preset.
	expect(shelves.some((shelf) => shelf.id === "players")).toBe(false)
	const together = filters()
	together.players.add("2+")
	expect(matchesAudienceFilters(shared.audience, together)).toBe(true)
})

it("hides empty history shelves and ranks playable plugged-in matches first", () => {
	const presets = [
		preset("screen", { featured: true }),
		preset("pad", { requires: ["gamepad"] }),
		preset("mic", { worksWith: ["microphone"], featured: true }),
		preset("midi", { requires: ["midi"] })
	]
	expect(
		buildPresetShelves(presets, emptyUsage, ["screen", "computer-keyboard"]).map(
			(shelf) => shelf.id
		)
	).toEqual(["featured", "all"])
	const shelves = buildPresetShelves(presets, emptyUsage, [
		"screen",
		"computer-keyboard",
		"gamepad",
		"microphone"
	])
	expect(shelves.map((shelf) => shelf.id)).toEqual(["featured", "devices", "all"])
	expect(shelves[1].presets.map((preset) => preset.id)).toEqual(["pad", "mic"])
})

it("uses OR within groups and AND between groups, including accessibility synonyms", () => {
	const selected = filters()
	selected.devices.add("gamepad")
	selected.devices.add("camera")
	selected.ages.add("young-child")
	selected.players.add("2+")
	expect(
		matchesAudienceFilters(
			{ requires: ["camera"], ages: ["young-child"], players: { min: 1, max: 4 } },
			selected
		)
	).toBe(true)
	expect(
		matchesAudienceFilters(
			{ requires: ["camera"], ages: ["adult"], players: { min: 1, max: 4 } },
			selected
		)
	).toBe(false)
	const needs = filters()
	needs.needs.add("see")
	needs.needs.add("reach")
	expect(matchesAudienceFilters({ access: ["one-switch"] }, needs)).toBe(true)
	expect(matchesAudienceFilters({ access: ["blind"] }, needs)).toBe(true)
	expect(matchesAudienceFilters({ access: ["deaf"] }, needs)).toBe(false)
	const older = filters()
	older.ages.add("older")
	expect(matchesAudienceFilters({ ages: ["teen"] }, older)).toBe(true)
	expect(matchesAudienceFilters({ ages: ["adult"] }, older)).toBe(true)
	expect(matchesAudienceFilters(undefined, filters())).toBe(true)
	expect(Object.keys(AUDIENCE_FILTERS)).toEqual(["players", "ages", "devices", "needs"])
})

it("ranks title relevance before device fit, then uses audience fit to break ties", () => {
	const presets = [
		preset("Other", { featured: true }),
		preset("Song gamepad", { requires: ["gamepad"] }),
		preset("Song keyboard", { requires: ["computer-keyboard"] })
	]
	expect(
		rankDiscoveryPresets(presets, "Song", ["computer-keyboard"]).map((preset) => preset.id)
	).toEqual(["Song keyboard", "Song gamepad", "Other"])
})

it("detects connected hardware without requesting permission", async () => {
	const requestMIDIAccess = vi.fn()
	const getUserMedia = vi.fn()
	vi.stubGlobal("navigator", {
		getGamepads: () => [{ connected: true }],
		permissions: { query: vi.fn().mockResolvedValue({ state: "prompt" }) },
		requestMIDIAccess,
		mediaDevices: {
			enumerateDevices: vi
				.fn()
				.mockResolvedValue([{ kind: "audioinput" }, { kind: "videoinput" }]),
			getUserMedia
		}
	})
	expect(await detectPresetDevices()).toEqual([
		"screen",
		"computer-keyboard",
		"gamepad",
		"microphone",
		"camera"
	])
	expect(requestMIDIAccess).not.toHaveBeenCalled()
	expect(getUserMedia).not.toHaveBeenCalled()
})

it("reads MIDI inputs after an already granted permission and tolerates blocked APIs", async () => {
	vi.stubGlobal("navigator", {
		permissions: { query: vi.fn().mockResolvedValue({ state: "granted" }) },
		requestMIDIAccess: vi
			.fn()
			.mockResolvedValue({ inputs: new Map([["keys", { state: "connected" }]]) })
	})
	expect(await detectPresetDevices()).toContain("midi")
	vi.stubGlobal("navigator", {
		getGamepads: () => {
			throw new Error("blocked")
		},
		permissions: {
			query: () => {
				throw new Error("blocked")
			}
		}
	})
	expect(await detectPresetDevices()).toEqual(["screen", "computer-keyboard"])
})

it("builds shelves from all published audience metadata", () => {
	const presets = PUBLISHED_PRESETS.map(({ preset, page }) => ({
		...preset,
		audience: page.catalogue?.audience
	}))
	const shelves = buildPresetShelves(presets, emptyUsage, [
		"screen",
		"computer-keyboard",
		"gamepad",
		"microphone",
		"camera",
		"midi"
	])
	expect(shelves.at(-1)!.presets).toHaveLength(PUBLISHED_PRESETS.length)
	expect(shelves.find((shelf) => shelf.id === "featured")!.presets.length).toBeGreaterThan(0)
	console.info(
		"Preset shelf counts (screen, keyboard, gamepad, mic, camera, MIDI):",
		Object.fromEntries(shelves.map((shelf) => [shelf.title, shelf.presets.length]))
	)
})