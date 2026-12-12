import { DEFAULT_ACCESS_PROFILE, type AccessProfile } from "./access-profile"
import {
	matchAudience,
	type AudienceQuery,
	type PresetAccess,
	type PresetAge,
	type PresetAudience,
	type PresetDevice
} from "./preset-audience"
import type { DetectedDevice, DetectedDeviceKind } from "./device-detector"

/**
 * The questions the setup wizard asks (how many people, who, with what) and how the
 * answers become a preset ranking and a set of accessibility settings. Pure logic: the
 * wizard owns the screens.
 */

export const PLAYER_GROUPS = [
	{ id: "solo", label: "Just me", hint: "One person plays.", emoji: "🙂", players: [1] },
	{
		id: "few",
		label: "2–4 of us",
		hint: "A few friends or family.",
		emoji: "👫",
		players: [2, 3, 4]
	},
	{
		id: "group",
		label: "A group or class",
		hint: "Lots of people together.",
		emoji: "🧑‍🤝‍🧑",
		players: [6, 12, 30]
	}
] as const
export type PlayerGroupId = (typeof PLAYER_GROUPS)[number]["id"]

export const WHO_PLAYS = [
	{
		id: "young-child",
		label: "A young child",
		hint: "Around 3 to 6 years old.",
		emoji: "🧸",
		ages: ["young-child"]
	},
	{
		id: "child",
		label: "An older child",
		hint: "Around 7 to 12 years old.",
		emoji: "🎒",
		ages: ["child"]
	},
	{
		id: "grown",
		label: "A teenager or adult",
		hint: "13 or older.",
		emoji: "🎧",
		ages: ["teen", "adult"]
	},
	{
		id: "needs-help",
		label: "Someone who needs things easier to see, hear or reach",
		hint: "Tell us what would help.",
		emoji: "🤝",
		ages: []
	}
] as const satisfies readonly {
	id: string
	label: string
	hint: string
	emoji: string
	ages: readonly PresetAge[]
}[]
export type WhoPlaysId = (typeof WHO_PLAYS)[number]["id"]

export const ACCESS_TOGGLES = [
	{ id: "hard-to-see", label: "Hard to see the screen", access: "low-vision" },
	{ id: "cant-see", label: "Can't see the screen", access: "blind" },
	{ id: "hard-to-hear", label: "Hard to hear", access: "hard-of-hearing" },
	{ id: "cant-hear", label: "Can't hear", access: "deaf" },
	{ id: "one-switch", label: "Uses one button or switch", access: "one-switch" },
	{ id: "hard-to-reach", label: "Finds reaching hard", access: "limited-reach" },
	{ id: "keep-simple", label: "Likes things simple", access: "cognitive" }
] as const satisfies readonly { id: string; label: string; access: PresetAccess }[]
export type AccessToggleId = (typeof ACCESS_TOGGLES)[number]["id"]

export const DEVICE_CARDS = [
	{
		id: "screen",
		label: "The screen",
		hint: "Tap the picture keys. Always ready.",
		emoji: "👆",
		devices: []
	},
	{
		id: "midi",
		label: "Music keyboard",
		hint: "A piano-style keyboard you plug in.",
		emoji: "🎹",
		devices: ["midi"]
	},
	{
		id: "gamepad",
		label: "Game controller",
		hint: "The kind you use for games.",
		emoji: "🎮",
		devices: ["gamepad"]
	},
	{
		id: "microphone",
		label: "Microphone or voice",
		hint: "Sing, hum or clap.",
		emoji: "🎤",
		devices: ["microphone"]
	},
	{
		id: "camera",
		label: "Camera and hands",
		hint: "Wave your hands in the air.",
		emoji: "✋",
		devices: ["camera"]
	},
	{
		id: "switch",
		label: "Big button or switch",
		hint: "One large button to press.",
		emoji: "🔴",
		devices: ["switch"]
	},
	{
		id: "bluetooth",
		label: "Bluetooth keyboard",
		hint: "A music keyboard with no cable.",
		emoji: "📶",
		devices: ["bluetooth-midi", "midi"]
	}
] as const satisfies readonly {
	id: string
	label: string
	hint: string
	emoji: string
	devices: readonly PresetDevice[]
}[]
export type DeviceCardId = (typeof DEVICE_CARDS)[number]["id"]

export interface WizardPeople {
	group: PlayerGroupId
	who: WhoPlaysId
	/** Only used when `who` is "needs-help". */
	toggles: readonly AccessToggleId[]
	devices: readonly DeviceCardId[]
}

export const DEFAULT_PEOPLE: WizardPeople = {
	group: "solo",
	who: "child",
	toggles: [],
	devices: ["screen"]
}

const DETECTED_CARD: Record<DetectedDeviceKind, DeviceCardId> = {
	midi: "midi",
	gamepad: "gamepad",
	camera: "camera",
	microphone: "microphone"
}

/** The picture card a plugged-in kind of device ticks. */
export const cardForKind = (kind: DetectedDeviceKind): DeviceCardId => DETECTED_CARD[kind]

/** The picture cards plugged-in devices tick. Cameras and microphones count once they are listed. */
export function cardsForDetected(devices: readonly Pick<DetectedDevice, "kind">[]): DeviceCardId[] {
	return [...new Set(devices.map(({ kind }) => cardForKind(kind)))]
}

export function accessNeeds(people: Pick<WizardPeople, "who" | "toggles">): PresetAccess[] {
	if (people.who !== "needs-help") {
		return []
	}
	return ACCESS_TOGGLES.filter(({ id }) => people.toggles.includes(id)).map(
		({ access }) => access
	)
}

export function presetDevices(cards: readonly DeviceCardId[]): PresetDevice[] {
	return [
		...new Set(
			DEVICE_CARDS.filter(({ id }) => cards.includes(id)).flatMap(({ devices }) => devices)
		)
	]
}

/** One query per player count and age the answers could mean; a preset takes its best. */
export function audienceQueries(people: WizardPeople): AudienceQuery[] {
	const players = PLAYER_GROUPS.find(({ id }) => id === people.group)!.players
	const ages: readonly (PresetAge | undefined)[] = WHO_PLAYS.find(({ id }) => id === people.who)!
		.ages.length
		? WHO_PLAYS.find(({ id }) => id === people.who)!.ages
		: [undefined]
	const access = accessNeeds(people)
	const devices = presetDevices(people.devices)
	return players.flatMap((count) =>
		ages.map((age) => ({ players: count, ...(age ? { age } : {}), access, devices }))
	)
}

export interface RankedPreset<T> {
	entry: T
	score: number
}

/**
 * Playable presets (nothing required that the player lacks), best fit first.
 * Equal scores keep the catalogue's own order.
 */
export function rankPresets<T extends { audience?: PresetAudience }>(
	entries: readonly T[],
	people: WizardPeople
): RankedPreset<T>[] {
	const queries = audienceQueries(people)
	return entries
		.map((entry, index) => {
			const matches = queries.map((query) => matchAudience(entry.audience, query))
			return {
				entry,
				index,
				playable: matches.every(({ missing }) => !missing.length),
				score: Math.max(...matches.map(({ score }) => score))
			}
		})
		.filter(({ playable }) => playable)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map(({ entry, score }) => ({ entry, score }))
}

type Level<T extends string> = readonly T[]
const TARGETS: Level<AccessProfile["targetSize"]> = ["default", "large", "xlarge"]
const FONTS: Level<AccessProfile["fontScale"]> = ["default", "large", "xlarge", "xxlarge"]
const SPACING: Level<AccessProfile["textSpacing"]> = ["default", "comfortable", "wide"]
const FOCUS: Level<AccessProfile["focusIndicator"]> = ["default", "enhanced", "maximum"]
const bigger = <T extends string>(levels: Level<T>, a: T, b: T) =>
	levels.indexOf(a) >= levels.indexOf(b) ? a : b

export type SensoryPreset = "none" | "low-vision" | "deaf-tactile"

export interface PeopleAccess {
	/** Undefined when nothing needs changing, so the app keeps the player's own settings. */
	profile?: AccessProfile
	sensory: SensoryPreset
}

/**
 * The access-profile settings that make a chosen preset open comfortably: larger text and
 * targets, high contrast, calmer motion, switch scanning or dwell, and the sensory output set.
 */
export function accessForPeople(people: WizardPeople): PeopleAccess {
	const needs = new Set(accessNeeds(people))
	let profile: AccessProfile = { ...DEFAULT_ACCESS_PROFILE }
	let sensory: SensoryPreset = "none"
	let changed = false
	const set = (patch: Partial<AccessProfile>) => {
		profile = { ...profile, ...patch }
		changed = true
	}
	const grow = (target: AccessProfile["targetSize"], font: AccessProfile["fontScale"]) =>
		set({
			targetSize: bigger(TARGETS, profile.targetSize, target),
			fontScale: bigger(FONTS, profile.fontScale, font)
		})
	if (people.who === "young-child") {
		grow("large", "large")
		set({ padCount: 4, label: "Young player" })
	}
	if (needs.has("low-vision")) {
		grow("xlarge", "xlarge")
		set({
			contrast: "high",
			focusIndicator: bigger(FOCUS, profile.focusIndicator, "maximum"),
			textSpacing: bigger(SPACING, profile.textSpacing, "comfortable"),
			underlineLinks: true
		})
	}
	if (needs.has("blind")) {
		grow("xlarge", "xlarge")
		set({ contrast: "high", auditoryCue: "speech", announcements: "normal" })
		sensory = "low-vision"
	}
	if (needs.has("hard-of-hearing")) {
		set({ beatFlash: true })
	}
	if (needs.has("deaf")) {
		set({ beatFlash: true })
		sensory = "deaf-tactile"
	}
	if (needs.has("one-switch")) {
		grow("xlarge", "large")
		set({
			scanMode: "auto-1-switch",
			scanMs: 1500,
			auditoryCue: profile.auditoryCue === "speech" ? "speech" : "tone",
			stabilizerEnabled: true,
			debounceMs: 350,
			padCount: 4
		})
	}
	if (needs.has("limited-reach")) {
		grow("xlarge", "large")
		set({ dwellMs: 900, stabilizerEnabled: true, holdThresholdMs: 100 })
	}
	if (needs.has("cognitive")) {
		grow("large", "large")
		set({
			reducedMotion: "reduce",
			textSpacing: bigger(SPACING, profile.textSpacing, "comfortable"),
			readableFont: "sans",
			announcements: needs.has("blind") ? "normal" : "minimal",
			padCount: 4
		})
	}
	return { profile: changed ? profile : undefined, sensory }
}