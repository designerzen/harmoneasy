import { EVENT_CLICK } from "audiobus/events/event-constants"
import { gadgetSelect } from "audiobus/io/device-controls"
import {
	DECK_MODES,
	deckLayout,
	deckMenuLayout,
	type DeckMode
} from "audiobus/io/stream-deck-layout"
import { deckIconSvg, keyDescription, keySvg, svgDataUrl } from "audiobus/io/stream-deck-render"

const MODES = {
	pads: [
		"Pads",
		"Single-note pads with editable labels, notes and number-key triggers, like Cosmo Dots."
	],
	drums: ["Drums", "Kick, snare, hats and percussion. The kick starts at the bottom left."],
	chords: ["Chords", "Columns follow scale degrees; higher rows add sevenths and ninths."],
	notes: ["Notes", "Individual scale notes, with a higher register on each row."],
	samples: [
		"Samples",
		"Numbered sample pads: pad 1 maps to C4 (MIDI 60), pad 2 to C♯4 (61), and so on."
	]
} as const

/** Shared setup content: two downloads, one installation path, six profile screens. */
export function createStreamDeckGuide(base = import.meta.env.BASE_URL) {
	const element = document.createElement("main")
	element.className = "stream-deck-guide"
	element.innerHTML = `
		<header class="deck-guide-header"><a href="${base}" class="deck-brand">HarmonEasy</a><span>Stream Deck · Windows</span></header>
		<section class="deck-intro" aria-labelledby="deck-guide-title"><h1 id="deck-guide-title">HarmonEasy for Stream Deck.</h1><p>One profile. Home + five playable modes.</p></section>
		<section class="deck-downloads" aria-label="Choose your Stream Deck">
			${[
				["regular", "Regular / MK.2", "15 keys · 5 × 3"],
				["xl", "XL", "32 keys · 8 × 4"]
			]
				.map(
					([id, name, size]) => `
			<article class="deck-download"><div class="deck-device-icon" aria-hidden="true">${deckIconSvg("pads")}</div><div><h2>Stream Deck ${name}</h2><p>${size}</p></div><a class="deck-primary" href="${base}stream-deck/HarmonEasy-${id}.streamDeckProfile" download="HarmonEasy-${id}.streamDeckProfile">Download ${id === "regular" ? "Regular" : "XL"} profile</a><a href="${base === "./" ? `./index.html?stream-deck=${id}` : `${base}hardware/stream-deck/${id}/`}">Open ${id === "regular" ? "Regular" : "XL"} music setup →</a></article>`
				)
				.join("")}
		</section>
		<section class="deck-install" aria-labelledby="deck-install-title"><h2 id="deck-install-title">From download to first note</h2><ol>
			<li><strong>Import.</strong> Open the downloaded file with the Elgato Stream Deck app, choose your device if asked and select the HarmonEasy profile.</li>
			<li><strong>Start.</strong> Open the matching music setup above, then choose <strong>Start this preset</strong>. The deck, synth, drum kit and sampler are connected for you.</li>
			<li><strong>Play.</strong> Keep the HarmonEasy window focused. Choose a mode on the deck, then press a pad. <strong>Home</strong> returns to the menu and silences held notes.</li>
		</ol></section>
		<section class="deck-tour" aria-labelledby="deck-tour-title"><div class="deck-tour-heading"><div><h2 id="deck-tour-title">Profile screens</h2></div><div data-deck-model></div></div>
			<nav class="deck-mode-nav" aria-label="Profile screens"><a href="#home" data-screen="home">${deckIconSvg("home")}Home</a>${DECK_MODES.map((mode) => `<a href="#${mode}" data-screen="${mode}">${deckIconSvg(mode)}${MODES[mode][0]}</a>`).join("")}</nav>
			<div data-deck-screen></div>
		</section>
		<section class="deck-notes" aria-label="Playing and troubleshooting"><div><h2>Playing controls</h2><p>In Pads, Chords and Samples, keys 1–9 trigger the first nine pads of the selected bank. Enable <strong>Edit pads</strong> and click a pad to change its label, number key or MIDI notes; each bank saves its own mappings. If you change a trigger, update that pad’s Hotkey action in Stream Deck to match. Use OCT − / + to change register; the root control transposes pitched modes. The input’s scale, velocity and note length controls shape the sound.</p><p>In Samples, load audio into the matching key of <strong>ChromaticSampler</strong> below the deck. Samples play on channel 2, synth notes on 1 and drums on 10. Physical labels show the default mappings; pitch and scale edits update the on-screen deck. Held-key lights appear on screen.</p></div><details><summary>Need a hand?</summary><dl><dt>No sound?</dt><dd>Return to the music setup tab, start the preset and turn up the app’s volume. Press an on-screen pad to check the audio.</dd><dt>Deck does nothing?</dt><dd>Select the HarmonEasy profile in Stream Deck and focus the HarmonEasy window. For an existing session, add a Stream Deck input, choose the correct model and connect an instrument; use MIDI channel 10 for a drum kit.</dd><dt>Stuck note?</dt><dd>Press Home, then Silence. Switching modes or leaving the window also releases notes.</dd><dt>Still using the old profiles?</dt><dd>Import this single profile instead of the four separate mode profiles.</dd></dl></details></section>
		<footer>Number keys 1–9 are reserved for the selected pad bank; letters remain available to QWERTY. Other deck keys use F13–F24. <a href="https://help.elgato.com/hc/en-us/articles/33556495589905-Elgato-Stream-Deck-Download-and-use-Profiles" target="_blank" rel="noopener noreferrer">Elgato import help ↗</a></footer>`
	let model = "xl"
	let screen = "home"
	const host = element.querySelector<HTMLElement>("[data-deck-screen]")!
	const show = () => {
		const columns = model === "xl" ? 8 : 5,
			rows = model === "xl" ? 4 : 3
		const state = {
			mode: screen === "home" ? ("pads" as const) : (screen as DeckMode),
			root: 48,
			scale: "major",
			columns,
			rows
		}
		const keys = (screen === "home" ? deckMenuLayout : deckLayout)(state)
		const title = screen === "home" ? "Home" : MODES[screen as DeckMode][0]
		const description =
			screen === "home"
				? "Pick a mode. Setup opens this guide; Silence ends sounding notes."
				: MODES[screen as DeckMode][1]
		host.innerHTML = `<section aria-label="${title} screen"><div class="deck-screen-description"><h3>${title}</h3><p>${description}</p></div><figure><div class="deck-preview" style="--deck-columns:${columns}">${keys.map((key) => `<img src="${svgDataUrl(keySvg(key))}" alt="${keyDescription(key)}" width="144" height="144" loading="lazy"/>`).join("")}</div><figcaption>${model === "xl" ? "XL · 32 keys" : "Regular · 15 keys"} · ${screen === "home" ? "Mode menu" : `${columns * (rows - 1)} playing keys + controls`}</figcaption></figure></section>`
		element.querySelectorAll<HTMLAnchorElement>("[data-screen]").forEach((link) => {
			if (link.dataset.screen === screen) {
				link.setAttribute("aria-current", "page")
			} else {
				link.removeAttribute("aria-current")
			}
		})
	}
	const select = gadgetSelect(
		"Preview device",
		[
			{ name: "Regular · 15 keys", value: "regular" },
			{ name: "XL · 32 keys", value: "xl" }
		],
		model,
		(value) => {
			model = value
			show()
		}
	)
	element.querySelector("[data-deck-model]")!.append(select.host)
	element.querySelectorAll<HTMLAnchorElement>("[data-screen]").forEach((link) =>
		link.addEventListener(EVENT_CLICK, (event) => {
			event.preventDefault()
			screen = link.dataset.screen!
			show()
		})
	)
	show()
	return element
}