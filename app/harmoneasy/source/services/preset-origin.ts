import type { PresetAudience } from "./preset-audience"
import { DEFAULT_PRESET_LIBRARY } from "./factory-preset-data"
import { publishedPreset } from "./preset-files"

const factoryIds = new Set(DEFAULT_PRESET_LIBRARY.presets.map((preset) => preset.id))

/** Saved presets and setups remember the published preset they started from. */
export interface SavedOrigin {
	id: string
	basedOn?: string
}

/** Factory and published presets are not the user's; everything else in the library is. */
export function isUserPresetId(id: string) {
	return !factoryIds.has(id) && !publishedPreset(id)
}

/** The published id a preset or setup id refers to, if it refers to one. */
export function publishedOriginId(id: string | undefined) {
	if (!id) {
		return undefined
	}
	return [id, `activity:${id}`].find((candidate) => publishedPreset(candidate))
}

/** Audience of a published preset, or inherited from the published preset a saved item is based on. */
export function presetAudienceFor(item: SavedOrigin): PresetAudience | undefined {
	return (
		publishedPreset(item.id)?.page.catalogue?.audience ??
		(item.basedOn ? publishedPreset(item.basedOn)?.page.catalogue?.audience : undefined)
	)
}