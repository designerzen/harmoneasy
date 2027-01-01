import type { PresetSetup } from "audiobus/io/preset-library"
import {
	loadMutopiaCatalogue,
	mutopiaDisplayName,
	mutopiaLilyPondUrl,
	mutopiaPieceUrl,
	mutopiaPlayableUrl,
	type MutopiaPiece
} from "audiobus/io/mutopia"
import type { DiscoveryPreset } from "./preset-discovery"

export const MUTOPIA_PRESET_PREFIX = "mutopia:"

export type MutopiaDiscoveryPreset = DiscoveryPreset & {
	mutopia: MutopiaPiece
	/** Precomputed lowercase search string including filename, opus, composer, style, instrument, slug and ID. */
	searchKey: string
}

const pieceById = new Map<string, MutopiaPiece>()
let cachedPresets: MutopiaDiscoveryPreset[] | null = null
let pendingLoad: Promise<MutopiaDiscoveryPreset[]> | null = null

const clampBlurb = (text: string) => (text.length <= 80 ? text : `${text.slice(0, 77).trimEnd()}…`)

/** Convert a Mutopia catalogue piece into a DiscoveryPreset with rich file-search metadata. */
export function mutopiaPieceToPreset(piece: MutopiaPiece): MutopiaDiscoveryPreset {
	const id = `${MUTOPIA_PRESET_PREFIX}${piece.slug}`
	pieceById.set(id, piece)
	const displayName = mutopiaDisplayName(piece)
	const fileName = piece.lyFile || piece.midFile
	const meta = [piece.opus, piece.style, piece.instrument, fileName].filter(Boolean).join(" · ")
	const url = mutopiaPlayableUrl(piece)
	return {
		id,
		name: displayName,
		category: piece.style ? `Mutopia · ${piece.style}` : "Mutopia",
		description: `Public-domain Mutopia Project score (${meta}). Source: ${mutopiaPieceUrl(piece.id)}`,
		useCase: `Play ${displayName} (${fileName}) one key at a time or as a whole file.`,
		steps: [
			{
				type: "MIDI-File-Player",
				config: {
					midiControlId: `mutopia-${piece.id}`,
					enabled: true,
					playbackMode: "step",
					trackIndex: -1,
					loop: true,
					midiFileUrl: url,
					midiFileName: displayName,
					alignToIncoming: true,
					timeOffset: 0
				},
				summary: `Play ${fileName} (${piece.style || "Classical"})`
			}
		],
		audience: {
			requires: [],
			worksWith: ["computer-keyboard"],
			players: { min: 1, max: 2 },
			access: ["one-switch", "limited-reach"],
			difficulty: 1,
			blurb: clampBlurb(`${meta}`)
		},
		mutopia: piece,
		searchKey: [
			piece.title,
			piece.composer,
			piece.opus,
			piece.style,
			piece.instrument,
			piece.lyFile,
			piece.midFile,
			piece.path,
			piece.slug,
			String(piece.id),
			"mutopia"
		]
			.filter(Boolean)
			.join(" ")
			.toLowerCase()
	}
}

/** Build a complete playable workspace setup for any Mutopia catalogue preset. */
export function mutopiaPresetSetup(id: string): PresetSetup | undefined {
	const piece = pieceById.get(id)
	if (!piece) {
		return undefined
	}
	const preset = mutopiaPieceToPreset(piece)
	const chainId = `mutopia-${piece.id}`
	return {
		id,
		name: preset.name,
		description: preset.description,
		activeChainId: chainId,
		devices: [
			{
				id: "playing-keys",
				direction: "input",
				definition: { factory: "input", type: "keyboard" }
			},
			{
				id: "piano-keys",
				direction: "input",
				definition: { factory: "input", type: "onscreen-keyboard" }
			},
			{
				id: "melody-synth",
				direction: "output",
				definition: { factory: "output", type: "piano" }
			}
		],
		chains: [
			{
				id: chainId,
				options: {
					name: preset.name,
					active: true,
					graphLayout: "horizontal"
				},
				inputs: ["playing-keys", "piano-keys"],
				outputs: ["melody-synth"],
				steps: preset.steps
			}
		]
	}
}

/** True when an ID belongs to a dynamically loaded Mutopia catalogue preset. */
export const isMutopiaPresetId = (id: string): boolean =>
	id.startsWith(MUTOPIA_PRESET_PREFIX) && pieceById.has(id)

/**
 * Lazy-load the Mutopia Project scores from the bundled catalogue JSON. Scores kept only as a zip
 * have nothing the app can open (their MIDI files refuse other sites), so they are left out.
 */
export function loadMutopiaPresets(fetcher?: typeof fetch): Promise<MutopiaDiscoveryPreset[]> {
	if (cachedPresets && !fetcher) {
		return Promise.resolve(cachedPresets)
	}
	if (pendingLoad && !fetcher) {
		return pendingLoad
	}
	const run = loadMutopiaCatalogue(undefined, fetcher).then((catalogue) => {
		const presets = catalogue.pieces
			.filter((piece) => mutopiaLilyPondUrl(piece))
			.map(mutopiaPieceToPreset)
		if (!fetcher) {
			cachedPresets = presets
		}
		return presets
	})
	if (!fetcher) {
		pendingLoad = run.catch((error) => {
			pendingLoad = null
			throw error
		})
		return pendingLoad
	}
	return run
}

/** Reset cached Mutopia presets (for tests). */
export function resetMutopiaPresetCache(): void {
	cachedPresets = null
	pendingLoad = null
	pieceById.clear()
}

/** Filter and sort Mutopia presets by query (matching title, composer, opus, style, instrument, or filename). */
export function filterMutopiaPresets(
	presets: readonly MutopiaDiscoveryPreset[],
	options: {
		query?: string
		style?: string
		composer?: string
		instrument?: string
		sort?: "title" | "composer" | "file"
	} = {}
): MutopiaDiscoveryPreset[] {
	const words = (options.query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean)
	const style = (options.style ?? "").trim()
	const composer = (options.composer ?? "").trim()
	const instrument = (options.instrument ?? "").trim().toLowerCase()

	const filtered = presets.filter((item) => {
		if (style && item.mutopia.style !== style) {
			return false
		}
		if (composer && item.mutopia.composer !== composer) {
			return false
		}
		if (instrument && !item.mutopia.instrument.toLowerCase().includes(instrument)) {
			return false
		}
		return words.every((word) => item.searchKey.includes(word))
	})

	const sort = options.sort ?? "title"
	return [...filtered].sort((a, b) => {
		if (sort === "composer") {
			return (
				a.mutopia.composer.localeCompare(b.mutopia.composer) ||
				a.mutopia.title.localeCompare(b.mutopia.title)
			)
		}
		if (sort === "file") {
			return (a.mutopia.lyFile || a.mutopia.midFile).localeCompare(
				b.mutopia.lyFile || b.mutopia.midFile
			)
		}
		return a.mutopia.title.localeCompare(b.mutopia.title)
	})
}