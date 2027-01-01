import { element, icon } from "./dom"
import { elementDescription, elementIcon } from "./element-icons"
import { presetContext, presetSound } from "./preset-catalogue"
import type { DiscoveryPreset } from "./preset-discovery"
import { isWorkspacePreset } from "../../services/preset-files"
import { publishedPreset } from "../../services/preset-files"
import {
	missingDevices,
	type PresetAudience,
	type PresetDevice
} from "../../services/preset-audience"

/** Each device's symbol, which is decorative, and its name. */
const DEVICE_LABELS: Record<string, [symbol: string, name: string]> = {
	screen: ["▣", "Screen"],
	"computer-keyboard": ["⌨", "Keyboard"],
	midi: ["♬", "MIDI instrument"],
	gamepad: ["🎮", "Gamepad"],
	microphone: ["🎤", "Microphone"],
	camera: ["▣", "Camera"],
	switch: ["●", "Switch"],
	"stream-deck": ["▦", "Stream Deck"],
	"phone-motion": ["↔", "Phone motion"],
	vibration: ["≈", "Vibration"]
}
const AGE_LABELS: Record<string, string> = {
	"young-child": "Young child",
	child: "Child",
	teen: "Teen",
	adult: "Adult"
}

const playersText = ({ min, max }: { min: number; max: number }) =>
	`${min === max ? min : `${min}–${max}`} ${max === 1 ? "player" : "players"}`

/** What a row warns about: a group to play with, or a device that is needed but not found. */
export function createPresetNeeds(audience: PresetAudience | undefined, devices: PresetDevice[]) {
	const missing = missingDevices(audience, devices).map((device) =>
		(DEVICE_LABELS[device]?.[1] ?? device).replace(/^[A-Z](?=[a-z])/, (letter) =>
			letter.toLowerCase()
		)
	)
	const facts = [
		...((audience?.players?.min ?? 1) > 1 ? [`For ${playersText(audience!.players!)}`] : []),
		...(missing.length ? [`Needs ${missing.join(" and ")}`] : [])
	]
	return facts.length ? element("span", "preset-needs", facts.join(" · ")) : undefined
}

export function createAudienceBadges(audience?: PresetAudience, includeAges = false) {
	const badges = element("ul", "preset-audience-badges")
	badges.setAttribute("aria-label", "Players, devices and ages")
	const add = (symbol: string, text: string) => {
		const badge = element("li")
		if (symbol) {
			const mark = element("span", "", symbol)
			mark.setAttribute("aria-hidden", "true")
			badge.append(mark)
		}
		badge.append(text)
		badges.append(badge)
	}
	if (audience?.players) {
		add("♟", playersText(audience.players))
	}
	const required = new Set<string>(audience?.requires?.length ? audience.requires : ["screen"])
	for (const device of required) {
		const [symbol, name] = DEVICE_LABELS[device] ?? ["", device]
		add(symbol, name)
	}
	for (const device of audience?.worksWith ?? []) {
		if (!required.has(device)) {
			const [symbol, name] = DEVICE_LABELS[device] ?? ["", device]
			add(symbol, `${name} optional`)
		}
	}
	if (includeAges) {
		for (const age of audience?.ages ?? []) {
			add("", AGE_LABELS[age])
		}
	}
	return badges
}

/** Everything about one preset, with the player that lets it be heard after its name. */
export function createPresetDetails(preset: DiscoveryPreset, player: HTMLElement) {
	const article = element("article", "preset-details")
	const audience = publishedPreset(preset.id)?.page.catalogue?.audience ?? preset.audience
	const summary = audience?.blurb || preset.description
	article.append(
		element("h3", "", preset.name),
		element("p", "", summary),
		player,
		createAudienceBadges(audience, true)
	)
	const details = element("div", "preset-steps")
	if (preset.description !== summary) {
		details.append(element("p", "", preset.description))
	}
	details.append(
		element("h4", "", preset.category === "Guitar" ? "How to play" : "Why use it"),
		element("p", "", preset.useCase)
	)
	if (presetSound(preset)) {
		details.append(element("h4", "", "Outputs"), element("p", "", presetSound(preset)))
	}
	if (preset.steps.length || preset.category !== "Guitar") {
		details.append(
			element(
				"h4",
				"",
				preset.steps.length
					? `How it works · ${preset.steps.length} ${preset.steps.length === 1 ? "step" : "steps"}`
					: "How it works"
			)
		)
	}
	if (!preset.steps.length && preset.category !== "Guitar") {
		details.append(
			element(
				"p",
				"",
				"Notes pass through unchanged, preserving the pitch, timing and length you play."
			)
		)
	}
	const list = element("ol")
	for (const step of preset.steps) {
		const item = element("li")
		item.title = elementDescription("transformer", step.type, step.type)
		item.append(
			icon(elementIcon("transformer", step.type), item.title),
			document.createTextNode(step.summary)
		)
		list.append(item)
	}
	details.append(list)
	article.append(
		details,
		element(
			"p",
			"preset-hint",
			(isWorkspacePreset(preset)
				? "Loads the complete instrument, including every layer, its inputs and control surfaces. Loading replaces the current workspace."
				: presetContext(preset)
					? "A new chain includes only the outputs listed above. Applying to an existing chain keeps its current inputs and outputs."
					: "Keeps the notes you play as the starting point and processes them in the order above. Uses your chain’s input and instrument.") +
				" Change the key, tempo and transformer settings to suit your piece."
		)
	)
	return article
}