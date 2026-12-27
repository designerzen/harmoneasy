import type { TransformerPreset } from "audiobus/io/preset-library"
import { presetContext } from "./preset-catalogue"
import { elementIcon } from "./element-icons"
import { publishedPreset } from "../../services/preset-files"
import { findGuitarModel, findGuitarTuning } from "audiobus/instruments/guitar/models"

// Stylised note diagrams, rather than audio waveforms: each score describes the
// musical gesture of the preset, not a promised recording of its output.
const SCORES: Record<string, { notes: number[][]; colour: string; gesture: string }> = {
	"acid-house": {
		notes: [
			[0, 1],
			[1, 3],
			[2, 5],
			[4, 1],
			[5, 3],
			[6, 5],
			[8, 1],
			[9, 3],
			[10, 5]
		],
		colour: "#b8e66c",
		gesture: "Short ascending minor bass figures"
	},
	"techno-pulse": {
		notes: [
			[0, 1],
			[2, 1],
			[4, 1],
			[6, 2],
			[8, 1],
			[10, 3]
		],
		colour: "#f38e94",
		gesture: "Clipped low notes in a driving rhythm"
	},
	"dub-stabs": {
		notes: [
			[1, 1],
			[1, 3],
			[1, 5],
			[5, 1],
			[5, 3],
			[5, 5],
			[9, 2],
			[9, 4],
			[9, 6]
		],
		colour: "#88d6a4",
		gesture: "Minor chord stabs on the offbeat"
	},
	"disco-keys": {
		notes: [
			[0, 2],
			[0, 4],
			[0, 6],
			[0, 8],
			[3, 3],
			[3, 5],
			[3, 7],
			[3, 9]
		],
		colour: "#efbce2",
		gesture: "Bright seventh chords with short gates"
	},
	"ambient-drift": {
		notes: [
			[0, 8],
			[3, 6],
			[6, 4],
			[9, 2]
		],
		colour: "#a5c8ef",
		gesture: "Widely spaced descending chord tones"
	},
	"c-major-sketchbook": {
		notes: [
			[0, 3],
			[2, 5],
			[4, 7],
			[6, 5],
			[8, 3]
		],
		colour: "#60c9b2",
		gesture: "A melody settling into a major scale"
	},
	"a-minor-nocturne": {
		notes: [
			[0, 7],
			[2, 5],
			[4, 4],
			[6, 2],
			[8, 4]
		],
		colour: "#b3a0f4",
		gesture: "A descending minor melody"
	},
	"d-dorian-session": {
		notes: [
			[0, 2],
			[2, 4],
			[4, 5],
			[6, 8],
			[8, 7]
		],
		colour: "#87b9f7",
		gesture: "A rising modal melody"
	},
	"minimal-motion": {
		notes: [
			[0, 4],
			[3, 5],
			[6, 4],
			[9, 3]
		],
		colour: "#8cd5bd",
		gesture: "Short notes with space between them"
	},
	"classic-chord": {
		notes: [
			[1, 2],
			[1, 4],
			[1, 6],
			[6, 3],
			[6, 5],
			[6, 7]
		],
		colour: "#edbd74",
		gesture: "Single notes expanded into three-note chords"
	},
	"minor-chord-diary": {
		notes: [
			[1, 2],
			[1, 4],
			[1, 5],
			[6, 1],
			[6, 3],
			[6, 5]
		],
		colour: "#ba9bdc",
		gesture: "Two groups of minor chord tones"
	},
	"seventh-heaven": {
		notes: [
			[1, 1],
			[1, 3],
			[1, 5],
			[1, 7],
			[6, 2],
			[6, 4],
			[6, 6],
			[6, 8]
		],
		colour: "#e3b78f",
		gesture: "Four-note chords stacked in harmony"
	},
	"offbeat-chord-stabs": {
		notes: [
			[1, 2],
			[1, 4],
			[1, 6],
			[5, 2],
			[5, 4],
			[5, 6],
			[9, 2],
			[9, 4],
			[9, 6]
		],
		colour: "#ef9e7a",
		gesture: "Short chord stabs between the beats"
	},
	"chord-arpeggiator": {
		notes: [
			[0, 2],
			[2, 4],
			[4, 6],
			[6, 2],
			[8, 4],
			[10, 6]
		],
		colour: "#85c6f5",
		gesture: "Chord tones climbing in a repeating arpeggio"
	},
	"falling-minor-arp": {
		notes: [
			[0, 8],
			[2, 6],
			[4, 4],
			[6, 7],
			[8, 5],
			[10, 3]
		],
		colour: "#ada3f3",
		gesture: "Falling minor chord tones"
	},
	"two-octave-pendulum": {
		notes: [
			[0, 1],
			[1, 3],
			[2, 5],
			[3, 7],
			[4, 9],
			[5, 7],
			[6, 5],
			[7, 3],
			[8, 1]
		],
		colour: "#76c8d4",
		gesture: "An arpeggio sweeping up and down"
	},
	"triplet-cascade": {
		notes: [
			[0, 2],
			[1, 4],
			[2, 6],
			[4, 3],
			[5, 5],
			[6, 7],
			[8, 4],
			[9, 6],
			[10, 8]
		],
		colour: "#9bacfa",
		gesture: "Climbing notes in groups of three"
	},
	"staccato-arp": {
		notes: [
			[0, 2],
			[2, 4],
			[4, 6],
			[6, 3],
			[8, 5],
			[10, 7]
		],
		colour: "#68d2ba",
		gesture: "Short detached arpeggio notes"
	},
	"shuffled-chord-tones": {
		notes: [
			[0, 4],
			[1, 8],
			[2, 2],
			[4, 6],
			[5, 4],
			[7, 2],
			[8, 8],
			[10, 6]
		],
		colour: "#de9dcd",
		gesture: "Chord tones rearranged into a varied pattern"
	},
	"double-tap": {
		notes: [
			[0, 4],
			[1, 4],
			[4, 6],
			[5, 6],
			[8, 3],
			[9, 3]
		],
		colour: "#f0ae79",
		gesture: "Pairs of short repeated notes"
	},
	"chord-repeater": {
		notes: [
			[0, 2],
			[0, 4],
			[0, 6],
			[3, 2],
			[3, 4],
			[3, 6],
			[6, 2],
			[6, 4],
			[6, 6],
			[9, 2],
			[9, 4],
			[9, 6]
		],
		colour: "#e3ad74",
		gesture: "Four evenly repeated chords"
	},
	"ratchet-fill": {
		notes: Array.from({ length: 8 }, (_, i) => [i + 1, 5]),
		colour: "#f4948d",
		gesture: "A rapid burst of eight strikes"
	},
	"late-answer": {
		notes: [
			[3, 3],
			[5, 6],
			[7, 5],
			[9, 3]
		],
		colour: "#9dbce9",
		gesture: "A phrase shifted later in time"
	},
	"bass-register": {
		notes: [
			[0, 1],
			[3, 2],
			[6, 3],
			[9, 1]
		],
		colour: "#78b9cb",
		gesture: "A melody moved into the bass register"
	},
	"upper-octave-sparkle": {
		notes: [
			[0, 7],
			[2, 9],
			[4, 8],
			[6, 7],
			[8, 9],
			[10, 8]
		],
		colour: "#e9cb87",
		gesture: "Short notes in a high register"
	},
	"fifth-above": {
		notes: [
			[0, 5],
			[2, 7],
			[4, 6],
			[6, 8],
			[8, 7]
		],
		colour: "#a9c9ee",
		gesture: "A melodic shape shifted upwards"
	},
	"low-minor-pulse": {
		notes: [
			[0, 1],
			[2, 1],
			[4, 3],
			[6, 2],
			[8, 1],
			[10, 2]
		],
		colour: "#b5a1df",
		gesture: "A low, detached minor pulse"
	}
}

export function createPresetArtwork({
	preset,
	compact = false
}: {
	preset: Pick<TransformerPreset, "id" | "name" | "steps">
	compact?: boolean
}) {
	const id = `preset-art-${crypto.randomUUID()}`
	const context = presetContext(preset)
	const output = context?.outputs?.[0]
	const icon = output
		? elementIcon(
				output.factory === "polyphonic" || output.factory === "instrument"
					? "instrument"
					: "output",
				output.type ?? ""
			)
		: preset.steps.length
			? elementIcon("transformer", preset.steps[0].type)
			: elementIcon("input", "onscreen-keyboard")
	const seed = [...preset.id].reduce(
		(value, character) => (value * 31 + character.charCodeAt(0)) >>> 0,
		0
	)
	const score = SCORES[preset.id] ??
		(context?.presets[0] ? SCORES[context.presets[0]] : undefined) ?? {
			notes: Array.from({ length: Math.max(3, preset.steps.length) }, (_, i) => [
				(i * 10) / Math.max(3, preset.steps.length),
				2 + (((seed >>> (i % 8)) + i * 3) % 7)
			]),
			colour: `oklch(78% 0.11 ${seed % 360})`,
			gesture: context?.description ?? "A custom musical chain"
		}
	const short = /staccato|minimal|tap|ratchet|pulse|stabs|sparkle/.test(preset.id)
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
	const add = (
		tag: string,
		attributes: Record<string, string | number>,
		parent: Element = svg
	) => {
		const node = document.createElementNS(svg.namespaceURI, tag)
		for (const [key, value] of Object.entries(attributes)) {
			node.setAttribute(key, String(value))
		}
		parent.append(node)
		return node
	}
	svg.setAttribute("class", `preset-artwork${compact ? " preset-artwork-small" : ""}`)
	svg.setAttribute("viewBox", "0 0 320 160")
	if (compact) {
		svg.setAttribute("aria-hidden", "true")
	} else {
		svg.setAttribute("role", "img")
		svg.setAttribute("aria-label", `${preset.name}: ${score.gesture}`)
	}
	const gradient = add("linearGradient", { id, x2: 1, y2: 1 }, add("defs", {}))
	add(
		"stop",
		{ style: "stop-color: oklch(26% var(--neutral-chroma) var(--theme-hue))" },
		gradient
	)
	add(
		"stop",
		{ offset: 1, style: "stop-color: oklch(15% var(--neutral-chroma) var(--theme-hue))" },
		gradient
	)
	add("rect", { width: 320, height: 160, rx: 14, fill: `url(#${id})` })
	// Show the actual string pitches and pickup or soundhole on the guitar cards.
	const guitar = preset.id.startsWith("guitar:")
		? publishedPreset(preset.id)?.page.workspace.devices.find(
				(device: { definition: { type?: string } }) => device.definition.type === "guitar"
			)?.definition.options
		: undefined
	if (guitar) {
		const model = findGuitarModel(guitar.model)
		const tuning = findGuitarTuning(guitar.tuning)
		const capo = guitar.capo ?? 0
		const label = tuning.name.split(" (")[0] + (capo ? ` · Capo ${capo}` : "")
		const accent = score.colour
		if (!compact) {
			svg.setAttribute("aria-label", `${preset.name}, ${model.name}, ${label}`)
		}
		add("rect", { x: 155, y: 30, width: 165, height: 100, rx: 30, fill: accent, opacity: 0.28 })
		if (model.pickup) {
			for (const x of [195, 244]) {
				add("rect", {
					x,
					y: 44,
					width: model.pickup.humbucker ? 28 : 16,
					height: 72,
					rx: 7,
					fill: "#14151a",
					stroke: accent
				})
			}
		} else {
			add("circle", {
				cx: 225,
				cy: 80,
				r: 43,
				fill: "#14151a",
				stroke: accent,
				"stroke-width": 3
			})
			add("circle", { cx: 225, cy: 80, r: 38, fill: "none", stroke: accent })
		}
		add("rect", { x: 32, y: 42, width: 143, height: 76, fill: "#16181e", stroke: accent })
		for (const x of [34, 67, 97, 125, 151, 174]) {
			add("path", { d: `M${x} 43v74`, stroke: accent, "stroke-width": x === 34 ? 5 : 1 })
		}
		for (const cx of [111, 163]) {
			add("circle", { cx, cy: 80, r: 3, fill: accent })
		}
		add("rect", {
			x: 285,
			y: 42,
			width: 10,
			height: 76,
			rx: 3,
			fill: "#191a20",
			stroke: accent
		})
		const ink = { fill: "#f5f5f5", "font-weight": 600 }
		const names = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"]
		tuning.notes.forEach((note, index) => {
			const y = 110 - index * 12
			add("text", {
				x: 15,
				y: y + 4,
				"font-size": 11,
				"text-anchor": "middle",
				...ink
			}).textContent = names[(note + capo) % 12]
			add("path", { d: `M34 ${y}H290`, stroke: ink.fill, "stroke-width": 2 - index * 0.22 })
			if (model.twelveString) {
				add("path", { d: `M34 ${y - 3}H290`, stroke: ink.fill, opacity: 0.7 })
			}
		})
		const caption = { class: "preset-artwork-caption", x: 15 }
		add("text", { ...caption, y: 23, "font-size": 16, ...ink }).textContent = model.name
		add("text", { ...caption, y: 148, "font-size": 14, fill: accent }).textContent = label
		return svg
	}
	add("circle", { cx: 270, cy: 16, r: 110, fill: score.colour, opacity: 0.08 })
	for (let i = 0; i < 5; i++) {
		add("path", { d: `M24 ${32 + i * 24}H296`, stroke: "#ffffff", "stroke-opacity": 0.08 })
	}
	for (let i = 0; i < 4; i++) {
		add("path", { d: `M${32 + i * 80} 24V140`, stroke: "#ffffff", "stroke-opacity": 0.06 })
	}
	score.notes.forEach(([time, pitch], index) =>
		add("rect", {
			x: 28 + time * 23,
			y: 132 - pitch * 11,
			width: short ? 11 : 25,
			height: 7,
			rx: 3.5,
			fill: score.colour,
			opacity: 0.65 + (index % 3) * 0.15
		})
	)
	add("circle", {
		class: "preset-artwork-badge",
		cx: 278,
		cy: 34,
		r: 24,
		style: "fill: oklch(19% var(--neutral-chroma) var(--theme-hue))"
	})
	add("image", { class: "preset-artwork-icon", href: icon, x: 262, y: 18, width: 32, height: 32 })
	if (context?.category === "Accessibility") {
		const group = add("g", {})
		add(
			"rect",
			{
				x: 106,
				y: 42,
				width: 108,
				height: 76,
				rx: 16,
				style: "fill: oklch(19% var(--neutral-chroma) var(--theme-hue))",
				stroke: score.colour
			},
			group
		)
		add("image", { href: icon, x: 130, y: 50, width: 60, height: 60 }, group)
	}
	add("path", { d: "M24 144H296", stroke: score.colour, "stroke-opacity": 0.25 })
	return svg
}