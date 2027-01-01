import AudioCommand from "audiobus/commands/audio-command"
import {
	normalizeSong,
	songFromCommands,
	type SongSource,
	type SongTrack
} from "audiobus/formats/song-source"
import { configurationData, deviceDefinition, deviceId } from "audiobus/io/device-definition"
import { createInputById } from "audiobus/io/input-factory"
import { createOutputById } from "audiobus/io/output-factory"
import { inspectMediaFiles } from "audiobus/importers/dropped-media"
import {
	detectImportFile,
	importFormatByName,
	importMusicalFile,
	playsAudioFiles,
	type ImportFormatId
} from "audiobus/importers/file-import"
import type OutputLoopPlayer from "audiobus/io/outputs/output-loop-player"
import type OutputTimeline from "audiobus/io/outputs/output-timeline"
import { MAX_AUDIO_LOOP_BYTES } from "audiobus/io/media/audio-limits"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import type IOChain from "audiobus/io/IO-chain"
import type { ArchivedPlugin } from "audiobus/importers/dropped-media"
import type { HarmonicState } from "audiobus/io/harmony"
import { parseProgression } from "audiobus/io/music-tools"
import { storeWamArchive } from "./wam-archive"
import { loadSoundFont } from "./soundfont-drop"
import { analyseImportedLoop, type ChordControl, type TempoControl } from "./audio-analysis-apply"
import { EVENT_CLICK } from "audiobus/events/event-constants"
import { gadgetSelect } from "audiobus/io/device-controls"
import {
	closeDialog,
	createDialogGadget,
	dialogCloser,
	onDialogClose,
	openDialog
} from "control-surface/dialog"

async function choosePlugin(plugins: ArchivedPlugin[]): Promise<ArchivedPlugin | undefined> {
	if (plugins.length === 1) {
		return plugins[0]
	}
	const {
		host: dialog,
		content,
		addActions
	} = createDialogGadget({
		title: "Choose a WAM2 instrument",
		closeOnOutsidePress: false
	})
	let chosen = "0"
	const select = gadgetSelect(
		"Instrument in bundle",
		plugins.map((plugin, index) => ({ name: plugin.name, value: String(index) })),
		chosen,
		(value) => {
			chosen = value
		}
	)
	const load = document.createElement("button")
	load.type = "button"
	load.textContent = "Load instrument"
	let confirmed = false
	load.addEventListener(EVENT_CLICK, () => {
		confirmed = true
		closeDialog(dialog)
	})
	content.append(select.host)
	addActions(dialogCloser("Cancel"), load)
	document.body.append(dialog)
	return new Promise((resolve) => {
		onDialogClose(
			dialog,
			() => {
				dialog.remove()
				resolve(confirmed ? plugins[Number(chosen)] : undefined)
			},
			{ once: true }
		)
		openDialog(dialog)
	})
}

export interface MediaImport {
	media: File | string
	/** Audio the media plays, rather than media to load by itself */
	audio?: File[]
}
/** Files that arrived together: a project takes the audio chosen with it, instead of each becoming a loop */
export function groupMedia(received: readonly (File | string)[]): MediaImport[] {
	const kind = (media: File | string) =>
		typeof media === "string" ? undefined : importFormatByName(media.name)?.kind
	const project = (media: File | string) =>
		typeof media !== "string" && playsAudioFiles(media.name)
	if (!received.some(project)) {
		return received.map((media) => ({ media }))
	}
	const audio = received.filter((media) => kind(media) === "audio") as File[]
	return received
		.filter((media) => kind(media) !== "audio")
		.map((media) => (project(media) ? { media, audio } : { media }))
}

export function createMediaImporter(
	manager: IOChainManager,
	importScore?: (file: File) => Promise<void>,
	tempo?: TempoControl,
	progress: (message: string) => void = () => {}
) {
	const target = () => manager.activeChain ?? manager.getChain(manager.createEmptyChain())!
	const loadNotes = async (file: File, chain: IOChain, format: ImportFormatId = "midi") => {
		const { commands, noteCount, song } = await importMusicalFile(file, format)
		if (!noteCount) {
			throw new Error("The music file contains no notes")
		}
		const input = await createInputById("midi-file", {
			...manager.deviceOptions,
			fileName: file.name,
			commands: configurationData(commands.map((command) => ({ ...command }))),
			song: configurationData(packSong(song))
		})
		manager.addDevice(chain, input, "input")
	}
	const loadAudio = async (file: File, chain: IOChain) => {
		if (file.size > MAX_AUDIO_LOOP_BYTES) {
			throw new Error("Audio loops must be at most 64 MB")
		}
		const output = (await createOutputById(
			"loop-player",
			manager.deviceOptions
		)) as OutputLoopPlayer
		try {
			progress(`Reading ${file.name}…`)
			const bytes = await file.arrayBuffer()
			progress(`Decoding ${file.name}…`)
			await output.loadSample(bytes, file.name)
			progress(`Adding ${file.name} to the chain…`)
			await manager.audioContext?.resume()
			manager.addDevice(chain, output, "output")
		} catch (error) {
			await output.destroy?.()
			throw error
		}
		// Detect tempo, key and chords beside the import: it is slow and optional, so it never fails the load.
		const harmony = {
			get: () => manager.harmony,
			external: () => manager.externallyControlledHarmony,
			sections: () => {
				const { playSections } = manager.musicTools
				return playSections
			},
			set: (state: HarmonicState) => manager.setHarmony(state)
		}
		const chords: ChordControl = {
			addInput: async (options) => {
				const input = await createInputById("song-chords", {
					...manager.deviceOptions,
					...options
				})
				manager.addDevice(chain, input, "input")
			},
			setProgression: (steps) =>
				manager.setMusicTools({
					...manager.musicTools,
					progression: parseProgression(steps),
					playSections: true
				})
		}
		void analyseImportedLoop({ output, chain, tempo, harmony, chords }).catch((error) =>
			console.warn("Audio analysis unavailable", error)
		)
	}

	const loadArrangement = async (file: File, audio: File[], chain: IOChain) => {
		const output = (await createOutputById(
			"timeline",
			manager.deviceOptions
		)) as unknown as OutputTimeline
		try {
			await output.open([file, ...audio])
			await manager.audioContext?.resume()
			// Opening a project brings its tempo, so it sounds as it was made
			if (output.follow && tempo?.canSet()) {
				tempo.set(output.timeline.project!.bpm)
			}
			manager.addDevice(chain, output, "output")
		} catch (error) {
			await output.destroy()
			throw error
		}
	}

	/** A REAPER project's MIDI items play beside the timeline of its audio */
	const loadReaperNotes = async (file: File, chain: IOChain) => {
		const { inspectReaperFile } = await import("audiobus/importers/import-reaper-arrangement")
		if (!(await inspectReaperFile(file)).midi) {
			return
		}
		try {
			await loadNotes(file, chain, "reaper")
		} catch (error) {
			throw new Error(
				`The audio in ${file.name} is loaded, but its MIDI is not: ${error instanceof Error ? error.message : error}`
			)
		}
	}

	const loadPlugin = async (value: string, chain: IOChain) => {
		let url = new URL(value)
		const legacy = ["legacy:yoshimi", "legacy:dx7"].includes(url.href)
		if (!legacy) {
			if (!["https:", "http:"].includes(url.protocol)) {
				throw new Error("Use an HTTP or HTTPS WAM2 plugin URL")
			}
			if (url.pathname.endsWith("/descriptor.json")) {
				url = new URL("index.js", url)
			} else if (url.pathname.endsWith("/")) {
				url = new URL("index.js", url)
			}
			if (!/\.(m?js)$/i.test(url.pathname)) {
				throw new Error(
					"Drop the plugin index.js URL or its directory URL, rather than a documentation or gallery page"
				)
			}
		}
		const output = await createOutputById(legacy ? "wam" : "wam2", {
			...manager.deviceOptions,
			pluginUrl: url.href
		})
		try {
			await manager.audioContext?.resume()
			await output.connect?.()
			manager.addDevice(chain, output, "output")
		} catch (error) {
			await (output as any).destroy?.()
			throw error
		}
	}

	return async (media: File | string, audio: File[] = []): Promise<void> => {
		// Capture the intended chain before asynchronous parsing, fetching or a picker.
		const chain = target()
		if (typeof media === "string") {
			await loadPlugin(media, chain)
			return
		}
		const detected = await detectImportFile(media)
		if (detected.format.kind !== "arrangement") {
			// It turned out not to play the audio that came with it
			for (const file of audio) {
				await loadAudio(file, chain)
			}
		}
		if (detected.format.kind === "notes") {
			if (importScore && detected.format.id !== "midi") {
				await importScore(media)
			} else {
				await loadNotes(media, chain, detected.format.id)
			}
			return
		}
		if (detected.format.kind === "audio") {
			await loadAudio(media, chain)
			return
		}
		if (detected.format.kind === "arrangement") {
			await loadArrangement(media, audio, chain)
			if (detected.format.id === "reaper-audio") {
				await loadReaperNotes(media, chain)
			}
			return
		}
		if (detected.format.kind === "soundfont") {
			await loadSoundFont(manager, media, chain)
			return
		}
		if (detected.archive) {
			const archive = inspectMediaFiles(detected.archive)
			if (archive.plugins.length) {
				const plugin = await choosePlugin(archive.plugins)
				if (!plugin) {
					return
				}
				const stored = await storeWamArchive(archive.files, plugin.path)
				try {
					await loadPlugin(stored.url, chain)
				} catch (error) {
					await stored.rollback()
					throw error
				}
			} else {
				for (const path of archive.midi) {
					await loadNotes(
						new File([new Uint8Array(archive.files[path])], path.split("/").pop()!, {
							type: "audio/midi"
						}),
						chain
					)
				}
			}
			return
		}
		throw new Error("Expected a ZIP bundle containing MIDI or a complete WAM2 instrument")
	}
}
/** Saved with the input: tuples keep the song compact, and the track supplies channel and program. */
interface PackedSong extends Omit<SongSource, "tracks"> {
	tracks: (Omit<SongTrack, "notes" | "controllers" | "pitchBends"> & {
		notes: [number: number, start: number, duration: number, velocity: number][]
		controllers?: [time: number, controller: number, value: number][]
		pitchBends?: [time: number, value: number][]
	})[]
}
const packSong = (song: SongSource): PackedSong => ({
	...song,
	tracks: song.tracks.map(({ notes, controllers, pitchBends, ...track }) => ({
		...track,
		notes: notes.map((note) => [note.number, note.start, note.duration, note.velocity]),
		controllers: controllers?.map((event) => [event.time, event.controller, event.value]),
		pitchBends: pitchBends?.map((event) => [event.time, event.value])
	}))
})
const unpackSong = (song: PackedSong, chainId: string): SongSource =>
	normalizeSong({
		...song,
		tracks: song.tracks.map(({ notes, controllers, pitchBends, ...track }) => ({
			...track,
			chainId,
			notes: notes.map(([number, start, duration, velocity]) => ({
				number,
				start,
				duration,
				velocity,
				channel: track.channel,
				patch: track.patch
			})),
			controllers: controllers?.map(([time, controller, value]) => ({
				time,
				controller,
				value
			})),
			pitchBends: pitchBends?.map(([time, value]) => ({ time, value }))
		}))
	})

export interface LoadedSong {
	id: string
	name: string
	/** Name of the chain that plays the song */
	chain: string
	chainId: string
	song: SongSource
}
/** Songs loaded into MIDI file inputs, including restored ones. A shared input appears on each chain,
 * and its notes take that chain's timbre.
 */
export function loadedSongs(manager: Pick<IOChainManager, "entries">): LoadedSong[] {
	return manager.entries.flatMap(([chainId, chain]) =>
		chain.inputs.flatMap((input) => {
			try {
				const definition = deviceDefinition(input)
				if (definition.type !== "midi-file") {
					return []
				}
				const options = definition.options ?? {}
				const song = options.song
					? unpackSong(options.song, chainId)
					: songFromCommands(
							(options.commands ?? []).map((command: object) =>
								Object.assign(new AudioCommand(), command, { chainId })
							),
							options.fileName ?? input.name
						)
				return [
					{
						id: `${chainId}:${deviceId(input)}`,
						name: song.name,
						chain: chain.options.name ?? chainId,
						chainId,
						song
					}
				]
			} catch (error) {
				// An unreadable saved song must not hide the others from the export menu.
				console.warn("Loaded song is unavailable for export", error)
				return []
			}
		})
	)
}