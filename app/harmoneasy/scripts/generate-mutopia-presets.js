import { mkdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const cataloguePath = new URL("../public/midi/mutopia-catalogue.json", import.meta.url)
const outputDir = resolve(import.meta.dirname, "../presets/mutopia")
const RAW_BASE = "https://raw.githubusercontent.com/MutopiaProject/MutopiaProject/master/ftp/"

/** Curated public-domain Mutopia Project IDs spanning Baroque, Classical, Romantic, Modern, Jazz, Renaissance and Hymn. */
const FEATURED_IDS = [
	5, // J. S. Bach — WTC I, Prelude 1 (BWV 846)
	40, // J. S. Bach — Invention 1
	980, // J. S. Bach — Goldberg Variations - 1
	1430, // J. S. Bach — 14 Canons - 1
	1185, // J. S. Bach — Ach bleib bei uns, Herr Jesu Christ
	718, // J. S. Bach — Christ lag in Todesbanden
	931, // L. V. Beethoven — Für Elise
	299, // L. V. Beethoven — Sonata No. 8 "Pathétique" (1st mvt)
	2074, // F. Tarrega — Claro de Luna (Beethoven's Moonlight Sonata)
	613, // W. A. Mozart — Sonate KV 331 - Menuetto
	998, // W. A. Mozart — Sonata Facile K 545 - First movement
	1590, // F. F. Chopin — Nocturne Op. 9 No. 2
	1682, // F. F. Chopin — Mazurka Op. 33 No. 1
	2171, // F. F. Chopin — Prélude Op. 28 No. 10
	37, // E. Satie — Gymnopédie No. 1
	2035, // E. Satie — Gnossienne No. 1
	1994, // C. Debussy — Deuxième Arabesque
	263, // S. Joplin — The Entertainer
	23, // S. Joplin — Maple Leaf Rag
	481, // J. Brahms — Lullaby (Cancion de Cuna)
	1580, // F. Schubert — An den Mond
	2194, // E. Grieg — Albumblatt in E minor
	1999, // N. Paganini — Caprice 23
	2088, // D. Scarlatti — Keyboard Sonata in D Major K.491
	933, // A. Vivaldi — Del destin non vi lagnate
	1306, // G. F. Handel — Agitato da fiere tempeste
	1755, // E. Gigout — Toccata
	452, // F. Sor — Divertissements pour la guitare, n°2 Waltz
	1730, // Anonymous — Greensleeves to a Ground with Division
	1928, // P. de Monte — Renaissance madrigal
	1832, // Traditional — Amazing Grace
	81 // F. X. Gruber — Stille Nacht
]

const clampBlurb = (text) => (text.length <= 80 ? text : `${text.slice(0, 77).trimEnd()}…`)

const catalogue = JSON.parse(await readFile(cataloguePath, "utf8"))
const byId = new Map(catalogue.pieces.map((piece) => [piece.id, piece]))

await mkdir(outputDir, { recursive: true })

let written = 0
for (let index = 0; index < FEATURED_IDS.length; index++) {
	const id = FEATURED_IDS[index]
	const piece = byId.get(id)
	if (!piece || !/\.i?ly$/i.test(piece.lyFile)) {
		throw new Error(`Missing or non-LilyPond Mutopia piece ID ${id}`)
	}
	const displayName = `${piece.title} — ${piece.composer}`
	const lyUrl = `${RAW_BASE}${piece.path}/${piece.lyFile}`
	const sourceUrl = `https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=${piece.id}`
	const chainId = `mutopia-${piece.id}`
	const meta = [piece.opus, piece.style, piece.instrument, piece.lyFile]
		.filter(Boolean)
		.join(" · ")
	const blurb = clampBlurb(`Play ${piece.title} (${piece.composer}) one key at a time.`)

	const preset = {
		format: "harmoneasy-preset",
		version: 1,
		name: displayName,
		description: `Public-domain Mutopia Project score (${meta}). Press any playing key to advance one melody note, or switch to Whole file playback. Source: ${sourceUrl}`,
		source: {
			url: sourceUrl,
			trackIndex: -1
		},
		clock: {
			bpm: 120,
			swing: 0,
			divisions: 24,
			bars: 4
		},
		midiControls: {
			enabled: true,
			bindings: []
		},
		workspace: {
			version: 2,
			activeChainId: chainId,
			devices: [
				{
					id: "playing-keys",
					direction: "input",
					definition: {
						factory: "input",
						type: "keyboard"
					}
				},
				{
					id: "piano-keys",
					direction: "input",
					definition: {
						factory: "input",
						type: "onscreen-keyboard"
					}
				},
				{
					id: "melody-synth",
					direction: "output",
					definition: {
						factory: "output",
						type: "piano"
					}
				}
			],
			chains: [
				{
					id: chainId,
					options: {
						name: displayName,
						active: true,
						graphLayout: "horizontal"
					},
					transformers: JSON.stringify([
						JSON.stringify({
							type: "MIDI-File-Player",
							midiControlId: chainId,
							enabled: true,
							playbackMode: "step",
							trackIndex: -1,
							loop: true,
							midiFileUrl: lyUrl,
							midiFileName: displayName,
							alignToIncoming: true,
							timeOffset: 0
						})
					]),
					inputs: ["playing-keys", "piano-keys"],
					outputs: ["melody-synth"],
					disabledInputs: [],
					disabledOutputs: []
				}
			]
		},
		catalogue: {
			audience: {
				requires: [],
				worksWith: ["computer-keyboard"],
				players: {
					min: 1,
					max: 2
				},
				access: ["one-switch", "limited-reach"],
				difficulty: 1,
				blurb
			},
			id: `mutopia:${piece.slug}`,
			category: "Mutopia",
			useCase: `Play ${displayName} (${piece.lyFile}) at your own pace from the Mutopia Project.`,
			order: 400 + index,
			kind: "workspace",
			stepSummaries: ["Advance one melody note per key press and loop indefinitely."]
		}
	}

	await writeFile(resolve(outputDir, `${piece.slug}.json`), JSON.stringify(preset, null, "\t"))
	written++
}

console.log(`Generated ${written} Mutopia presets in ${outputDir}`)