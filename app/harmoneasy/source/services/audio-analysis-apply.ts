import { analyseAudioBuffer, type TrackAnalysis } from "audiobus/analysis/essentia-client"
import { recogniseChords } from "audiobus/analysis/chord-client"
import {
	songChordName,
	songChords,
	songProgression,
	type SongChord
} from "audiobus/analysis/song-chords"
import { gadgetCheckbox } from "audiobus/io/device-controls"
import {
	EVENT_CHECKED_CHANGE,
	EVENT_CLICK,
	EVENT_CONFIGURATION_CHANGED
} from "audiobus/events/event-constants"
import type IOChain from "audiobus/io/IO-chain"
import { alignLoopToBeats } from "audiobus/io/outputs/loop-alignment"
import type OutputLoopPlayer from "audiobus/io/outputs/output-loop-player"
import { applyKeyToTransformers, countKeyTransformers } from "audiobus/io/transformers/apply-key"
import type { ChordStep } from "audiobus/io/music-tools"
import { sameHarmony, type HarmonicState } from "audiobus/io/harmony"
import { mapPitchSet } from "audiobus/tuning/pitch-class-set"
import { announceLive, openModalDialog } from "../libs/dialog-utils"
import { closeDialog, createDialogGadget, dialogCloser } from "control-surface/dialog"
import { formatTakeAnalysis } from "./recording-analysis"

/** Reads and sets the project tempo; setting is unavailable under an external clock. */
export interface TempoControl {
	get(): number
	canSet(): boolean
	set(bpm: number): void
}

/** The app-wide harmony that chord tracks, shared-source transformers and outputs follow. */
export interface HarmonyControl {
	get(): HarmonicState
	/** True while a remote or external source owns the harmony. */
	external(): boolean
	/** True while playing song sections, which set the harmony on every beat. */
	sections(): boolean
	set(harmony: HarmonicState): void
}

/** Where the chords found in a song can go. */
export interface ChordControl {
	addInput(options: { chords: SongChord[]; fileName?: string; loopBeats: number }): Promise<void>
	/** Replaces the session progression and lets it set the shared harmony. */
	setProgression(steps: ChordStep[]): void
}

export interface AnalysisChoices {
	tempo: boolean
	align: boolean
	key: boolean
	harmony: boolean
	chords?: boolean
	progression?: boolean
}

export interface AnalysisOption {
	label: string
	checked: boolean
	description: string
	/** Why the option cannot be chosen; its presence disables the checkbox */
	reason?: string
}

export interface AnalysisPlan {
	summary: string
	target: string
	/** Where the tempo and key came from, so nobody wonders why the app changed key. */
	source: string
	tempo: AnalysisOption
	align: AnalysisOption
	key: AnalysisOption
	harmony: AnalysisOption
	/** Only for imports that can place chords */
	chords?: AnalysisOption
	progression?: AnalysisOption
	/** Everything measured, for reading rather than applying */
	facts: { label: string; value: string }[]
}

/** RhythmExtractor2013 reads 1 and above as at least fair. */
export const MIN_TEMPO_CONFIDENCE = 1
/** Below this the key estimate is close to a guess, so it does not change transformers unasked. */
export const MIN_KEY_STRENGTH = 0.5
const ANALYSED_SECONDS = 180
/** Chords named in the dialog before the list is cut short. */
const NAMED_CHORDS = 16
const MIN_PROJECT_BPM = 10
const MAX_PROJECT_BPM = 303

// Pitch-class masks relative to C; HarmonicState masks are absolute, so they are rotated to the tonic
const SCALE_MASKS = { major: 2741, minor: 1453 }
const TRIAD_MASKS = { major: 145, minor: 137 }

/** The shared harmony for a detected key: its scale with the tonic triad as the current chord. */
export function harmonyForKey(analysis: Pick<TrackAnalysis, "key" | "scale">): HarmonicState {
	return {
		root: analysis.key,
		scale: mapPitchSet(SCALE_MASKS[analysis.scale], 1, analysis.key),
		chord: mapPitchSet(TRIAD_MASKS[analysis.scale], 1, analysis.key)
	}
}

const confidenceName = (confidence: number) =>
	confidence > 3.5 ? "excellent" : confidence >= 1.5 ? "good" : confidence >= 1 ? "fair" : "poor"
/** Whole and tenths only: a tempo estimate is not better than that, and it keeps labels readable. */
export const roundBpm = (bpm: number) => Math.round(bpm * 10) / 10

export function describeAnalysis(analysis: TrackAnalysis): string {
	return (
		`Detected ${roundBpm(analysis.bpm)} BPM (${confidenceName(analysis.bpmConfidence)} confidence)` +
		` · ${analysis.keyName} ${analysis.scale} (strength ${analysis.keyStrength.toFixed(2)})`
	)
}

const NO_CHORDS = "No chords were found in this audio."

/** The chart written out, such as "Am · F · C · G and 12 more changes". */
export function describeChords(chords: readonly SongChord[]): string {
	const names = chords.slice(0, NAMED_CHORDS).map(songChordName).join(" · ")
	const left = chords.length - NAMED_CHORDS
	return left > 0 ? `${names} and ${left} more change${left === 1 ? "" : "s"}` : names
}

const progressionFor = (
	chords: readonly SongChord[],
	analysis: TrackAnalysis,
	loopBeats?: number
) => {
	const { root, scale } = harmonyForKey(analysis)
	return songProgression(chords, { root, scale }, loopBeats)
}

/** What the dialog offers, and which choices start ticked. */
export function planAnalysis(
	analysis: TrackAnalysis,
	context: {
		tempo?: TempoControl
		harmony?: HarmonyControl
		duration: number
		keyTransformers: number
		fileName?: string
		sourceLabel?: string
		transformerNames?: string[]
		chainName?: string
		/** Chords found, or undefined where they cannot be used */
		chords?: readonly SongChord[]
	}
): AnalysisPlan {
	const bpm = roundBpm(analysis.bpm)
	const reliable = analysis.bpmConfidence >= MIN_TEMPO_CONFIDENCE
	const keyName = `${analysis.keyName} ${analysis.scale}`
	let tempoReason: string | undefined
	if (!context.tempo?.canSet()) {
		tempoReason = "The tempo follows an external clock, so it cannot be set here."
	} else if (!Number.isFinite(bpm) || bpm < MIN_PROJECT_BPM || bpm > MAX_PROJECT_BPM) {
		tempoReason = `The detected tempo is outside ${MIN_PROJECT_BPM}–${MAX_PROJECT_BPM} BPM.`
	} else if (Math.abs(context.tempo.get() - bpm) < 0.05) {
		tempoReason = `The project tempo is already ${bpm} BPM.`
	}
	const region = alignLoopToBeats(analysis, context.duration)
	const alignReason = region ? undefined : "The audio is too short to hold a beat."
	const keyReason = context.keyTransformers
		? undefined
		: "No transformer in this chain has a key setting."
	const file =
		context.sourceLabel ?? (context.fileName ? `“${context.fileName}”` : "the dropped audio")
	// analyseAudioBuffer measures at most its default 180 seconds
	const portion = context.duration > ANALYSED_SECONDS ? "the first 3 minutes of " : ""
	let harmonyReason: string | undefined
	if (!context.harmony) {
		harmonyReason = "The shared harmony is unavailable here."
	} else if (context.harmony.external()) {
		harmonyReason = "The shared harmony follows an external source, so it cannot be set here."
	} else if (context.harmony.sections()) {
		harmonyReason = "The session progression sets the shared harmony while it plays."
	} else if (sameHarmony(context.harmony.get(), harmonyForKey(analysis))) {
		harmonyReason = `The shared harmony is already ${keyName}.`
	}
	const facts = formatTakeAnalysis(analysis)
	let chordOptions: Pick<AnalysisPlan, "chords" | "progression"> = {}
	if (context.chords) {
		const { chords } = context
		facts.push({
			label: "Chords",
			value: chords.length ? describeChords(chords) : "Not detected"
		})
		const steps = progressionFor(chords, analysis)
		const wanted = chords.at(-1)
		const complete =
			wanted === undefined ||
			steps.reduce((sum, step) => sum + step.beats, 0) >= wanted.start + wanted.beats
		chordOptions = {
			chords: {
				label: `Add a Song Chords input with ${chords.length} chord${chords.length === 1 ? "" : "s"}`,
				description:
					"Plays the recognised chords through this chain, on the beat at project tempo. If the loop is aligned too, the chords repeat with it.",
				checked: false,
				reason: chords.length ? undefined : NO_CHORDS
			},
			progression: {
				label: "Use the chords as the session progression",
				description: `Replaces the current progression${complete ? "" : ` with the first ${steps.length} steps of the song`} and lets it set the shared key and chord while playing, repeating with the loop if that is aligned too. This affects every chain that follows shared harmony.`,
				checked: false,
				reason: !chords.length
					? NO_CHORDS
					: !context.harmony
						? "The shared harmony is unavailable here."
						: context.harmony.external()
							? "The shared harmony follows an external source, so it cannot be set here."
							: undefined
			}
		}
	}
	return {
		facts,
		...chordOptions,
		summary: describeAnalysis(analysis),
		target: `${context.fileName ?? context.sourceLabel ?? "Imported audio"}${context.chainName ? ` · Chain: ${context.chainName}` : ""}`,
		source:
			`Measured from ${portion}${file} by Essentia: the tempo from its beat tracker, ` +
			"the key by matching the audio’s pitch content against major and minor key profiles." +
			(context.chords ? " Chords come from ChordMini’s recognition model." : ""),
		tempo: {
			label: `Set project tempo to ${bpm} BPM`,
			description: `Changes the project from ${context.tempo?.get() ?? "its current tempo"} to ${bpm} BPM. All devices following the project clock use this speed.`,
			checked: !tempoReason && reliable,
			reason: tempoReason
		},
		align: {
			label: "Align loop to detected beats",
			description: region
				? `Plays a ${region.loopBeats}-beat region from ${region.start.toFixed(2)} to ${region.end.toFixed(2)} seconds in this Loop Player, repeating at project tempo. This selects a short section, rather than the whole file.`
				: "Sets the start, end and beat count of this Loop Player to repeat in time with the project.",
			checked: !alignReason && reliable,
			reason: alignReason
		},
		key: {
			label: context.keyTransformers
				? `Set key of ${context.keyTransformers} transformer${context.keyTransformers === 1 ? "" : "s"} to ${keyName}`
				: `Set key of transformers to ${keyName}`,
			description: `Changes ${context.transformerNames?.length ? context.transformerNames.join(", ") : "compatible MIDI transformers in this chain"} to ${keyName}. These shape notes sent to instruments; the imported audio is not transposed.`,
			checked: !keyReason && analysis.keyStrength >= MIN_KEY_STRENGTH,
			reason: keyReason
		},
		// App-wide, so it is always an explicit choice rather than a default
		harmony: {
			label: `Set shared harmony to ${keyName} (all chains)`,
			description:
				"Changes the session scale and chord to the detected key and its tonic chord. Chord tracks, transformers and outputs following shared harmony can change across every chain.",
			checked: false,
			reason: harmonyReason
		}
	}
}

let dialogCount = 0

/** Show what was detected with the actions on offer; resolves with the choices on Apply, or undefined. */
export async function askAnalysisChoices(
	plan: AnalysisPlan,
	names: (keyof AnalysisChoices)[] = ["tempo", "align", "key", "harmony", "chords", "progression"]
): Promise<AnalysisChoices | undefined> {
	const id = ++dialogCount
	const {
		host: dialog,
		content,
		addActions
	} = createDialogGadget({
		title: plan.chords ? "Review what was found in the audio" : "Review detected tempo & key",
		className: "analysis-dialog",
		closeOnOutsidePress: false
	})
	const summary = document.createElement("p")
	const source = document.createElement("p")
	summary.textContent = plan.summary
	source.textContent = plan.source
	const target = document.createElement("p")
	target.className = "analysis-target"
	target.textContent = plan.target
	const hint = document.createElement("p")
	hint.textContent =
		"Choose which settings to change. Estimates can be wrong; keeping the current settings leaves your audio loaded."
	const details = document.createElement("details")
	const caption = document.createElement("summary")
	caption.textContent = "How these estimates were measured"
	details.append(caption, source)
	const facts = document.createElement("dl")
	facts.className = "analysis-facts"
	for (const { label, value } of plan.facts) {
		const term = document.createElement("dt")
		const description = document.createElement("dd")
		term.textContent = label
		description.textContent = value
		facts.append(term, description)
	}
	content.append(target, summary, facts, hint)

	const boxes: Partial<Record<keyof AnalysisChoices, { checked: boolean; disabled: boolean }>> =
		{}
	for (const name of names) {
		const option = plan[name]
		if (!option) {
			continue
		}
		const row = document.createElement("section")
		row.className = "analysis-option"
		const { host, control } = gadgetCheckbox(option.label, option.checked)
		const state = { checked: option.checked, disabled: Boolean(option.reason) }
		if (state.disabled) {
			control.setAttribute("disabled", "")
		}
		control.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
			state.checked = Boolean((event as CustomEvent<{ value: boolean }>).detail.value)
		})
		const description = document.createElement("p")
		description.id = `analysis-${name}-description-${id}`
		description.textContent = option.description
		control.setAttribute("aria-describedby", description.id)
		row.append(host, description)
		if (option.reason) {
			const reason = document.createElement("p")
			reason.id = `analysis-${name}-reason-${id}`
			reason.className = "analysis-reason"
			reason.textContent = option.reason
			control.setAttribute("aria-describedby", `${description.id} ${reason.id}`)
			row.append(reason)
		}
		boxes[name] = state
		content.append(row)
	}
	content.append(details)

	let choices: AnalysisChoices | undefined
	const apply = document.createElement("button")
	apply.type = "button"
	apply.textContent = "Apply selected changes"
	apply.autofocus = true
	apply.addEventListener(EVENT_CLICK, () => {
		choices = {
			tempo: !!boxes.tempo?.checked && !boxes.tempo.disabled,
			align: !!boxes.align?.checked && !boxes.align.disabled,
			key: !!boxes.key?.checked && !boxes.key.disabled,
			harmony: !!boxes.harmony?.checked && !boxes.harmony.disabled,
			...(boxes.chords ? { chords: boxes.chords.checked && !boxes.chords.disabled } : {}),
			...(boxes.progression
				? { progression: boxes.progression.checked && !boxes.progression.disabled }
				: {})
		}
		closeDialog(dialog)
	})
	addActions(dialogCloser("Keep current settings"), apply)
	document.body.append(dialog)
	// Escape closes the dialog without choices, as Dismiss does
	await openModalDialog(dialog, { removeOnClose: true })
	return choices
}

/** Reuse a take's cached measurement; no loop or chain changes apply to a recording. */
export async function applyRecordedAnalysis(
	analysis: TrackAnalysis,
	context: {
		tempo?: TempoControl
		harmony?: HarmonyControl
		duration: number
		isCurrent(): boolean
	},
	ask: typeof askAnalysisChoices = askAnalysisChoices
): Promise<void> {
	const plan = () =>
		planAnalysis(analysis, {
			...context,
			keyTransformers: 0,
			sourceLabel: "the recorded take"
		})
	if (!context.isCurrent()) {
		return
	}
	const choices = await ask(plan(), ["tempo", "harmony"])
	if (!choices || !context.isCurrent()) {
		return
	}
	const current = plan()
	const applied: string[] = []
	if (choices.tempo && !current.tempo.reason) {
		context.tempo!.set(roundBpm(analysis.bpm))
		applied.push(`tempo ${roundBpm(analysis.bpm)} BPM`)
	}
	if (choices.harmony && !current.harmony.reason) {
		context.harmony!.set(harmonyForKey(analysis))
		applied.push(`shared harmony ${analysis.keyName} ${analysis.scale}`)
	}
	if (applied.length) {
		announceLive(`Applied ${applied.join(", ")} from the recorded take`)
	}
}

export interface LoopAnalysisTarget {
	output: OutputLoopPlayer
	chain: IOChain
	tempo?: TempoControl
	harmony?: HarmonyControl
	chords?: ChordControl
}

/**
 * Measure a freshly loaded loop, keep the result with the Loop Player, then offer to apply it.
 * Callers run this beside the import: analysis is slow and optional, so its failures never fail a load.
 */
export async function analyseImportedLoop(
	{ output, chain, tempo, harmony, chords: chordControl }: LoopAnalysisTarget,
	ask: typeof askAnalysisChoices = askAnalysisChoices
): Promise<void> {
	const buffer = output.audioBuffer
	if (!buffer) {
		return
	}
	const status = document.createElement("aside")
	status.className = "audio-analysis-progress"
	status.setAttribute("role", "status")
	const message = document.createElement("p")
	message.textContent = `Audio loaded: ${output.options?.fileName ?? "imported audio"}. ${chordControl ? "Analysing tempo and key, and listening for chords…" : "Analysing tempo and key…"} You can keep working.`
	const progress = document.createElement("progress")
	progress.setAttribute("aria-label", "Analysing tempo and key")
	status.append(message, progress)
	document.body.append(status)
	let analysis: TrackAnalysis
	let classes: Uint8Array | undefined
	const abandoned = new AbortController()
	try {
		// Chords are an extra: without them the tempo and key are still worth offering
		;[analysis, classes] = await Promise.all([
			analyseAudioBuffer(buffer),
			chordControl
				? recogniseChords(buffer, { signal: abandoned.signal }).catch((error) => {
						if (!abandoned.signal.aborted) {
							console.warn("Chord recognition unavailable", error)
						}
						return undefined
					})
				: undefined
		])
	} finally {
		abandoned.abort()
		status.remove()
	}
	// The file may have been replaced, or the device removed, while the worker ran
	if (output.audioBuffer !== buffer) {
		return
	}
	output.applyAnalysis(analysis, { align: false })
	const chords = classes && songChords(classes, analysis)
	const plan = planAnalysis(analysis, {
		chords,
		tempo,
		harmony,
		duration: buffer.duration,
		keyTransformers: countKeyTransformers(chain.transformers),
		chainName: chain.options?.name,
		transformerNames: chain.transformers
			.filter((transformer) => countKeyTransformers([transformer]) > 0)
			.map((transformer) => transformer.name),
		fileName: output.options?.fileName
	})
	const options = [plan.tempo, plan.align, plan.key, plan.harmony, plan.chords, plan.progression]
	if (!options.some((option) => option && !option.reason)) {
		announceLive(`${plan.summary}. ${plan.source}`)
		return
	}
	const choices = await ask(plan)
	if (!choices || output.audioBuffer !== buffer) {
		return
	}
	const applied: string[] = []
	if (choices.tempo && tempo?.canSet()) {
		tempo.set(roundBpm(analysis.bpm))
		applied.push(`tempo ${roundBpm(analysis.bpm)} BPM`)
	}
	if (choices.align && output.applyAnalysis(analysis)) {
		applied.push("loop aligned")
	}
	if (choices.key && !chain.isDestroyed) {
		const changed = applyKeyToTransformers(chain.transformers, {
			key: analysis.key,
			scale: analysis.scale
		})
		if (changed.length) {
			// The chain saves the workspace when told its configuration changed
			chain.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
			applied.push(`key ${analysis.keyName} ${analysis.scale}`)
		}
	}
	if (choices.harmony && harmony && !harmony.external() && !harmony.sections()) {
		harmony.set(harmonyForKey(analysis))
		applied.push(
			`shared harmony ${analysis.keyName} ${analysis.scale} (detected in ${output.options?.fileName ?? "the dropped audio"})`
		)
	}
	const loopBeats = choices.align ? output.options?.loopBeats : 0
	if (choices.chords && chords?.length && chordControl && !chain.isDestroyed) {
		await chordControl.addInput({
			chords,
			fileName: output.options?.fileName,
			loopBeats
		})
		applied.push(`${chords.length} song chords`)
	}
	if (choices.progression && chords?.length && chordControl && !harmony?.external()) {
		chordControl.setProgression(progressionFor(chords, analysis, loopBeats))
		applied.push("session progression from the song’s chords")
	}
	if (applied.length) {
		announceLive(`Applied ${applied.join(", ")}`)
	}
}