import type IOChainManager from "audiobus/io/IO-chain-manager"
import { NOTE_NAMES, SCALE_FAMILIES, scaleNeighbours } from "audiobus/io/harmony"
import { mapPitchSet } from "audiobus/tuning/pitch-class-set"
import { TransformerChordTrack } from "audiobus/io/transformers/transformer-chord-track"
import { gadgetSelect } from "audiobus/io/device-controls"
import {
	EVENT_CHAINS_UPDATED,
	EVENT_CLOSE,
	EVENT_HARMONY_CHANGED,
	EVENT_HARMONY_SETTINGS_CHANGED,
	EVENT_WORKSPACE_RESTORED
} from "audiobus/events/event-constants"
import { action, element, section } from "./music-tools-dom"

/** Chord shapes relative to their root, as pitch-class masks. */
const CHORD_QUALITIES = [
	{ name: "Major", symbol: "", mask: 145 },
	{ name: "Minor", symbol: "m", mask: 137 },
	{ name: "Dominant seventh", symbol: "7", mask: 1169 },
	{ name: "Major seventh", symbol: "maj7", mask: 2193 },
	{ name: "Minor seventh", symbol: "m7", mask: 1161 },
	{ name: "Diminished", symbol: "dim", mask: 73 },
	{ name: "Augmented", symbol: "aug", mask: 273 },
	{ name: "Suspended fourth", symbol: "sus4", mask: 161 },
	{ name: "Suspended second", symbol: "sus2", mask: 133 }
]
const noteChoices = NOTE_NAMES.map((name, value) => ({ name, value: String(value) }))

/** The session key in the top bar: always visible, and edited in a small dialog. */
export function mountSessionKey(manager: IOChainManager) {
	const abort = new AbortController()
	const dialog = element("dialog")
	dialog.className = "session-key"
	dialog.setAttribute("aria-label", "Session key")
	const status = element("p")
	status.setAttribute("role", "status")
	const open = action(
		"",
		() => {
			dialog.showModal()
			refresh()
		},
		status
	)
	open.classList.add("btn-session-key")
	open.setAttribute("aria-haspopup", "dialog")
	const settings = document.getElementById("btn-settings")
	if (settings) {
		settings.before(open)
	} else {
		document.body.append(open)
	}
	const close = action("", () => dialog.close(), status)
	close.className = "close-icon tertiary"
	close.setAttribute("aria-label", "Close session key")
	const driver = element("p")
	const body = element("div")
	body.className = "music-tools-section"
	dialog.append(element("h2", "Session key"), close, driver, body, status)
	document.body.append(dialog)

	const chordRootOf = () => manager.harmony.chordRoot ?? manager.harmony.root

	const tonic = gadgetSelect("Tonic", noteChoices, "0", (value) => {
		const previous = manager.harmony
		const root = Number(value)
		const shift = root - previous.root
		if (!shift) {
			return
		}
		manager.setHarmony({
			root,
			chordRoot: (chordRootOf() + shift + 12) % 12,
			scale: mapPitchSet(previous.scale, 1, shift),
			chord: mapPitchSet(previous.chord, 1, shift)
		})
	})
	const family = gadgetSelect(
		"Scale",
		[
			...SCALE_FAMILIES.map((f) => ({ name: f.name, value: String(f.mask) })),
			{ name: "Custom", value: "custom" }
		],
		"custom",
		(value) => {
			if (value !== "custom") {
				manager.setHarmony({
					...manager.harmony,
					keySignature: undefined,
					scale: mapPitchSet(Number(value), 1, manager.harmony.root)
				})
			}
		}
	)
	const chordRoot = gadgetSelect("Chord root", noteChoices, "0", (value) => {
		const root = Number(value)
		const shift = root - chordRootOf()
		if (!shift) {
			return
		}
		manager.setHarmony({
			...manager.harmony,
			chordRoot: root,
			chord: mapPitchSet(manager.harmony.chord, 1, shift),
			chordSymbol: undefined,
			bass: undefined
		})
	})
	const quality = gadgetSelect(
		"Chord",
		[
			...CHORD_QUALITIES.map((q) => ({ name: q.name, value: String(q.mask) })),
			{ name: "Custom", value: "custom" }
		],
		"custom",
		(value) => {
			if (value !== "custom") {
				manager.setHarmony({
					...manager.harmony,
					chord: mapPitchSet(Number(value), 1, chordRootOf()),
					chordSymbol: undefined
				})
			}
		}
	)
	body.append(tonic.host, family.host, chordRoot.host, quality.host)

	const followers = () =>
		manager.chains.flatMap((chain) =>
			chain.transformers.flatMap((transformer) =>
				transformer instanceof TransformerChordTrack &&
				transformer.options.source === "live"
					? [{ chain, transformer }]
					: []
			)
		)
	const follow = action(
		"",
		() => {
			const found = followers()
			const chain = manager.activeChain
			const existing = found.find((item) => item.chain === chain) ?? found[0]
			if (existing) {
				manager.setTransformerGlobal(existing.chain, existing.transformer, true)
			} else if (chain) {
				manager.addTransformer(
					chain,
					new TransformerChordTrack({ source: "live", follow: "scale" }),
					{ global: true }
				)
			} else {
				throw new Error("Select a chain first")
			}
			refreshFollow()
		},
		status
	)
	body.append(follow)

	const notes = section(body, "Edit notes")
	const pitches = element("div")
	notes.append(pitches)
	const related = section(body, "Related scales")
	const network = element("div")
	network.className = "harmony-network"
	network.setAttribute("role", "group")
	network.setAttribute("aria-label", "Related scales; choose a node to change scale")
	related.append(
		element("p", "Closer scales change fewer notes. Choosing one keeps the chord."),
		network
	)

	function renderPitches() {
		const focused =
			document.activeElement instanceof HTMLElement &&
			pitches.contains(document.activeElement)
				? document.activeElement.dataset.pitchToggle
				: undefined
		pitches.replaceChildren()
		for (const kind of ["scale", "chord"] as const) {
			const group = element("fieldset")
			group.append(element("legend", kind === "scale" ? "Scale notes" : "Chord notes"))
			NOTE_NAMES.forEach((name, pitch) => {
				const button = action(
					name,
					() =>
						manager.setHarmony({
							...manager.harmony,
							...(kind === "scale"
								? { keySignature: undefined }
								: { chordSymbol: undefined }),
							[kind]: manager.harmony[kind] ^ (1 << pitch)
						}),
					status
				)
				button.dataset.pitchToggle = `${kind}:${pitch}`
				button.setAttribute(
					"aria-pressed",
					String(Boolean(manager.harmony[kind] & (1 << pitch)))
				)
				group.append(button)
			})
			pitches.append(group)
		}
		if (focused) {
			pitches.querySelector<HTMLElement>(`[data-pitch-toggle="${focused}"]`)?.focus()
		}
	}
	function renderNetwork() {
		network.replaceChildren()
		const candidates = [
			{ ...manager.harmony, name: "Current scale", distance: 0 },
			...scaleNeighbours(manager.harmony)
				.filter(
					(candidate) =>
						candidate.scale !== manager.harmony.scale ||
						candidate.root !== manager.harmony.root
				)
				.slice(0, 18)
		]
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
		svg.setAttribute("viewBox", "0 0 100 100")
		svg.setAttribute("preserveAspectRatio", "none")
		svg.setAttribute("aria-hidden", "true")
		network.append(svg)
		candidates.forEach((candidate, i) => {
			const theta = (i * Math.PI * 2) / Math.max(1, candidates.length - 1)
			const radius = i === 0 ? 0 : 25 + candidate.distance * 2
			const x = 50 + Math.cos(theta) * radius
			const y = 50 + Math.sin(theta) * radius
			const line = document.createElementNS("http://www.w3.org/2000/svg", "line")
			for (const [key, value] of Object.entries({ x1: 50, y1: 50, x2: x, y2: y })) {
				line.setAttribute(key, String(value))
			}
			svg.append(line)
			const node = action(
				candidate.name,
				() =>
					manager.setHarmony({
						...manager.harmony,
						root: candidate.root,
						scale: candidate.scale
					}),
				status
			)
			node.style.left = `${x}%`
			node.style.top = `${y}%`
			node.title = `${candidate.distance} changed notes`
			node.setAttribute("aria-pressed", String(i === 0))
			network.append(node)
		})
	}
	function refreshFollow() {
		const everywhere = followers().some((item) => manager.isGlobalTransformer(item.transformer))
		follow.disabled = everywhere
		follow.textContent = everywhere
			? "Follow Key is on every chain"
			: "Add Follow Key to every chain"
	}
	function refresh() {
		const { harmony } = manager
		const scaleMask = mapPitchSet(harmony.scale, 1, -harmony.root)
		const scale = SCALE_FAMILIES.find((f) => f.mask === scaleMask)
		const chordMask = mapPitchSet(harmony.chord, 1, -chordRootOf())
		const chord = CHORD_QUALITIES.find((q) => q.mask === chordMask)
		const key = `${NOTE_NAMES[harmony.root]} ${scale?.name ?? "custom"}`
		const chordName = `${NOTE_NAMES[chordRootOf()]}${chord ? chord.symbol : " custom"}`
		open.textContent = `${key} · ${chordName}`
		open.setAttribute("aria-label", `Session key: ${key}, chord ${chordName}`)
		driver.textContent = manager.externallyControlledHarmony
			? "An external source is setting the key."
			: manager.musicTools.playSections
				? "The session progression sets the key while the transport runs."
				: "You set the key here. Devices that follow the session use it."
		// The dialog's contents are only worth drawing while someone can see them.
		if (!dialog.open) {
			return
		}
		tonic.set(String(harmony.root))
		family.set(scale ? String(scale.mask) : "custom")
		chordRoot.set(String(chordRootOf()))
		quality.set(chord ? String(chord.mask) : "custom")
		refreshFollow()
		renderPitches()
		renderNetwork()
	}
	for (const event of [
		EVENT_HARMONY_CHANGED,
		EVENT_HARMONY_SETTINGS_CHANGED,
		EVENT_WORKSPACE_RESTORED
	]) {
		manager.addEventListener(event, refresh, { signal: abort.signal })
	}
	manager.addEventListener(EVENT_CHAINS_UPDATED, refreshFollow, { signal: abort.signal })
	dialog.addEventListener(EVENT_CLOSE, () => open.isConnected && open.focus(), {
		signal: abort.signal
	})
	refresh()
	return {
		destroy() {
			abort.abort()
			open.remove()
			dialog.remove()
		}
	}
}