import {
	EVENT_CLICK,
	EVENT_ERROR,
	EVENT_CHAINS_UPDATED,
	EVENT_RECORDER_TOGGLE,
	EVENT_RECORDER_REVIEW
} from "audiobus/events/event-constants"
import { closeDialog, isDialogOpen, onDialogClose, openDialog } from "control-surface/dialog"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import { isConfigurationUpdate } from "audiobus/io/configuration-events"
import OutputRecorder from "audiobus/io/outputs/output-recorder"
import { getAudioRecording } from "audiobus/io/recording/audio-recording"
import { RECORDING_STATE_CHANGED, type RecordingBits } from "audiobus/io/recording/recording-format"
import {
	AUDIO_EXPORT_FORMATS,
	convertAudioMedia,
	populateAudioExportFormats,
	type AudioExportFormat
} from "audiobus/io/media/audio-media"
import {
	analyseTake,
	createAnalysisPanel,
	describeGain,
	normalisationGain,
	normaliseWave,
	type TakeAnalysis
} from "./recording-analysis"
import { applyRecordedAnalysis, type TempoControl } from "./audio-analysis-apply"

export function createRecordingControls(
	context: AudioContext,
	source: AudioNode,
	root: Document = document,
	manager?: IOChainManager,
	tempo?: TempoControl
) {
	const recording = getAudioRecording(context, source)
	const recorders = new Set<OutputRecorder>()
	const button = root.querySelector<HTMLButtonElement>("#btn-record")!
	const review = root.querySelector<HTMLButtonElement>("#btn-recording-review")!
	const clock = root.querySelector<HTMLElement>("#clock")!
	const dialog = root.querySelector<HTMLElement>("#recording-dialog")!
	const audio = root.querySelector<HTMLAudioElement>("#recording-playback")!
	const filename = root.querySelector<HTMLInputElement>("#recording-filename")!
	const format = root.querySelector<HTMLSelectElement>("#recording-format")!
	const save = root.querySelector<HTMLButtonElement>("#recording-save")!
	const closer = root.querySelector<HTMLButtonElement>("#recording-close")
	const status = root.querySelector<HTMLElement>("#recording-status")!
	const details = root.querySelector<HTMLElement>("#recording-details")!
	populateAudioExportFormats(format, recording.sampleRate)
	let url: string | undefined
	let busy = false
	let reviewing = false
	let analysing = false
	let takeId = 0
	let measuredTake: TakeAnalysis | undefined
	let choosingAnalysis = false
	const applyAnalysis = root.querySelector<HTMLButtonElement>("#recording-apply-analysis")
	const analysisPanel = createAnalysisPanel(root, () => void runAnalysis())

	const duration = () => {
		const seconds = Math.floor(recording.duration)
		return `${Math.floor(seconds / 3600)
			.toString()
			.padStart(2, "0")}:${Math.floor((seconds / 60) % 60)
			.toString()
			.padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`
	}
	const clearPlayback = () => {
		audio.pause()
		audio.removeAttribute("src")
		audio.load()
		if (url) {
			URL.revokeObjectURL(url)
		}
		url = undefined
	}
	const render = () => {
		const active = recording.state === "recording"
		button.hidden = !!manager && recorders.size === 0
		review.hidden = true
		button.disabled = busy || recording.state === "starting" || recording.state === "stopping"
		button.classList.toggle("is-recording", active)
		button.setAttribute("aria-pressed", String(active))
		// An icon button in the session bar: the dot shows the state, the hidden label names it.
		const label = button.querySelector(".sr-only") ?? button
		label.textContent = active
			? "Stop recording"
			: recording.state === "stopping"
				? "Finishing…"
				: "Record"
		button.title = active
			? "Stop all Recorder outputs and review take"
			: "Start all Recorder outputs; replaces the previous take"
		review.disabled = busy || recording.state !== "idle" || !recording.hasTake
		clock.classList.toggle("is-recording", active)
		const clockButton = clock.closest("button")
		if (clockButton) {
			clockButton.setAttribute(
				"aria-label",
				active
					? "Transport time; recording audio; view note timeline"
					: "Transport time; view note timeline"
			)
		}
		root.body.classList.toggle("is-recording", active)
		for (const recorder of recorders) {
			recorder.setRecordingState(active, button.disabled, recording.hasTake)
		}
		save.disabled = busy || recording.state !== "idle" || !recording.hasTake
		format.disabled = busy
		filename.disabled = busy
		if (applyAnalysis) {
			applyAnalysis.hidden = !measuredTake
			applyAnalysis.disabled =
				busy || choosingAnalysis || !measuredTake || recording.state !== "idle"
		}
		analysisPanel?.update({
			canAnalyse: !busy && !analysing && recording.state === "idle" && recording.hasTake,
			busy
		})
		details.textContent = `${duration()} · ${recording.sampleRate.toLocaleString()} Hz · Stereo · ${recording.storage === "opfs" ? "Saved in browser storage" : "Memory only (64 MB limit)"}`
	}
	// Analysis runs in a worker and never holds the save controls; any failure stays in its own panel.
	const runAnalysis = async () => {
		if (!analysisPanel || analysing || recording.state !== "idle" || !recording.hasTake) {
			return
		}
		const id = takeId
		analysing = true
		analysisPanel.showMessage("Analysing take…")
		render()
		try {
			const result = await analyseTake(recording)
			if (id === takeId) {
				measuredTake = result
				analysisPanel.showResult(result)
			}
		} catch (error) {
			if (id === takeId) {
				analysisPanel.showMessage(
					`Analysis unavailable: ${error instanceof Error ? error.message : error}. Recording and saving are not affected.`
				)
			}
		} finally {
			analysing = false
			render()
		}
	}
	applyAnalysis?.addEventListener(EVENT_CLICK, async () => {
		if (!measuredTake || busy || choosingAnalysis || recording.state !== "idle") {
			return
		}
		const id = takeId
		choosingAnalysis = true
		render()
		try {
			await applyRecordedAnalysis(measuredTake, {
				tempo,
				harmony: manager
					? {
							get: () => manager.harmony,
							external: () => manager.externallyControlledHarmony,
							sections: () => manager.musicTools.playSections,
							set: (state) => manager.setHarmony(state)
						}
					: undefined,
				duration: measuredTake.takeDuration,
				isCurrent: () => id === takeId && recording.state === "idle" && recording.hasTake
			})
		} catch (error) {
			analysisPanel?.showMessage(
				`Could not apply analysis: ${error instanceof Error ? error.message : error}`
			)
		} finally {
			choosingAnalysis = false
			render()
		}
	})
	const show = async (analyseAfter = false) => {
		if (busy || reviewing) {
			return
		}
		reviewing = true
		busy = true
		clearPlayback()
		status.textContent = recording.error || "Preparing playback…"
		render()
		openDialog(dialog)
		try {
			if (recording.hasTake) {
				const blob = await recording.wave(16)
				url = URL.createObjectURL(blob)
				audio.src = url
				audio.load()
			}
			status.textContent =
				recording.error ||
				"The next recording replaces this take. Export a copy to keep it."
		} catch (error) {
			status.textContent = `Playback could not be prepared: ${error instanceof Error ? error.message : error}. The source take is retained.`
		} finally {
			busy = false
			reviewing = false
			render()
			// Move to Save unless the person has already gone into the dialog.
			const entered = dialog.contains(root.activeElement) && root.activeElement !== closer
			if (isDialogOpen(dialog) && !save.disabled && !entered) {
				save.focus({ preventScroll: true })
			}
			if (analyseAfter) {
				void runAnalysis()
			}
		}
	}

	recording.addEventListener(RECORDING_STATE_CHANGED, () => {
		render()
		if (manager && !recorders.size && recording.state === "recording") {
			void recording.stop()
		}
		if (recording.state === "idle" && recording.error) {
			status.textContent = recording.error
			button.title = recording.error
		}
	})
	let wasRecording = false
	recording.addEventListener(RECORDING_STATE_CHANGED, () => {
		if (wasRecording && recording.state === "idle") {
			wasRecording = false
			void show(true)
		}
		if (recording.state === "recording") {
			wasRecording = true
		}
	})
	const toggle = async () => {
		if (
			busy ||
			(manager && !recorders.size) ||
			recording.state === "starting" ||
			recording.state === "stopping"
		) {
			return
		}
		if (recording.state === "recording") {
			await recording.stop()
			return
		}
		clearPlayback()
		closeDialog(dialog)
		takeId++
		measuredTake = undefined
		analysisPanel?.reset()
		await recording.start()
	}
	// Cancelling the Recorder outputs' events keeps them from driving the take themselves.
	const toggleRecorder = (event: Event) => {
		event.preventDefault()
		void toggle()
	}
	const reviewRecorder = (event: Event) => {
		event.preventDefault()
		void show()
	}
	// UI inputs, such as the Sound Wheel's record button, ask for the shared take with a bubbling request.
	root.addEventListener(EVENT_RECORDER_TOGGLE, (event) => {
		if (!manager || recorders.size) {
			toggleRecorder(event)
		}
	})
	button.addEventListener(EVENT_CLICK, () => {
		void toggle()
	})
	review.addEventListener(EVENT_CLICK, () => {
		void show()
	})
	onDialogClose(dialog, () => audio.pause())
	audio.addEventListener(EVENT_ERROR, () => {
		if (audio.getAttribute("src")) {
			status.textContent =
				"This browser cannot preview this WAV file. You can still save the recording."
		}
	})
	save.addEventListener(EVENT_CLICK, async () => {
		if (busy || !recording.hasTake) {
			return
		}
		busy = true
		render()
		const selected = AUDIO_EXPORT_FORMATS.find((entry) => entry.id === format.value)!
		const exportFormat = selected.id as AudioExportFormat
		const name =
			(filename.value
				.trim()
				.replace(/\.(wav|webm|ogg|m4a)$/i, "")
				// oxlint-disable-next-line no-control-regex -- Strip control characters forbidden in filenames.
				.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
				.slice(0, 120) || "Harmoneasy recording") + `.${selected.extension}`
		try {
			// Acquire the destination during the click gesture, before conversion.
			const picker = (window as any).showSaveFilePicker
			const handle = picker
				? ((await picker.call(window, {
						suggestedName: name,
						types: [
							{
								description: selected.label,
								accept: { [selected.mime]: [`.${selected.extension}`] }
							}
						]
					})) as FileSystemFileHandle)
				: undefined
			status.textContent = "Preparing audio for saving…"
			// Loudness normalisation is best effort: a failed measurement saves the take unchanged.
			let normalised = ""
			let gain: number | undefined
			const target = analysisPanel?.normaliseTarget()
			if (target !== undefined) {
				try {
					const measured = await analyseTake(recording)
					const result = normalisationGain(measured, target)
					analysisPanel?.showResult(measured)
					measuredTake = measured
					if (result.gainDb) {
						gain = result.gain
					}
					normalised = ` Normalised: ${describeGain(result, target)}.`
				} catch (error) {
					normalised = ` Not normalised: loudness could not be measured (${error instanceof Error ? error.message : error}).`
				}
			}
			const compressed = exportFormat !== "16" && exportFormat !== "32"
			const progress = (value: number) => {
				status.textContent = `Encoding audio… ${Math.round(value * 100)}%`
			}
			const blob = compressed
				? gain
					? await convertAudioMedia(
							await normaliseWave(await recording.wave(32), 32, gain),
							exportFormat,
							progress,
							handle ? await handle.createWritable() : undefined
						)
					: await recording.exportAudio(
							exportFormat,
							progress,
							handle ? await handle.createWritable() : undefined
						)
				: gain
					? await normaliseWave(
							await recording.wave(32),
							Number(exportFormat) as RecordingBits,
							gain
						)
					: await recording.wave(Number(exportFormat) as RecordingBits)
			if (handle && !compressed) {
				const output = await handle.createWritable()
				await blob!.stream().pipeTo(output)
			}
			if (handle) {
				status.textContent = `Recording saved. The take is still available here.${normalised}`
			} else {
				const download = URL.createObjectURL(blob!)
				const anchor = root.createElement("a")
				anchor.href = download
				anchor.download = name
				root.body.append(anchor)
				anchor.click()
				anchor.remove()
				setTimeout(() => URL.revokeObjectURL(download), 60_000)
				status.textContent = `Download started. The take is still available here.${normalised}`
			}
		} catch (error) {
			status.textContent =
				error instanceof DOMException && error.name === "AbortError"
					? "Save cancelled. Your take is still available."
					: `Could not save: ${error instanceof Error ? error.message : error}. Your take is retained.`
		} finally {
			busy = false
			render()
		}
	})
	button.disabled = true
	const syncRecorders = () => {
		const next = new Set(
			manager?.chains.flatMap((chain) =>
				chain.outputs.filter((output) => output instanceof OutputRecorder)
			) as OutputRecorder[]
		)
		let added = false
		for (const recorder of recorders) {
			if (!next.has(recorder)) {
				recorder.removeEventListener(EVENT_RECORDER_TOGGLE, toggleRecorder)
				recorder.removeEventListener(EVENT_RECORDER_REVIEW, reviewRecorder)
				recorders.delete(recorder)
			}
		}
		for (const recorder of next) {
			if (!recorders.has(recorder)) {
				recorders.add(recorder)
				recorder.addEventListener(EVENT_RECORDER_TOGGLE, toggleRecorder)
				recorder.addEventListener(EVENT_RECORDER_REVIEW, reviewRecorder)
				added = true
			}
		}
		render()
		if (added) {
			void recording.ready.then(async () => {
				if (recorders.size && recording.state === "idle") {
					await toggle()
				}
			})
		}
		if (!recorders.size && recording.state === "recording") {
			void recording.stop()
		}
	}
	manager?.addEventListener(EVENT_CHAINS_UPDATED, (event) => {
		if (!isConfigurationUpdate(event)) {
			syncRecorders()
		}
	})
	if (manager) {
		syncRecorders()
	}
	void recording.ready.then(() => {
		render()
	})
	return recording
}