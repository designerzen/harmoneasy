import type { TransformerPreset } from "audiobus/io/preset-library"
import {
	matchAudience,
	type PresetAudience,
	type PresetDevice
} from "../../services/preset-audience"
import type { PresetUsage } from "../../services/preset-usage"
import { discoveryRank } from "./discovery-search"

export type DiscoveryPreset = TransformerPreset & {
	audience?: PresetAudience
	/** Key in preset usage when it differs from `id`. Set on the user's saved items only. */
	usageId?: string
	/** Marks the user's saved items: a saved preset, or a saved setup shown as a card. */
	saved?: "preset" | "setup"
	savedAt?: number
}
export const usageKey = (preset: Pick<DiscoveryPreset, "id" | "usageId">) =>
	preset.usageId ?? preset.id
export type AudienceFilters = Record<"players" | "ages" | "devices" | "needs", Set<string>>
export const AUDIENCE_FILTERS = {
	players: [
		["1", "1 player"],
		["2+", "2+ players"]
	],
	ages: [
		["young-child", "Young child"],
		["child", "Child"],
		["older", "Teen or adult"]
	],
	devices: [
		["screen", "Screen"],
		["computer-keyboard", "Keyboard"],
		["gamepad", "Gamepad"],
		["microphone", "Microphone"],
		["camera", "Camera"],
		["switch", "Switch"]
	],
	needs: [
		["see", "Low vision or blind"],
		["hear", "Deaf or hard of hearing"],
		["reach", "One switch or limited reach"],
		["simple", "Simple to follow"]
	]
} as const
const NEEDS: Record<string, string[]> = {
	see: ["low-vision", "blind"],
	hear: ["deaf", "hard-of-hearing"],
	reach: ["one-switch", "limited-reach"],
	simple: ["cognitive"]
}

/** Choices within each group are alternatives; separate groups narrow the result. */
export function matchesAudienceFilters(
	audience: PresetAudience | undefined,
	filters: AudienceFilters
) {
	return Object.entries(filters).every(
		([group, values]) =>
			!values.size ||
			[...values].some((value) => {
				if (group === "players") {
					const players = audience?.players
					return !!players && (value === "1" ? players.min <= 1 : players.max >= 2)
				}
				if (group === "ages")
				// No listed ages means every age suits it.
				{
					return (
						!audience?.ages?.length ||
						audience.ages.some((age) =>
							value === "older" ? age === "teen" || age === "adult" : age === value
						)
					)
				}
				if (group === "devices") {
					return [
						...(audience?.requires ?? []),
						...(audience?.worksWith ?? []),
						...(!audience?.requires?.length ? ["screen"] : [])
					].includes(value as PresetDevice)
				}
				return audience?.access?.some((need) => NEEDS[value]?.includes(need))
			})
	)
}

/** Saved items without a published origin have no audience: they fit every group but need their devices. */
export function matchesSavedFilters(
	audience: PresetAudience | undefined,
	filters: AudienceFilters
) {
	return matchesAudienceFilters(
		audience,
		audience ? filters : { ...filters, players: new Set(), needs: new Set() }
	)
}

/** Latest save first; items saved before dates were kept follow, most recently added first. */
export function newestFirst<T extends { savedAt?: number }>(items: T[]): T[] {
	return items
		.map((item, index) => ({ item, index }))
		.sort((a, b) => (b.item.savedAt ?? 0) - (a.item.savedAt ?? 0) || b.index - a.index)
		.map(({ item }) => item)
}

export function rankDiscoveryPresets(
	presets: DiscoveryPreset[],
	query: string,
	devices: PresetDevice[]
) {
	return [...presets].sort(
		(a, b) =>
			discoveryRank(query, b.name) - discoveryRank(query, a.name) ||
			matchAudience(b.audience, { devices }).score -
				matchAudience(a.audience, { devices }).score
	)
}

/** Screen and keyboard are assumed everywhere, so only extra hardware makes a preset "plugged in". */
const ASSUMED_DEVICES: PresetDevice[] = ["screen", "computer-keyboard"]
function usesPluggedIn(preset: DiscoveryPreset, devices: PresetDevice[]) {
	const audience = preset.audience
	if (matchAudience(audience, { devices }).missing.length) {
		return false
	}
	return [...(audience?.requires ?? []), ...(audience?.worksWith ?? [])].some(
		(device) => devices.includes(device) && !ASSUMED_DEVICES.includes(device)
	)
}

export interface PresetShelf {
	id: string
	title: string
	presets: DiscoveryPreset[]
}
/**
 * Pure catalogue projection: no browser or storage access. Difficulty 3 stays in All presets.
 * `saved` is the user's own presets and setups, newest first: they get their own shelf and
 * take part in favourites, recents and most played, but never in the audience shelves.
 */
export function buildPresetShelves(
	presets: DiscoveryPreset[],
	usage: PresetUsage,
	devices: PresetDevice[],
	saved: DiscoveryPreset[] = []
): PresetShelf[] {
	const approachable = presets.filter(
		(preset) => !preset.usageId && preset.audience?.difficulty !== 3
	)
	const known = [...approachable, ...saved]
	const byIds = (ids: string[]) =>
		ids.flatMap((id) => known.filter((preset) => usageKey(preset) === id))
	const shelves: PresetShelf[] = [
		{ id: "favourites", title: "Your favourites", presets: byIds(usage.favourites) },
		{ id: "recent", title: "Play again", presets: byIds(usage.recent) },
		{ id: "mine", title: "My presets", presets: saved },
		{
			id: "featured",
			title: "Great places to start",
			presets: approachable.filter((preset) => preset.audience?.featured)
		},
		{
			id: "guitar",
			title: "Guitar",
			presets: approachable.filter((preset) => preset.category === "Guitar")
		},
		{
			id: "devices",
			title: "Works with what's plugged in",
			presets: rankDiscoveryPresets(
				approachable.filter((preset) => usesPluggedIn(preset, devices)),
				"",
				devices
			)
		},
		{
			id: "players",
			title: "For 2 or more players",
			// Built for a group; presets two people merely can share stay under the 2+ filter.
			presets: approachable.filter((preset) => (preset.audience?.players?.min ?? 1) >= 2)
		},
		{
			id: "young",
			title: "For little hands",
			presets: approachable.filter(
				(preset) =>
					preset.audience?.difficulty === 1 &&
					(!preset.audience.ages?.length || preset.audience.ages.includes("young-child"))
			)
		},
		{
			id: "access",
			title: "See it, feel it, hear it",
			presets: approachable.filter((preset) => preset.audience?.access?.length)
		},
		{
			id: "popular",
			title: "Most played",
			presets: known
				.filter((preset) => usage.playCounts[usageKey(preset)] > 0)
				.sort((a, b) => usage.playCounts[usageKey(b)] - usage.playCounts[usageKey(a)])
		}
	]
	return [
		...shelves.filter((shelf) => shelf.presets.length),
		{ id: "all", title: "Everything", presets }
	]
}

/** Inspect only: MIDI is queried only after a granted permission; media never requests access. */
export async function detectPresetDevices(): Promise<PresetDevice[]> {
	const devices = new Set<PresetDevice>(["screen", "computer-keyboard"])
	try {
		if (Array.from(navigator.getGamepads?.() ?? []).some((pad) => pad?.connected)) {
			devices.add("gamepad")
		}
	} catch {
		/* Device APIs may be blocked. */
	}
	try {
		for (const device of (await navigator.mediaDevices?.enumerateDevices()) ?? []) {
			if (device.kind === "audioinput") {
				devices.add("microphone")
			}
			if (device.kind === "videoinput") {
				devices.add("camera")
			}
		}
	} catch {
		/* Keep screen and keyboard available. */
	}
	try {
		const permission = await navigator.permissions?.query({
			name: "midi",
			sysex: false
		} as unknown as PermissionDescriptor)
		if (permission?.state === "granted" && navigator.requestMIDIAccess) {
			const midi = await navigator.requestMIDIAccess()
			if (Array.from(midi.inputs.values()).some((input) => input.state === "connected")) {
				devices.add("midi")
			}
		}
	} catch {
		/* Never request a permission as a fallback. */
	}
	return [...devices]
}