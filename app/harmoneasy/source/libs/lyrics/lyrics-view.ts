import { EMOTIONS } from "audiobus-input-composer"
import type { LyricSyllable } from "lyrics-generator/src/index.ts"
import type { LyricState, SungLine } from "./lyric-follower"

export type SubtitlePosition = "bottom" | "top"
export type SubtitleSize = "small" | "medium" | "large"

export interface KaraokeOptions {
	/** Show backing vocals after the line. */
	echoes: boolean
	/** Beats per minute, to wipe each syllable over its sung length. */
	tempo: number
}

const ROLE_LABEL: Record<string, string> = {
	intro: "Intro",
	verse: "Verse",
	prechorus: "Pre-chorus",
	chorus: "Chorus",
	bridge: "Bridge",
	outro: "Outro"
}
/** How long a syllable takes to light when only notes, not their lengths, are known. */
const NOTE_WIPE_SECONDS = 0.16
const MAX_WIPE_SECONDS = 2.5

const el = <K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string
): HTMLElementTagNameMap[K] => {
	const node = document.createElement(tag)
	if (className) {
		node.className = className
	}
	if (text !== undefined) {
		node.textContent = text
	}
	return node
}

export const sectionLabel = (line: SungLine): string => {
	const { section } = line
	// a song's own words: its title, and which verse
	if (line.song) {
		return section.label ? `${section.name} · ${section.label}` : section.name
	}
	const role = ROLE_LABEL[section.role]
	const name =
		role && !section.name.toLowerCase().includes(role.toLowerCase())
			? `${section.name} · ${role}`
			: section.name
	return section.dyad
		? `${name} · ${section.label} + ${section.dyad}`
		: `${name} · ${section.label}`
}

/** Spans for each syllable of a line, grouped by word, keeping the line's punctuation. */
function syllableSpans(
	text: string,
	syllables: readonly LyricSyllable[],
	into: HTMLElement
): HTMLElement[] {
	const spans: HTMLElement[] = []
	let s = 0
	for (const token of text.split(/(\s+)/)) {
		if (!token) {
			continue
		}
		if (/^\s+$/.test(token)) {
			into.append(" ")
			continue
		}
		// any script's letters are sung: "café", "Frère", "夜"
		const [, lead, core, trail] = /^([^\p{L}\p{N}']*)(.*?)([^\p{L}\p{N}']*)$/u.exec(token)!
		if (lead) {
			into.append(lead)
		}
		if (core && s < syllables.length) {
			const word = el("span", "lyrics-word")
			do {
				const span = el("span", "lyrics-syl")
				span.textContent = span.dataset.text = syllables[s].text
				word.append(span)
				spans.push(span)
				s++
			} while (s < syllables.length && !syllables[s - 1].wordEnd)
			into.append(word)
		} else if (core) {
			into.append(core)
		}
		if (trail) {
			into.append(trail)
		}
	}
	return spans
}

interface RenderedLine {
	line: SungLine
	element: HTMLElement
	lead: HTMLElement[]
	echo: HTMLElement[]
	echoElement?: HTMLElement
}

function renderLine(line: SungLine, className: string): RenderedLine {
	const element = el("span", className)
	element.dataset.lineId = line.id
	if (line.line.spoken) {
		element.dataset.spoken = ""
	}
	const body = el("span", "lyrics-line-text")
	const lead = syllableSpans(line.line.text, line.line.syllables, body)
	element.append(body)
	let echo: HTMLElement[] = []
	let echoElement: HTMLElement | undefined
	if (line.line.echo) {
		echoElement = el("span", "lyrics-echo")
		echoElement.append("(")
		echo = syllableSpans(line.line.echo.text, line.line.echo.syllables, echoElement)
		echoElement.append(")")
		element.append(" ", echoElement)
	}
	return { line, element, lead, echo, echoElement }
}

/** Mark each syllable sung, sounding or still to come, wiping the sounding one over its length. */
function paint(rendered: RenderedLine, state: LyricState, options: KaraokeOptions): void {
	const cursor = state.current
	const order = state.lines.indexOf(rendered.line)
	const currentOrder = cursor ? state.lines.indexOf(cursor.line) : -1
	const isCurrent = cursor?.line.id === rendered.line.id
	const done = !isCurrent && currentOrder >= 0 && order >= 0 && order < currentOrder
	// a song's own words are timed in seconds, a composer's in beats
	const seconds = (syllable: LyricSyllable | undefined) =>
		!syllable
			? NOTE_WIPE_SECONDS
			: rendered.line.song
				? Math.min(MAX_WIPE_SECONDS, Math.max(NOTE_WIPE_SECONDS, syllable.duration))
				: state.mode === "composer"
					? Math.min(
							MAX_WIPE_SECONDS,
							(syllable.duration * 60) / Math.max(1, options.tempo)
						)
					: NOTE_WIPE_SECONDS
	const mark = (spans: HTMLElement[], at: number, syllables: readonly LyricSyllable[]) =>
		spans.forEach((span, index) => {
			const state =
				done || (isCurrent && index < at) ? "sung" : isCurrent && index === at ? "now" : ""
			if (span.dataset.state === "now" && state === "now") {
				return
			}
			if (state === "now") {
				span.style.setProperty("--lyrics-wipe", `${seconds(syllables[index])}s`)
			}
			if (state) {
				span.dataset.state = state
			} else {
				delete span.dataset.state
			}
		})
	mark(rendered.lead, isCurrent ? cursor!.syllable : -1, rendered.line.line.syllables)
	mark(rendered.echo, isCurrent ? cursor!.echo : -1, rendered.line.line.echo?.syllables ?? [])
	if (rendered.echoElement) {
		rendered.echoElement.hidden = !options.echoes
	}
	rendered.element.dataset.state = isCurrent ? "current" : done ? "done" : "next"
}

/**
 * Two-row karaoke: the line being sung and the one after it. A line keeps its row from when it
 * is first shown until it has been sung, so the eye never has to chase moving text; the row the
 * last line held takes the line after the new one.
 */
export class KaraokeView {
	readonly element: HTMLElement
	#label: HTMLElement
	#labelText: HTMLElement
	#rows: [HTMLElement, HTMLElement]
	#countIn: HTMLElement
	#announcer: HTMLElement
	#shown: [RenderedLine | undefined, RenderedLine | undefined] = [undefined, undefined]
	#lastRow = 1
	#announced?: string

	constructor(className: string, announce: boolean) {
		this.element = el("div", `lyrics-karaoke ${className}`)
		this.#label = el("p", "lyrics-karaoke-label")
		this.#label.append(el("span", "lyrics-emotion-dot"))
		this.#labelText = el("span")
		this.#label.append(this.#labelText)
		const rows = el("p", "lyrics-karaoke-rows")
		// the rows are read out line by line by the announcer instead of syllable by syllable
		rows.setAttribute("aria-hidden", "true")
		this.#rows = [el("span", "lyrics-row"), el("span", "lyrics-row")]
		rows.append(...this.#rows)
		this.#countIn = el("p", "lyrics-count-in")
		this.#countIn.setAttribute("aria-hidden", "true")
		this.#announcer = el("p", "sr-only")
		if (announce) {
			this.#announcer.setAttribute("aria-live", "polite")
		}
		this.element.append(this.#label, rows, this.#countIn, this.#announcer)
	}

	#place(row: number, line: SungLine | undefined): void {
		const shown = this.#shown[row]
		if (shown?.line.id === line?.id) {
			if (shown && line && shown.line !== line) {
				// rewritten in place (a revised phrase): same words, new timing
				this.#shown[row] = renderLine(line, "lyrics-line")
				shown.element.replaceWith(this.#shown[row]!.element)
			}
			return
		}
		const rendered = line ? renderLine(line, "lyrics-line") : undefined
		this.#shown[row] = rendered
		this.#rows[row].replaceChildren(...(rendered ? [rendered.element] : []))
	}

	render(state: LyricState, options: KaraokeOptions): void {
		const current = state.current?.line
		const next = state.next
		const rowOf = (line: SungLine | undefined) =>
			line ? this.#shown.findIndex((shown) => shown?.line.id === line.id) : -1
		if (current) {
			let row = rowOf(current)
			if (row < 0) {
				row = 1 - this.#lastRow
				this.#place(row, current)
			} else {
				this.#place(row, current)
			}
			this.#lastRow = row
			const other = 1 - row
			if (next && rowOf(next) !== other) {
				this.#place(other, next)
			} else if (!next && this.#shown[other] && rowOf(current) !== other) {
				const otherLine = this.#shown[other]!.line
				if (state.lines.indexOf(otherLine) < state.lines.indexOf(current)) {
					this.#place(other, undefined)
				}
			}
		} else if (next) {
			if (rowOf(next) < 0) {
				const row = 1 - this.#lastRow
				this.#place(row, next)
				this.#place(1 - row, undefined)
			}
		} else {
			this.#place(0, undefined)
			this.#place(1, undefined)
		}
		for (const shown of this.#shown) {
			if (shown) {
				paint(shown, state, options)
			}
		}
		const labelled = current ?? next
		this.#label.hidden = !labelled
		if (labelled) {
			this.#labelText.textContent = sectionLabel(labelled)
			this.element.style.setProperty(
				"--lyrics-emotion",
				EMOTIONS[labelled.section.emotion]?.colour ?? "currentColor"
			)
		}
		const count = state.countIn ?? 0
		this.#countIn.hidden = count <= 0
		this.#countIn.textContent = count > 0 ? Array(count).fill("●").join(" ") : ""
		if (current && current.id !== this.#announced) {
			this.#announced = current.id
			this.#announcer.textContent = current.line.text
		}
		this.element.dataset.mode = state.mode
		this.element.toggleAttribute("data-empty", !current && !next)
	}

	clear(): void {
		this.#place(0, undefined)
		this.#place(1, undefined)
		this.#announced = undefined
		this.#announcer.textContent = ""
	}
}

/** The written song, section by section, with the line being sung marked. */
export class LyricSheet {
	readonly element: HTMLElement
	#lines?: readonly SungLine[]
	#byId = new Map<string, HTMLElement>()
	#current?: HTMLElement

	constructor() {
		this.element = el("div", "lyrics-sheet")
		this.element.tabIndex = 0
		this.element.setAttribute("role", "region")
		this.element.setAttribute("aria-label", "Lyric sheet")
	}

	render(state: LyricState, options: KaraokeOptions): void {
		if (state.lines !== this.#lines) {
			this.#lines = state.lines
			this.#byId.clear()
			this.#current = undefined
			const nodes: HTMLElement[] = []
			let section: SungLine["section"] | undefined
			for (const line of state.lines) {
				if (line.section !== section) {
					section = line.section
					const heading = el("h4", "lyrics-sheet-section", sectionLabel(line))
					heading.style.setProperty(
						"--lyrics-emotion",
						EMOTIONS[section.emotion]?.colour ?? "currentColor"
					)
					nodes.push(heading)
				}
				const row = el("p", "lyrics-sheet-line")
				row.append(line.line.text)
				if (line.line.echo && options.echoes) {
					row.append(" ", el("span", "lyrics-echo", `(${line.line.echo.text})`))
				}
				this.#byId.set(line.id, row)
				nodes.push(row)
			}
			if (!nodes.length) {
				nodes.push(
					el(
						"p",
						"lyrics-sheet-empty",
						"Start the transport with a composer or a song with lyrics in this chain, or play notes, and the words appear here."
					)
				)
			}
			this.element.replaceChildren(...nodes)
		}
		const current = state.current ? this.#byId.get(state.current.line.id) : undefined
		if (current !== this.#current) {
			this.#current?.removeAttribute("aria-current")
			current?.setAttribute("aria-current", "true")
			this.#current = current
			if (current) {
				// keep the line in view inside the sheet without scrolling the page or graph
				const top = current.offsetTop - this.element.offsetTop
				const target = top - this.element.clientHeight / 3
				this.element.scrollTo({
					top: Math.max(0, target),
					behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
						? "auto"
						: "smooth"
				})
			}
		}
	}
}

const OVERLAY_ID = "lyrics-subtitles"
let followFullscreen: (() => void) | undefined

/**
 * The on-screen subtitles: a layer over everything but dialogs, with a zone at the top and one
 * at the bottom where each lyrics output stacks its strip. The layer moves into whatever is
 * fullscreen so the words stay on screen there too. It never takes pointer input.
 */
function subtitleHost(): HTMLElement {
	let host = document.getElementById(OVERLAY_ID)
	if (host) {
		return host
	}
	host = el("section", "lyrics-subtitles")
	host.id = OVERLAY_ID
	host.setAttribute("aria-label", "Lyrics")
	host.append(el("div", "lyrics-subtitles-zone"), el("div", "lyrics-subtitles-zone"))
	host.children[0].setAttribute("data-zone", "top")
	host.children[1].setAttribute("data-zone", "bottom")
	const layer = host
	followFullscreen = () => {
		const into = document.fullscreenElement ?? document.body
		if (layer.parentElement !== into) {
			into.append(layer)
		}
	}
	document.addEventListener("fullscreenchange", followFullscreen)
	followFullscreen()
	return host
}

/** Show a strip in the subtitle layer, at the top or bottom of the screen. */
export function placeStrip(
	strip: HTMLElement,
	position: SubtitlePosition,
	size: SubtitleSize
): void {
	const zone = subtitleHost().querySelector<HTMLElement>(`[data-zone="${position}"]`)!
	strip.dataset.size = size
	if (strip.parentElement !== zone) {
		zone.append(strip)
	}
}

/** Take a strip off the screen, and the layer with it once it is empty. */
export function removeStrip(strip: HTMLElement): void {
	strip.remove()
	const host = document.getElementById(OVERLAY_ID)
	if (host && !host.querySelector(".lyrics-karaoke")) {
		host.remove()
		if (followFullscreen) {
			document.removeEventListener("fullscreenchange", followFullscreen)
			followFullscreen = undefined
		}
	}
}