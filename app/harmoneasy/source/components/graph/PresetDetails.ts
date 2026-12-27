import { element, icon } from "./dom"
import { elementDescription, elementIcon } from "./element-icons"
import { createPresetArtwork } from "./PresetArtwork"
import { presetContext, presetSound } from "./preset-catalogue"
import type { TransformerPreset } from "audiobus/io/transformer-presets"
import { isWorkspacePreset } from "../../services/preset-files"
import { publishedPreset } from "../../services/preset-files"
import type { PresetAudience } from "../../services/preset-audience"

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

/** What a card needs at a glance: the players, and any device beyond the screen it must have. */
export function createAudienceSummary(audience?: PresetAudience) {
	const facts = audience?.players ? [playersText(audience.players)] : []
	for (const device of new Set(audience?.requires)) {
		if (device !== "screen") {
			facts.push(DEVICE_LABELS[device]?.[1] ?? device)
		}
	}
	return element("p", "preset-audience-summary", facts.join(" · "))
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

export function createPresetDetails(preset: TransformerPreset) {
	const article = element("article", "preset-details")
	const audience = publishedPreset(preset.id)?.page.catalogue?.audience
	article.append(
		createPresetArtwork({ preset }),
		element(
			"span",
			"preset-category",
			isWorkspacePreset(preset) ? "Starts a new setup" : "Adds to this chain"
		),
		element("h3", "", preset.name),
		element("p", "", audience?.blurb || preset.description),
		createAudienceBadges(audience, true)
	)
	const details = element("div", "preset-steps")
	details.append(
		element("p", "", preset.description),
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