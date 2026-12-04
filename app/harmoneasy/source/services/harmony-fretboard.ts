import type IOChainManager from "audiobus/io/IO-chain-manager"
import { NOTE_NAMES, STRING_TUNINGS, chordTab, fretboard } from "audiobus/io/harmony"
import { action, element, onChange, section } from "./music-tools-dom"
import { numberField, remember, selectField, type SettingStore } from "./gadget-fields"

export function mountHarmonyFretboard(
	host: HTMLElement,
	manager: IOChainManager,
	audition: (notes: number[]) => Promise<void>,
	status: HTMLElement,
	settings?: SettingStore
) {
	const tabHost = section(host, "Fretboards and chord tablature")
	;(tabHost.parentElement as HTMLDetailsElement).open = true
	const instrument = selectField(
		tabHost,
		"Instrument",
		Object.keys(STRING_TUNINGS).map((name) => ({ name, value: name }))
	)
	const tabFollow = selectField(tabHost, "Display", [
		{ name: "Scale", value: "scale" },
		{ name: "Chord", value: "chord" }
	])
	const position = numberField(tabHost, "Starting fret", 0, 0, 12)
	remember(instrument, "instrument", settings)
	remember(tabFollow, "display", settings)
	remember(position, "fret", settings)
	const tab = element("div")
	tab.className = "harmony-fretboard"
	tabHost.append(tab)
	function renderTab() {
		const tuning = STRING_TUNINGS[instrument.value as keyof typeof STRING_TUNINGS]
		const mask = manager.harmony[tabFollow.value as "scale" | "chord"]
		const grid = element("table")
		const caption = element(
			"caption",
			`${instrument.selectedOptions[0]?.textContent ?? instrument.value} fretboard (${tabFollow.value}, starting at fret ${position.value})`
		)
		grid.append(caption)
		const thead = element("thead")
		const header = element("tr")
		const stringHeader = element("th", "String")
		stringHeader.scope = "col"
		header.append(stringHeader)
		for (let f = Number(position.value); f <= Number(position.value) + 4; f++) {
			const fretHeader = element("th", `Fret ${f}`)
			fretHeader.scope = "col"
			header.append(fretHeader)
		}
		thead.append(header)
		grid.append(thead)
		const tbody = element("tbody")
		fretboard(tuning, mask, Number(position.value) + 4)
			.slice()
			.reverse()
			.forEach((string, i) => {
				const openName = NOTE_NAMES[tuning[tuning.length - 1 - i] % 12]
				const row = element("tr")
				const rowHead = element("th", openName)
				rowHead.scope = "row"
				row.append(rowHead)
				const startFret = Number(position.value)
				string.slice(startFret).forEach((fret, offset) => {
					const cell = element("td")
					if (fret.active) {
						const noteName = NOTE_NAMES[fret.note % 12]
						const btn = action(noteName, () => audition([fret.note]), status)
						btn.setAttribute(
							"aria-label",
							`Play ${noteName} on ${openName} string, fret ${startFret + offset}`
						)
						cell.append(btn)
					} else {
						cell.textContent = "·"
					}
					row.append(cell)
				})
				tbody.append(row)
			})
		grid.append(tbody)
		const shape = chordTab(tuning, manager.harmony.chord, Number(position.value))
		const text = element(
			"pre",
			tuning
				.map((open, i) => `${NOTE_NAMES[open % 12].padEnd(2)} |--${shape[i] ?? "x"}--|`)
				.reverse()
				.join("\n")
		)
		const covered = shape.reduce<number>(
			(m, fret, i) => (fret === null ? m : m | (1 << ((tuning[i] + fret) % 12))),
			0
		)
		tab.replaceChildren(grid, element("p", "Chord shape (x = muted string)"), text)
		if (manager.harmony.chord & ~covered) {
			tab.append(element("p", "This position omits chord tones. Try another starting fret."))
		}
	}
	for (const control of [instrument, tabFollow, position]) {
		onChange(control, renderTab)
	}
	renderTab()
	return { refresh: renderTab }
}