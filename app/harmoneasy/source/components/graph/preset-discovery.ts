import type { TransformerPreset } from "audiobus/io/preset-library"
import {
	matchAudience,
	type PresetAudience,
	type PresetDevice
} from "../../services/preset-audience"
import type { PresetUsage } from "../../services/preset-usage"
import { discoveryRank } from "./discovery-search"

export type DiscoveryPreset = TransformerPreset & { audience?: PresetAudience }
export type AudienceFilters = Record<"players" | "ages" | "devices" | "needs", Set<string>>
export const AUDIENCE_FILTERS = {
	players: [
		["1", "1 player"],
		["2+", "2+ players"]
	],
	ages: [
		["young-child", "Young child"],
		["child", "Child"],
		["older", "Teen + adult"]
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
		["see", "See"],
		["hear", "Hear"],
		["reach", "Reach"],
		["simple", "Simple"]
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
					{return (
						!audience?.ages?.length ||
						audience.ages.some((age) =>
							value === "older" ? age === "teen" || age === "adult" : age === value
						)
					)}
				if (group === "devices")
					{return [
						...(audience?.requires ?? []),
						...(audience?.worksWith ?? []),
						...(!audience?.requires?.length ? ["screen"] : [])
					].includes(value as PresetDevice)}
				return audience?.access?.some((need) => NEEDS[value]?.includes(need))
			})
	)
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
	if (matchAudience(audience, { devices }).missing.length) {return false}
	return [...(audience?.requires ?? []), ...(audience?.worksWith ?? [])].some(
		(device) => devices.includes(device) && !ASSUMED_DEVICES.includes(device)
	)
}

export interface PresetShelf {
	id: string
	title: string
	presets: DiscoveryPreset[]
}
/** Pure catalogue projection: no browser or storage access. Difficulty 3 stays in All presets. */
export function buildPresetShelves(
	presets: DiscoveryPreset[],
	usage: PresetUsage,
	devices: PresetDevice[]
): PresetShelf[] {
	const approachable = presets.filter((preset) => preset.audience?.difficulty !== 3)
	const byIds = (ids: string[]) =>
		ids.flatMap((id) => approachable.filter((preset) => preset.id === id))
	const shelves: PresetShelf[] = [
		{ id: "favourites", title: "Your favourites", presets: byIds(usage.favourites) },
		{ id: "recent", title: "Play again", presets: byIds(usage.recent) },
		{
			id: "featured",
			title: "Great places to start",
			presets: approachable.filter((preset) => preset.audience?.featured)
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
			presets: approachable
				.filter((preset) => usage.playCounts[preset.id] > 0)
				.sort((a, b) => usage.playCounts[b.id] - usage.playCounts[a.id])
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
		if (Array.from(navigator.getGamepads?.() ?? []).some((pad) => pad?.connected))
			{devices.add("gamepad")}
	} catch {
		/* Device APIs may be blocked. */
	}
	try {
		for (const device of (await navigator.mediaDevices?.enumerateDevices()) ?? []) {
			if (device.kind === "audioinput") {devices.add("microphone")}
			if (device.kind === "videoinput") {devices.add("camera")}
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
			if (Array.from(midi.inputs.values()).some((input) => input.state === "connected"))
				{devices.add("midi")}
		}
	} catch {
		/* Never request a permission as a fallback. */
	}
	return [...devices]
}