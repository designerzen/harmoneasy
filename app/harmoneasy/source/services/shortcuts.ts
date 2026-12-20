import type { ShortcutDefinition } from "audiobus/hardware/keyboard/shortcut-registry"

/** Global shortcuts. Register them with registerShortcut so they can be listed and checked for conflicts. */

export const PALETTE_SHORTCUT = {
	id: "palette.open",
	chord: "Mod+K",
	description: "Open the command palette",
	group: "General"
} as const satisfies ShortcutDefinition

export const CLOCK_TICK_SHORTCUT = {
	id: "clock.manual-tick",
	chord: "Space",
	description: "Advance the manual clock by one tick",
	group: "Clock"
} as const satisfies ShortcutDefinition

export const EXIT_SOLO_SHORTCUT = {
	id: "workspace.exit-solo",
	chord: "Escape",
	description: "Leave the solo chain view",
	group: "Workspace"
} as const satisfies ShortcutDefinition

/** The musical keyboard's built-in shortcuts (packages/audiobus/hardware/keyboard/keyboard.ts). */
export const MUSICAL_KEYBOARD_SHORTCUTS: ShortcutDefinition[] = [
	{ id: "keyboard.stop", chord: "Escape", description: "Stop playback", group: "Playback" },
	{
		id: "keyboard.stop-delete",
		chord: "Delete",
		description: "Stop playback",
		group: "Playback"
	},
	{ id: "keyboard.toggle", chord: "Enter", description: "Play or pause", group: "Playback" },
	{ id: "keyboard.tempo-tap", chord: "Space", description: "Tap tempo", group: "Playback" },
	{ id: "keyboard.bend-up", chord: "ArrowLeft", description: "Bend pitch", group: "Playback" },
	{ id: "keyboard.bend-down", chord: "ArrowRight", description: "Bend pitch", group: "Playback" },
	{ id: "keyboard.tempo-up", chord: "ArrowUp", description: "Raise tempo", group: "Playback" },
	{ id: "keyboard.tempo-down", chord: "ArrowDown", description: "Lower tempo", group: "Playback" }
]

export const APP_SHORTCUTS: ShortcutDefinition[] = [
	PALETTE_SHORTCUT,
	CLOCK_TICK_SHORTCUT,
	EXIT_SOLO_SHORTCUT,
	...MUSICAL_KEYBOARD_SHORTCUTS
]

/**
 * Chords deliberately shared by shortcuts that are never active together, or where
 * the registered shortcut takes precedence: the manual clock owns Space while it is
 * the clock source, and Escape leaves solo view before it stops playback.
 */
export const CONTEXTUAL_OVERLAPS = [
	["clock.manual-tick", "keyboard.tempo-tap"],
	["workspace.exit-solo", "keyboard.stop"]
]