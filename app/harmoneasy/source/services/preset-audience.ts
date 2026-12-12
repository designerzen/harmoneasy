/**
 * Who and what a preset is for: the shared contract used by preset files,
 * the setup wizard, the preset browser and the player-mode device check.
 */

/** Physical or onscreen ways to play. "screen" is always available. */
export const PRESET_DEVICES = [
	"screen",
	"computer-keyboard",
	"midi",
	"bluetooth-midi",
	"gamepad",
	"microphone",
	"camera",
	"switch",
	"stream-deck",
	"phone-motion",
	"vibration"
] as const
export type PresetDevice = (typeof PRESET_DEVICES)[number]

export const PRESET_AGES = ["young-child", "child", "teen", "adult"] as const
export type PresetAge = (typeof PRESET_AGES)[number]

export const PRESET_ACCESS = [
	"low-vision",
	"blind",
	"deaf",
	"hard-of-hearing",
	"one-switch",
	"limited-reach",
	"cognitive"
] as const
export type PresetAccess = (typeof PRESET_ACCESS)[number]

export type PresetDifficulty = 1 | 2 | 3

export interface PresetAudience {
	/** Every device listed must be present to play. Omit or [] when the screen is enough. */
	requires?: PresetDevice[]
	/** Devices that make the preset better but are optional. The screen is implied, so omit it. */
	worksWith?: PresetDevice[]
	/** How many can play. A solo preset two people can share on one screen is { min: 1, max: 2 }. */
	players?: { min: number; max: number }
	/** Omit when every age suits it; list the ages only when it is narrower than all four. */
	ages?: PresetAge[]
	access?: PresetAccess[]
	difficulty?: PresetDifficulty
	/** Plain-language line a child can follow, at most 80 characters. */
	blurb?: string
	featured?: boolean
}

export interface AudienceQuery {
	players?: number
	age?: PresetAge
	access?: PresetAccess[]
	/** Devices the person has (or that are plugged in). "screen" is implied. */
	devices?: PresetDevice[]
}

export interface AudienceMatch {
	score: number
	/** Required devices the query does not have. Non-empty means not playable as-is. */
	missing: PresetDevice[]
}

/** How many more people than a preset's maximum can still share it without a penalty. */
const PLAYERS_OVER_TOLERANCE = 2

export function missingDevices(
	audience: PresetAudience | undefined,
	devices: readonly PresetDevice[] = []
): PresetDevice[] {
	const have = new Set<PresetDevice>(["screen", ...devices])
	return [...new Set(audience?.requires ?? [])].filter((device) => !have.has(device))
}

/** Higher scores fit better. Presets missing a required device score below every playable one. */
export function matchAudience(
	audience: PresetAudience | undefined,
	query: AudienceQuery
): AudienceMatch {
	const missing = missingDevices(audience, query.devices)
	let score = missing.length ? -100 * missing.length : 0
	if (!audience) {return { score, missing }}

	if (query.players !== undefined && audience.players) {
		const { min, max } = audience.players
		if (query.players < min) {score += -20}
		else if (query.players <= max) {score += min > 1 && query.players > 1 ? 40 : 30}
		// A little over the maximum still works, as people take turns or share a screen.
		else if (query.players - max > PLAYERS_OVER_TOLERANCE) {score += -20}
	}
	if (query.age && audience.ages?.length) {
		score += audience.ages.includes(query.age) ? 20 : -10
	}
	for (const need of new Set(query.access ?? [])) {
		score += audience.access?.includes(need) ? 25 : -5
	}
	const have = new Set(["screen", ...(query.devices ?? [])])
	for (const device of new Set(audience.worksWith ?? [])) {if (have.has(device)) {score += 5}}
	for (const device of new Set(audience.requires ?? [])) {if (have.has(device)) {score += 10}}
	if (audience.featured) {score += 3}
	if (
		audience.difficulty &&
		(query.age === "young-child" || query.access?.includes("cognitive"))
	) {
		score -= (audience.difficulty - 1) * 8
	}
	// Even a strong age/access match cannot make unavailable hardware playable.
	if (missing.length) {score = Math.min(score, -100 * missing.length)}
	return { score, missing }
}