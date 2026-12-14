import { element, icon } from "./dom"
import { elementDescription, elementIcon } from "./element-icons"
import { createPresetArtwork } from "./PresetArtwork"
import { presetContext, presetSound } from "./preset-catalogue"
import type { TransformerPreset } from "audiobus/io/transformer-presets"
import { isWorkspacePreset } from "../../services/preset-files"
import { publishedPreset } from "../../services/preset-files"
import type { PresetAudience } from "../../services/preset-audience"

const DEVICE_LABELS: Record<string, string> = {
	screen: "▣ Screen",
	"computer-keyboard": "⌨ Keyboard",
	midi: "♬ MIDI instrument",
	"bluetooth-midi": "♬ Bluetooth MIDI",
	gamepad: "🎮 Gamepad",
	microphone: "🎤 Microphone",
	camera: "▣ Camera",
	switch: "● Switch",
	"stream-deck": "▦ Stream Deck",
	"phone-motion": "↔ Phone motion",
	vibration: "≈ Vibration"
}
const AGE_LABELS: Record<string, string> = {
	"young-child": "Young child",
	child: "Child",
	teen: "Teen",
	adult: "Adult"
}

export function createAudienceBadges(audience?: PresetAudience, includeAges = false) {
	const badges = element("div", "preset-audience-badges")
	const players = audience?.players
	if (players) {
		badges.append(
			element(
				"span",
				"",
				`♟ ${players.min === players.max ? players.min : `${players.min}–${players.max}`} ${players.max === 1 ? "player" : "players"}`
			)
		)
	}
	for (const device of new Set(audience?.requires?.length ? audience.requires : ["screen"])) {
		badges.append(element("span", "", DEVICE_LABELS[device] ?? device))
	}
	for (const device of audience?.worksWith ?? []) {
		if (
			audience?.requires?.includes(device) ||
			(!audience?.requires?.length && device === "screen")
		) {
			continue
		}
		badges.append(element("span", "", `${DEVICE_LABELS[device] ?? device} optional`))
	}
	if (includeAges) {
		for (const age of audience?.ages ?? []) {
			badges.append(element("span", "", AGE_LABELS[age]))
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
	const details = element("details", "preset-steps")
	details.append(
		element("summary", "", "Details"),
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
				`How it works · ${preset.steps.length} ${preset.steps.length === 1 ? "step" : "steps"}`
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