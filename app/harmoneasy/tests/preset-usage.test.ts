// @vitest-environment happy-dom
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import {
	EVENT_PRESET_USAGE_CHANGED,
	isFavouritePreset,
	listFavouritePresets,
	toggleFavouritePreset,
	readPresetUsage,
	recordPresetPlay,
	savedPresetUsageId,
	savedSetupUsageId
} from "../source/services/preset-usage"

let storage: Map<string, string>
beforeEach(() => {
	storage = new Map()
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	})
})
afterEach(() => vi.unstubAllGlobals())

it("persists favourites, returns independent lists and announces changes", () => {
	const change = vi.fn()
	window.addEventListener(EVENT_PRESET_USAGE_CHANGED, change)
	try {
		expect(toggleFavouritePreset("first")).toBe(true)
		expect(isFavouritePreset("first")).toBe(true)
		listFavouritePresets().push("not-saved")
		expect(listFavouritePresets()).toEqual(["first"])
		expect(JSON.parse([...storage.values()][0]).favourites).toEqual(["first"])
		expect(toggleFavouritePreset("first")).toBe(false)
		expect(listFavouritePresets()).toEqual([])
		expect(change).toHaveBeenCalledTimes(2)
	} finally {
		window.removeEventListener(EVENT_PRESET_USAGE_CHANGED, change)
	}
})

it("retains the last twelve distinct plays in order and counts every play", () => {
	for (let index = 0; index < 15; index++) {
		recordPresetPlay(String(index))
	}
	recordPresetPlay("5")
	const usage = readPresetUsage()
	expect(usage.recent).toEqual(["5", "14", "13", "12", "11", "10", "9", "8", "7", "6", "4", "3"])
	expect(usage.playCounts["5"]).toBe(2)
	expect(usage.playCounts["0"]).toBe(1)
	usage.playCounts["5"] = 100
	expect(readPresetUsage().playCounts["5"]).toBe(2)
})

it("keeps working in memory if reads or writes are blocked", () => {
	vi.stubGlobal("localStorage", {
		getItem: () => {
			throw new Error("denied")
		},
		setItem: () => {
			throw new Error("full")
		}
	})
	toggleFavouritePreset("first")
	recordPresetPlay("first")
	recordPresetPlay("first")
	expect(readPresetUsage()).toEqual({
		favourites: ["first"],
		recent: ["first"],
		playCounts: { first: 2 }
	})
})

it("retains updates when storage is readable but writes fail", () => {
	vi.stubGlobal("localStorage", {
		getItem: () => null,
		setItem: () => {
			throw new Error("full")
		}
	})
	recordPresetPlay("first")
	recordPresetPlay("first")
	expect(readPresetUsage().playCounts.first).toBe(2)
})

it("recovers malformed data and sanitizes stored histories", () => {
	storage.set(
		"harmoneasy-preset-usage-v1",
		JSON.stringify({
			favourites: ["a", "a", 2],
			recent: ["a", "a", null],
			playCounts: { a: 2, b: -1, c: "3", d: 1.5 }
		})
	)
	expect(readPresetUsage()).toEqual({ favourites: ["a"], recent: ["a"], playCounts: { a: 2 } })
	storage.set("harmoneasy-preset-usage-v1", "bad json")
	expect(() => recordPresetPlay("b")).not.toThrow()
	expect(readPresetUsage().playCounts.b).toBe(1)
})

it("ignores empty ids", () => {
	recordPresetPlay("")
	expect(toggleFavouritePreset("")).toBe(false)
	expect(storage.size).toBe(0)
})

it("tracks saved presets and setups under ids that cannot collide with published ones", () => {
	expect(savedPresetUsageId("abc")).toBe("saved:abc")
	expect(savedSetupUsageId("abc")).toBe("setup:abc")
	expect(savedPresetUsageId("abc")).not.toBe(savedSetupUsageId("abc"))
	// The same raw id as a published preset keeps separate history.
	toggleFavouritePreset(savedPresetUsageId("abc"))
	recordPresetPlay("abc")
	recordPresetPlay(savedPresetUsageId("abc"))
	recordPresetPlay(savedPresetUsageId("abc"))
	recordPresetPlay(savedSetupUsageId("rig"))
	const usage = readPresetUsage()
	expect(usage.favourites).toEqual(["saved:abc"])
	expect(isFavouritePreset("abc")).toBe(false)
	expect(usage.recent).toEqual(["setup:rig", "saved:abc", "abc"])
	expect(usage.playCounts).toEqual({ abc: 1, "saved:abc": 2, "setup:rig": 1 })
})