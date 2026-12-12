export const EVENT_PRESET_USAGE_CHANGED = "presetUsageChanged"
const STORAGE_KEY = "harmoneasy-preset-usage-v1"

export interface PresetUsage {
	favourites: string[]
	recent: string[]
	playCounts: Record<string, number>
}

/**
 * Saved library items share the usage lists with published presets, so their ids carry a
 * prefix that no published id uses and a saved id can never collide with a published one.
 */
export const savedPresetUsageId = (id: string) => `saved:${id}`
export const savedSetupUsageId = (id: string) => `setup:${id}`

const empty = (): PresetUsage => ({ favourites: [], recent: [], playCounts: {} })
let memory = empty()
let storageOwner: unknown
let storageFailed = false

/** Local history never prevents playing, including private browsing and full storage. */
export function readPresetUsage(): PresetUsage {
	try {
		const storage = globalThis.localStorage
		if (storageOwner !== storage) {
			storageOwner = storage
			storageFailed = false
			memory = empty()
		}
		if (!storageFailed) {
			const raw = storage.getItem(STORAGE_KEY)
			const value = raw ? JSON.parse(raw) : {}
			const ids = (items: unknown) =>
				Array.isArray(items)
					? [
							...new Set(
								items.filter((id): id is string => typeof id === "string" && !!id)
							)
						]
					: []
			memory = {
				favourites: ids(value?.favourites),
				recent: ids(value?.recent).slice(0, 12),
				playCounts: Object.fromEntries(
					Object.entries(value?.playCounts ?? {}).filter(
						([id, count]) =>
							!!id &&
							typeof count === "number" &&
							Number.isSafeInteger(count) &&
							count > 0
					)
				) as Record<string, number>
			}
		}
	} catch {
		storageFailed = true
	}
	return {
		favourites: [...memory.favourites],
		recent: [...memory.recent],
		playCounts: { ...memory.playCounts }
	}
}

function save(usage: PresetUsage) {
	memory = usage
	try {
		globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(usage))
	} catch {
		storageFailed = true
	}
	if (typeof window !== "undefined") {
		window.dispatchEvent(new Event(EVENT_PRESET_USAGE_CHANGED))
	}
}

export function listFavouritePresets() {
	return readPresetUsage().favourites
}
export function isFavouritePreset(id: string) {
	return listFavouritePresets().includes(id)
}
export function toggleFavouritePreset(id: string): boolean {
	if (!id) {
		return false
	}
	const usage = readPresetUsage()
	const favourite = !usage.favourites.includes(id)
	usage.favourites = favourite
		? [...usage.favourites, id]
		: usage.favourites.filter((item) => item !== id)
	save(usage)
	return favourite
}

export function recordPresetPlay(id: string) {
	if (!id) {
		return
	}
	const usage = readPresetUsage()
	usage.recent = [id, ...usage.recent.filter((item) => item !== id)].slice(0, 12)
	usage.playCounts[id] = Math.min(Number.MAX_SAFE_INTEGER, (usage.playCounts[id] ?? 0) + 1)
	save(usage)
}