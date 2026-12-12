import { afterEach, expect, it, vi } from "vitest"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import {
	applyPreset,
	applySetup,
	readLibrary,
	readPresets,
	savePreset,
	saveSetup,
	type SavedPreset,
	type SavedSetup
} from "../source/components/graph/saved-presets"
import { readPresetUsage } from "../source/services/preset-usage"
import { PUBLISHED_PRESETS, publishedPreset } from "../source/services/preset-files"
import { presetAudienceFor } from "../source/services/preset-origin"

afterEach(() => vi.unstubAllGlobals())
it("saves independent layout/configuration snapshots and reapplies them without renaming or activating a chain", () => {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key) => storage.get(key) ?? null,
		setItem: (key, value) => storage.set(key, value)
	})
	vi.stubGlobal("window", new EventTarget())
	const chain = new IOChain({} as any)
	chain.setTransformers([])
	chain.setName("Original")
	chain.setGraphOptions({ graphLayout: "vertical", positions: { start: { x: 10, y: 20 } } })
	const preset = savePreset(chain, "  My layout  ")
	expect(readPresets().find((item) => item.id === preset.id)?.name).toBe("My layout")
	chain.setGraphOptions({ graphLayout: "horizontal", positions: {} })
	chain.setActive(false)
	applyPreset(
		chain,
		readPresets().find((item) => item.id === preset.id)!
	)
	expect(chain.options.graphLayout).toBe("vertical")
	expect(chain.options.positions).toEqual({ start: { x: 10, y: 20 } })
	expect(chain.options.name).toBe("Original")
	expect(chain.isActive).toBe(false)
	expect(preset.options?.name).toBeUndefined()
	expect(() => savePreset(chain, "my layout")).toThrow("already exists")
	chain.setGraphOptions({ graphLayout: "horizontal", positions: {} })
	const overwritten = savePreset(chain, "MY LAYOUT", preset.id)
	expect(overwritten.id).toBe(preset.id)
	expect(overwritten.options?.graphLayout).toBe("horizontal")
	expect(readPresets().filter((item) => item.name.toLowerCase() === "my layout")).toHaveLength(1)
	expect(() => savePreset(chain, "Different name", preset.id)).toThrow("preset changed")
	expect(() => savePreset(chain, "   ")).toThrow("Enter a preset name")
	chain.destroy()
})

function stubStorage() {
	const storage = new Map<string, string>()
	vi.stubGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value)
	})
	vi.stubGlobal("window", new EventTarget())
}

it("remembers the published preset a saved preset came from and counts its plays", () => {
	stubStorage()
	const origin = PUBLISHED_PRESETS.find((entry) => entry.page.catalogue?.audience)!.preset
	const chain = new IOChain({} as any)
	chain.setTransformers([])
	applyPreset(chain, { ...origin, steps: [] })
	// Published presets are counted by the browser, not here.
	expect(readPresetUsage().playCounts).toEqual({})
	const saved = savePreset(chain, "From a starter") as SavedPreset
	expect(saved.basedOn).toBe(origin.id)
	expect(typeof saved.savedAt).toBe("number")
	const stored = readPresets().find((item) => item.id === saved.id) as SavedPreset
	expect(stored.basedOn).toBe(origin.id)
	expect(presetAudienceFor(stored)).toEqual(publishedPreset(origin.id)!.page.catalogue!.audience)
	// Saving again from the saved copy keeps the origin.
	applyPreset(chain, stored)
	expect(readPresetUsage().playCounts).toEqual({ [`saved:${saved.id}`]: 1 })
	expect(readPresetUsage().recent).toEqual([`saved:${saved.id}`])
	expect((savePreset(chain, "Second copy") as SavedPreset).basedOn).toBe(origin.id)
	// A chain that never started from a published preset has no audience.
	const plain = new IOChain({} as any)
	plain.setTransformers([])
	const own = savePreset(plain, "Own") as SavedPreset
	expect(own.basedOn).toBeUndefined()
	expect(presetAudienceFor(own)).toBeUndefined()
	chain.destroy()
	plain.destroy()
})

it("round-trips saved setups with their origin and counts each play", async () => {
	stubStorage()
	const origin = PUBLISHED_PRESETS.find((entry) => entry.page.catalogue?.audience)!.preset
	const restoreWorkspace = vi.fn(async () => {})
	const manager = {
		restoreWorkspace,
		exportWorkspaceData: () => ({ activeChainId: null, devices: [], chains: [] })
	} as any
	await applySetup(manager, { ...(readLibrary().setups[0] ?? emptySetup("start")) }, origin.id)
	expect(readPresetUsage().playCounts).toEqual({})
	const saved = saveSetup(manager, "My rig") as SavedSetup
	expect(saved.basedOn).toBe(origin.id)
	const stored = readLibrary().setups.find((item) => item.id === saved.id) as SavedSetup
	expect(stored.basedOn).toBe(origin.id)
	expect(stored.savedAt).toBe(saved.savedAt)
	expect(presetAudienceFor(stored)).toEqual(publishedPreset(origin.id)!.page.catalogue!.audience)
	await applySetup(manager, stored)
	await applySetup(manager, stored)
	expect(restoreWorkspace).toHaveBeenCalledTimes(3)
	expect(readPresetUsage().playCounts).toEqual({ [`setup:${saved.id}`]: 2 })
	// The bookkeeping fields never leak into the restored workspace.
	const call = restoreWorkspace.mock.calls.at(-1) as unknown as [string]
	expect(call[0]).not.toContain("basedOn")
	// A failed restore is not a play.
	restoreWorkspace.mockRejectedValueOnce(new Error("nope"))
	await expect(applySetup(manager, stored)).rejects.toThrow("nope")
	expect(readPresetUsage().playCounts[`setup:${saved.id}`]).toBe(2)
})

function emptySetup(id: string) {
	return { id, name: id, description: "", activeChainId: null, devices: [], chains: [] }
}