import { formatTimeStampFromSeconds } from "netronome"
import NoteVisualiser from "audiobus/ui/note-visualiser.js"
import NoteTimelineVisualiser from "audiobus/ui/note-timeline-visualiser"
import SVGKeyboard from "audiobus/ui/keyboard-svg.ts"
import { createOpenDAWExportDialog } from "./services/opendaw-export-dialog"
import {
	EVENT_CHANGE,
	EVENT_CLICK,
	EVENT_CLOSE,
	EVENT_INPUT,
	EVENT_KEY_DOWN
} from "audiobus/events/event-constants"

export const EVENT_DBLCLICK = "dblclick"
import { installMediaDrop } from "./services/media-drop"
import { installImportMenu } from "./services/import-menu"
import { installExportMenu, type ExportSongSource } from "./services/export-menu"
import { openModalDialog } from "./libs/dialog-utils"
import { renderVexFlowModal as renderVexFlowScoreModal } from "./services/vexflow-modal"

import type NoteModel from "audiobus/models/note-model.ts"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface.ts"
import { convertNoteNumberToColour } from "audiobus/conversion/note-to-colour.ts"
import type { SliderGadget } from "./libs/gadget-controls"

const DOM_ID_CLOCK = "clock"
const DOM_ID_SELECTOR_SCALE = "scale-selector"
const DOM_ID_ROOT_SELECTOR = "root-selector"
const DOM_ID_SELECTOR_MIDI_CHANNEL = "midi-channel-selector"
const DOM_ID_RANGE_TEMPO = "tempo"
const DOM_ID_RANGE_SWING = "swing"
const DOM_ID_RANGE_VOLUME = "volume"
const DOM_ID_BUTTON_CONNECT_BLUETOOTH = "btn-connect-to-ble"
const DOM_ID_BUTTON_TOGGLE_WEBMIDI = "btn-toggle-webmidi"

const DOM_ID_BUTTON_IMPORT = "btn-import"
const DOM_ID_BUTTON_EXPORT_VEXFLOW = "btn-vexflow-export"
const DOM_ID_BUTTON_EXPORT_AUDIOTOOL = "btn-audiotool-export"
const DOM_ID_BUTTON_EXPORT_OPENDAW = "btn-opendaw-export"
const DOM_ID_BUTTON_EXPORT = "btn-export"
const DOM_ID_EXPORT_DIALOG = "export-dialog"

const DOM_ID_BUTTON_KILL_SWITCH = "btn-kill-switch"
const DOM_ID_BUTTON_RESET = "btn-reset"
const DOM_ID_BLE_MANUAL_FIELDSET = "ble-manual-send-fieldset"
const DOM_ID_BLE_MANUAL_INPUT = "ble-manual-input"
const DOM_ID_BUTTON_SEND_BLE_MANUAL = "btn-send-ble-manual"
const DOM_ID_BUTTON_RANDOM_TIMBRE = "btn-random-timbre"
const DOM_ID_EXPORT_OVERLAY = "export-overlay"

const DOM_ID_NOTE_VISUALISER_CANVAS = "note-visualiser"

const DOM_ID_DIALOG_ERROR = "error-dialog"
const DOM_ID_DIALOG_INFO = "info-dialog"

const DOM_ID_BUTTON_SETTINGS = "btn-settings"
const DOM_ID_DIALOG_SETTINGS = "settings-dialog"
const DOM_ID_TIMER_TYPE_SELECT = "timer-type-select"

const DEFAULT_OPTIONS = {
	verticalNoteBars: false
}

export default class UI implements IAudioOutput {
	static ID: number = 0

	options: typeof DEFAULT_OPTIONS
	abortController = new AbortController()
	clockAnimationFrame = -1

	elementClock: HTMLElement | null
	elementScaleSelector: HTMLSelectElement | null
	elementRootSelector: HTMLSelectElement | null
	elementMIDIChannelSelector: HTMLSelectElement | null
	elementTempo: SliderGadget | null
	elementSwing: SliderGadget | null
	elementVolume: SliderGadget | null
	elementButtonBluetoothConnect: HTMLElement | null
	elementButtonWebMIDI: HTMLElement | null
	elementBLEManualFields: HTMLElement | null
	elementBLEManualInput: HTMLInputElement | null
	elementBLEManualSendButton: HTMLElement | null
	elementButtonKillSwitch: HTMLElement | null
	elementButtonReset: HTMLElement | null
	elementButtonExport: HTMLElement | null
	elementExportDialog: HTMLDialogElement | null
	elementMidiImportButton: HTMLElement | null
	elementVexFlowExportButton: HTMLElement | null
	elementAudioToolExportButton: HTMLElement | null
	elementOpenDAWExportButton: HTMLElement | null
	elementButtonRandomTimbre: HTMLElement | null
	elementOverlayExport: HTMLDialogElement | null
	elementInfoDialog: HTMLDialogElement | null
	elementErrorDialog: HTMLDialogElement | null
	elementButtonSettings: HTMLElement | null
	elementSettingsDialog: HTMLDialogElement | null
	elementTimerTypeSelect: HTMLSelectElement | null
	noteVisualiserCanvas: HTMLCanvasElement | null
	noteVisualiser: NoteVisualiser
	noteTimeline: NoteTimelineVisualiser

	#keyboard?: SVGKeyboard
	keyboardElement: any

	get name(): string {
		return "FrontEnd"
	}

	get keyboard(): SVGKeyboard | undefined {
		return this.#keyboard
	}
	get uuid(): string {
		return "Output-UI-" + UI.ID++
	}
	get description(): string {
		return "Front End"
	}
	get isConnected(): boolean {
		return !!this.#keyboard
	}
	get isHidden(): boolean {
		return true
	}
	constructor(keyboardNotes: Array<NoteModel>, options = DEFAULT_OPTIONS) {
		this.options = { ...DEFAULT_OPTIONS, ...options }

		this.elementClock = document.getElementById(DOM_ID_CLOCK)
		this.elementScaleSelector = document.getElementById(
			DOM_ID_SELECTOR_SCALE
		) as HTMLSelectElement | null
		this.elementRootSelector = document.getElementById(
			DOM_ID_ROOT_SELECTOR
		) as HTMLSelectElement | null
		this.elementMIDIChannelSelector = document.getElementById(
			DOM_ID_SELECTOR_MIDI_CHANNEL
		) as HTMLSelectElement | null
		this.elementTempo = document.getElementById(DOM_ID_RANGE_TEMPO) as SliderGadget | null
		this.elementSwing = document.getElementById(DOM_ID_RANGE_SWING) as SliderGadget | null
		this.elementVolume = document.getElementById(DOM_ID_RANGE_VOLUME) as SliderGadget | null
		for (const slider of [this.elementTempo, this.elementSwing, this.elementVolume]) {
			slider?.addEventListener(EVENT_INPUT, () => this.showReadout(slider), {
				signal: this.abortController.signal
			})
		}

		this.elementButtonBluetoothConnect = document.getElementById(
			DOM_ID_BUTTON_CONNECT_BLUETOOTH
		)

		this.elementButtonWebMIDI = document.getElementById(DOM_ID_BUTTON_TOGGLE_WEBMIDI)
		this.elementBLEManualFields = document.getElementById(DOM_ID_BLE_MANUAL_FIELDSET)
		this.elementBLEManualInput = document.getElementById(
			DOM_ID_BLE_MANUAL_INPUT
		) as HTMLInputElement | null
		this.elementBLEManualSendButton = document.getElementById(DOM_ID_BUTTON_SEND_BLE_MANUAL)
		this.elementButtonKillSwitch = document.getElementById(DOM_ID_BUTTON_KILL_SWITCH)
		this.elementButtonReset = document.getElementById(DOM_ID_BUTTON_RESET)
		this.elementButtonExport = document.getElementById(DOM_ID_BUTTON_EXPORT)
		this.elementExportDialog = document.getElementById(
			DOM_ID_EXPORT_DIALOG
		) as HTMLDialogElement | null

		this.elementMidiImportButton = document.getElementById(DOM_ID_BUTTON_IMPORT)
		this.elementVexFlowExportButton = document.getElementById(DOM_ID_BUTTON_EXPORT_VEXFLOW)
		this.elementAudioToolExportButton = document.getElementById(DOM_ID_BUTTON_EXPORT_AUDIOTOOL)
		this.elementOpenDAWExportButton = document.getElementById(DOM_ID_BUTTON_EXPORT_OPENDAW)

		this.elementButtonRandomTimbre = document.getElementById(DOM_ID_BUTTON_RANDOM_TIMBRE)

		this.elementOverlayExport = document.getElementById(
			DOM_ID_EXPORT_OVERLAY
		) as HTMLDialogElement | null
		this.elementInfoDialog = document.getElementById(
			DOM_ID_DIALOG_INFO
		) as HTMLDialogElement | null
		this.elementErrorDialog = document.getElementById(
			DOM_ID_DIALOG_ERROR
		) as HTMLDialogElement | null

		this.elementButtonSettings = document.getElementById(DOM_ID_BUTTON_SETTINGS)
		this.elementSettingsDialog = document.getElementById(
			DOM_ID_DIALOG_SETTINGS
		) as HTMLDialogElement | null
		this.elementTimerTypeSelect = document.getElementById(
			DOM_ID_TIMER_TYPE_SELECT
		) as HTMLSelectElement | null

		document.getElementById("btn-transport-details")?.addEventListener(
			EVENT_CLICK,
			() => {
				// The workspace shows the timeline as a tab; without one it stays in the page.
				const tab = document.getElementById("chain-tab-timeline")
				if (tab) {
					tab.click()
				} else {
					document.getElementById("recordings")?.scrollIntoView({ behavior: "smooth" })
				}
			},
			{ signal: this.abortController.signal }
		)

		this.noteVisualiserCanvas = document.getElementById(
			DOM_ID_NOTE_VISUALISER_CANVAS
		) as HTMLCanvasElement | null
		this.noteVisualiser = new NoteVisualiser(
			keyboardNotes,
			this.noteVisualiserCanvas ?? document.createElement("canvas"),
			this.options.verticalNoteBars,
			0
		) // ALL_KEYBOARD_NOTES
		this.noteTimeline = new NoteTimelineVisualiser(
			document.getElementById("note-timeline") as HTMLCanvasElement
		)
		// wallpaperCanvas.addEventListener( "dblclick", e => scale === SCALES[ (SCALES.indexOf(scale) + 1) % SCALES.length] )

		this.setupDragAndDrop()
	}

	/**
	 * Register callback for when the export button is clicked to open the export menu
	 */
	whenExportMenuRequestedRun(callback: Function): void {
		if (!this.elementExportDialog) {
			return
		}

		if (this.elementButtonExport && this.elementExportDialog!) {
			this.elementButtonExport.addEventListener(
				EVENT_CLICK,
				() => {
					this.elementExportDialog!.hidden = false
					this.elementExportDialog!.showModal()
					if (callback) {
						callback()
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	private onMediaDropped?: (media: File | string) => void

	private setupDragAndDrop(): void {
		installMediaDrop(
			document,
			(media) => this.onMediaDropped?.(media),
			this.abortController.signal
		)
	}

	whenMediaDroppedRun(callback: (media: File | string) => void): void {
		this.onMediaDropped = callback
	}

	whenMIDIFileDroppedRun(callback: (file: File) => void): void {
		this.onMediaDropped = (media) => {
			if (typeof media !== "string") {
				callback(media)
			}
		}
	}

	/**
	 * setTempo(tempo)
	 * @param {Number} tempo
	 */
	setTempo(tempo: number) {
		this.showSlider(this.elementTempo, tempo)
	}

	/** @param swing 0 to 1; the slider shows it as a percentage */
	setSwing(swing: number) {
		this.showSlider(this.elementSwing, swing * 100)
	}

	/** Show a value on a slider; like a native range, a write from code fires no input. */
	private showSlider(slider: SliderGadget | null, value: number) {
		if (slider) {
			slider.value = value
			this.showReadout(slider)
		}
	}

	/** The session bar shows each slider's value on the button that opens it. */
	private showReadout(slider: SliderGadget) {
		for (const readout of document.querySelectorAll<HTMLElement>(
			`[data-readout-for="${slider.id}"]`
		)) {
			readout.textContent = String(Math.round(Number(slider.value)))
		}
		if (slider === this.elementVolume) {
			const level = Number(slider.value)
			document
				.getElementById("btn-volume")
				?.setAttribute("data-level", level <= 0 ? "mute" : level < 50 ? "low" : "high")
		}
	}

	/** Report each value a person gives a slider as it moves. */
	private whenSliderChangesRun(slider: SliderGadget | null, callback: (value: number) => void) {
		slider?.addEventListener(EVENT_INPUT, () => callback(Number(slider.value)), {
			signal: this.abortController.signal
		})
	}

	setPlaying(isPlaying: boolean) {
		if (!this.elementTempo) {
			return
		}

		this.elementTempo!.classList.toggle("playing", isPlaying)
		const start = document.querySelector<HTMLButtonElement>("#btn-transport-start")
		const stop = document.querySelector<HTMLButtonElement>("#btn-transport-stop")
		const reset = document.querySelector<HTMLButtonElement>("#btn-transport-reset")
		const activeButton = document.activeElement
		if (start) {
			start.disabled = isPlaying
			start.hidden = isPlaying
		}
		if (stop) {
			stop.disabled = !isPlaying
			stop.hidden = !isPlaying
		}
		if (isPlaying && activeButton === start) {
			stop?.focus()
		}
		if (!isPlaying && activeButton === stop) {
			start?.focus()
		}
		document.getElementById("midi-transport-control")?.classList.toggle("playing", isPlaying)
		if (reset) {
			reset.disabled = false
		}
		const status = document.getElementById("transport-status")
		if (status) {
			status.textContent = isPlaying ? "Playing" : "Stopped"
		}
	}

	whenTransportRequestedRun(callback: (action: "start" | "stop" | "reset") => void) {
		for (const action of ["start", "stop", "reset"] as const) {
			document
				.getElementById(`btn-transport-${action}`)
				?.addEventListener(EVENT_CLICK, () => callback(action), {
					signal: this.abortController.signal
				})
		}
	}

	resetClock() {
		cancelAnimationFrame(this.clockAnimationFrame)
		if (this.elementClock) {
			this.elementClock.textContent = formatTimeStampFromSeconds(0)
		}
	}

	setVolume(value: number): void {
		this.showSlider(this.elementVolume, value)
	}

	// Dialogs ----------------------------------------------------------------------
	private openDAWExportDialog?: (script: string) => void

	showOpenDAWExportDialog(script: string) {
		this.openDAWExportDialog ??= createOpenDAWExportDialog(
			document,
			this.abortController.signal
		)
		this.openDAWExportDialog(script)
	}

	showInfoDialog(title: string, message: string) {
		if (!this.elementInfoDialog) {
			return
		}

		const heading = this.elementInfoDialog?.querySelector("#info-dialog-title, h2, h5")
		if (heading) {
			heading.textContent = title
		}
		const messageElement = this.elementInfoDialog?.querySelector("#info-message")
		if (messageElement) {
			messageElement.setAttribute("role", "status")
			messageElement.setAttribute("aria-live", "polite")
			messageElement.classList.add("select-all-text")
			messageElement.innerHTML = message
		}
		const previousFocus =
			document.activeElement instanceof HTMLElement &&
			document.activeElement !== document.body
				? document.activeElement
				: null
		this.elementInfoDialog!.hidden = false
		if (!this.elementInfoDialog!.open) {
			this.elementInfoDialog!.showModal()
		}
		this.elementInfoDialog!.addEventListener(
			EVENT_CLOSE,
			() => {
				if (previousFocus?.isConnected) {
					previousFocus.focus()
				}
			},
			{ once: true }
		)
	}

	/**
	 * Displays an error on the screen
	 * @param {String} errorMessage
	 * @param {Boolean} _fatal - does this break the app?
	 */
	showError(errorMessage: string, solution = "", _fatal = false) {
		if (!this.elementErrorDialog) {
			return
		}

		const elementIssue = this.elementErrorDialog?.querySelector<HTMLElement>("#error-message")
		const elementSolution =
			this.elementErrorDialog?.querySelector<HTMLElement>("#error-solution")

		if (!elementIssue || !elementSolution) {
			return
		}
		elementIssue.innerHTML = errorMessage
		if (solution && solution.length > 0) {
			elementSolution.innerHTML = solution
			elementSolution.hidden = false
		} else {
			elementSolution.hidden = true
		}

		const previousFocus =
			document.activeElement instanceof HTMLElement &&
			document.activeElement !== document.body
				? document.activeElement
				: null
		this.elementErrorDialog!.hidden = false
		if (!this.elementErrorDialog!.open) {
			this.elementErrorDialog!.showModal()
		}
		this.elementErrorDialog!.addEventListener(
			EVENT_CLOSE,
			() => {
				if (previousFocus?.isConnected) {
					previousFocus.focus()
				}
			},
			{ once: true }
		)
		console.error(errorMessage)
	}

	// Bluetooth --------------------------------------------------------------------

	whenBluetoothDeviceRequestedRun(callback: Function) {
		if (this.elementButtonBluetoothConnect) {
			this.elementButtonBluetoothConnect.addEventListener(
				EVENT_CLICK,
				() => {
					if (callback) {
						callback()
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	setBluetoothButtonText(text: string = "Connect Bluetooth") {
		if (!this.elementButtonBluetoothConnect) {
			return
		}

		this.elementButtonBluetoothConnect!.textContent = text
	}

	/**
	 * Show error/status message in the devices panel
	 * @param {String} message
	 */
	showBluetoothStatus(message: string) {
		if (!this.elementButtonBluetoothConnect) {
			return
		}

		this.elementButtonBluetoothConnect!.textContent = message
	}

	/**
	 * Register a callback that will be invoked when the user requests a manual BLE send.
	 * The callback receives the raw input string (commas allowed) so the caller can parse it
	 * into a Uint8Array or other form for sending.
	 * @param {Function} callback (value: string) => void
	 */
	whenUserRequestsManualBLECodesRun(callback: Function) {
		if (!this.elementBLEManualInput) {
			return
		}

		if (!(this.elementBLEManualSendButton && this.elementBLEManualInput!)) {
			return
		}
		const doSend = () => {
			const raw = String(this.elementBLEManualInput!.value || "").trim()
			if (callback) {
				callback(raw)
			}
		}
		this.elementBLEManualSendButton.addEventListener(EVENT_CLICK, () => doSend(), {
			signal: this.abortController.signal
		})
		// allow Enter key in the input to trigger send
		this.elementBLEManualInput!.addEventListener(
			EVENT_KEY_DOWN,
			(e) => {
				if (e.key === "Enter") {
					e.preventDefault()
					doSend()
				}
			},
			{ signal: this.abortController.signal }
		)
	}

	/**
	 * Toggle visibility of the manual BLE input and send button.
	 * @param {boolean} visible
	 */
	setBLEManualInputVisible(visible: boolean) {
		if (this.elementBLEManualFields) {
			this.elementBLEManualFields.hidden = !visible
		}
	}

	/**
	 * Convenience method to reveal the manual BLE input once a Bluetooth connection is established.
	 */
	showBLEManualInputOnBluetoothConnected() {
		this.setBLEManualInputVisible(true)
	}

	setWebMIDIButtonText(text: string = "Enable WebMIDI") {
		if (this.elementButtonWebMIDI) {
			this.elementButtonWebMIDI.textContent = text
		}
	}

	whenWebMIDIToggledRun(callback: Function) {
		if (this.elementButtonWebMIDI) {
			this.elementButtonWebMIDI.addEventListener(
				EVENT_CLICK,
				(e) => {
					if (callback) {
						callback(e)
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	// Exporting --------------------------------------------------------------------
	showExportOverlay(text: string = "", title: string = "Exporting…") {
		if (!this.elementOverlayExport) {
			return
		}
		const heading = this.elementOverlayExport.querySelector("h2")
		if (heading) {
			heading.textContent = title
		}
		this.setExportOverlayText(text || "Please wait while we create your project")
		this.elementOverlayExport.hidden = false
		if (
			this.elementOverlayExport instanceof HTMLDialogElement &&
			!this.elementOverlayExport.open &&
			typeof this.elementOverlayExport.showModal === "function"
		) {
			try {
				this.elementOverlayExport.showModal()
			} catch {
				// Fallback if dialog cannot become modal in current environment
			}
		}
	}

	hideExportOverlay() {
		if (!this.elementOverlayExport) {
			return
		}
		if (
			this.elementOverlayExport instanceof HTMLDialogElement &&
			this.elementOverlayExport.open
		) {
			this.elementOverlayExport.close()
		}
		this.elementOverlayExport.hidden = true
	}

	setExportOverlayText(text: string) {
		const message = this.elementOverlayExport?.querySelector("p")
		if (message) {
			message.textContent = text
		}
	}

	// Interaction --------------------------------------

	/**
	 * Upload files through the same importer used for dropped media.
	 */
	whenFileImportRequestedRun(callback: (file: File) => void): void {
		if (this.elementMidiImportButton) {
			installImportMenu(
				document,
				this.elementMidiImportButton,
				callback,
				this.abortController.signal
			)
		}
	}

	/**
	 * Backwards compatibility - route to new method
	 */
	whenMIDIFileImportRequestedRun(callback: (files: FileList) => void): void {
		this.whenFileImportRequestedRun((file: File) => {
			const fileList = new DataTransfer()
			fileList.items.add(file)
			callback(fileList.files)
		})
	}

	// Export Buttons
	whenAudioToolExportRequestedRun(callback: Function) {
		if (this.elementAudioToolExportButton) {
			this.elementAudioToolExportButton.addEventListener(
				EVENT_CLICK,
				async (e) => {
					;(this.elementExportDialog as HTMLDialogElement | null)?.close()
					if (callback) {
						await callback(e)
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/** Format buttons export the source chosen here: the recording, or a song loaded into a chain */
	whenExportRequestedRun(
		callback: (id: string, source: string) => Promise<void>,
		sources: () => ExportSongSource[] = () => []
	) {
		installExportMenu(
			document,
			this.elementButtonExport,
			this.elementVexFlowExportButton,
			callback,
			sources,
			this.abortController.signal
		)
	}

	/**
	 *
	 * @param callback
	 */
	whenVexFlowExportRequestedRun(callback: Function) {
		if (this.elementVexFlowExportButton) {
			this.elementVexFlowExportButton.addEventListener(
				EVENT_CLICK,
				async (e) => {
					this.showExportOverlay()
					if (callback) {
						await callback(e)
					}
					this.hideExportOverlay()
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/**
	 *
	 * @param callback
	 */
	whenOpenDAWExportRequestedRun(callback: Function) {
		if (this.elementOpenDAWExportButton) {
			this.elementOpenDAWExportButton.addEventListener(
				EVENT_CLICK,
				async (e) => {
					this.showExportOverlay()
					if (callback) {
						await callback(e)
					}
					this.hideExportOverlay()
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/**
	 *
	 * @param callback
	 */
	whenRandomTimbreRequestedRun(callback: Function) {
		if (this.elementButtonRandomTimbre) {
			this.elementButtonRandomTimbre.addEventListener(
				EVENT_CLICK,
				(e) => {
					if (callback) {
						callback(e)
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/**
	 * Register a callback for when the kill switch (all notes off) button is clicked
	 * @param {Function} callback () => void
	 */
	whenKillSwitchRequestedRun(callback: Function) {
		if (this.elementButtonKillSwitch) {
			this.elementButtonKillSwitch.addEventListener(
				EVENT_CLICK,
				(e) => {
					if (callback) {
						callback(e)
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/**
	 * Register a callback for when the reset button is clicked
	 * Clears all AudioCommands from memory and OPFS storage
	 * @param {Function} callback () => void
	 */
	whenResetRequestedRun(callback: Function) {
		if (!this.elementButtonReset) {
			return
		}

		const question =
			"Are you sure? This will delete all recorded AudioCommands from memory and saved in storage. It will also reset the clock."
		this.elementButtonReset.addEventListener(
			EVENT_CLICK,
			(e) => {
				const confirmed = confirm(question)
				if (confirmed) {
					if (callback) {
						callback(e)
					}
				}
			},
			{ signal: this.abortController.signal }
		)
	}

	/** @param callback receives the swing from 0 to 1 */
	whenSwingChangesRun(callback: (swing: number) => void) {
		this.whenSliderChangesRun(this.elementSwing, (percent) => callback(percent / 100))
	}

	/**
	 * Register a callback for when the tempo slider is moved
	 * @param {Function} callback (tempo: number) => void
	 */
	whenTempoChangesRun(callback: (tempo: number) => void) {
		this.whenSliderChangesRun(this.elementTempo, callback)
	}

	/**
	 * Register a callback for when the volume slider is moved
	 * @param {Function} callback (volume: number) => void
	 */
	whenVolumeChangesRun(callback: (volume: number) => void) {
		this.whenSliderChangesRun(this.elementVolume, callback)
	}

	/**
	 * Register a callback when MIDI channel selection changes.
	 * @param {Function} callback (channel: number) => void
	 */
	whenMIDIChannelSelectedRun(callback: Function) {
		if (!this.elementMIDIChannelSelector) {
			return
		}

		if (this.elementMIDIChannelSelector!) {
			this.elementMIDIChannelSelector!.addEventListener(
				EVENT_CHANGE,
				() => {
					const channel = Number(this.elementMIDIChannelSelector!.value)
					if (callback) {
						callback(channel)
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/**
	 * When the note visualiser is double pressed call
	 * @param callback
	 */
	whenNoteVisualiserDoubleClickedRun(callback: Function) {
		if (this.noteVisualiserCanvas) {
			this.noteVisualiserCanvas.addEventListener(
				EVENT_DBLCLICK,
				(e) => callback && callback(e),
				{
					signal: this.abortController.signal
				}
			)
		}
	}

	updateClock(values: Record<string, any>, audioCommandQuantity: number = 0) {
		if (!this.elementClock) {
			return
		}

		const { divisionsElapsed, bar, bars, barsElapsed, elapsed } = values

		cancelAnimationFrame(this.clockAnimationFrame)

		this.clockAnimationFrame = requestAnimationFrame(() => {
			this.elementClock!.textContent = formatTimeStampFromSeconds(elapsed)
			this.elementClock!.title = `Bar ${bar}, beat ${bars}, ${barsElapsed} bars elapsed; ${divisionsElapsed} divisions; ${audioCommandQuantity ?? 0} events`
		})
	}

	// IAudioOutput -------------------------------------------

	/**
	 * Show Note On
	 * @param {Number} note
	 */
	noteOn(noteNumber: number, velocity: number) {
		const colour = convertNoteNumberToColour(noteNumber)
		SVGKeyboard.setPlayedNote(noteNumber, true, colour)
		this.noteVisualiser.noteOn(noteNumber, velocity, colour)
		this.noteTimeline.noteOn(noteNumber, velocity, colour)
		// console.info("UI::NoteOn", {noteNumber, velocity, colour})
	}

	/**
	 * Show Note Off
	 * @param {Number} note
	 */
	noteOff(noteNumber: number) {
		SVGKeyboard.setPlayedNote(noteNumber, false)
		this.noteVisualiser.noteOff(noteNumber)
		this.noteTimeline.noteOff(noteNumber)
		// console.info("UI::NoteOff", noteNumber )
	}

	/**
	 * Brute force!
	 */
	allNotesOff() {
		SVGKeyboard.clearPlayedNotes()
		this.noteVisualiser.allNotesOff()
		this.noteTimeline.allNotesOff()
	}

	setMetronomeEnabled(enabled: boolean) {
		const button = document.getElementById("btn-metronome") as HTMLButtonElement | null
		if (!button) {
			return
		}
		button.disabled = false
		button.setAttribute("aria-pressed", String(enabled))
		button.title = enabled ? "Disable metronome" : "Enable metronome"
	}

	whenMetronomeRequestedRun(callback: () => void) {
		document.getElementById("btn-metronome")?.addEventListener(EVENT_CLICK, callback, {
			signal: this.abortController.signal
		})
	}

	/**
	 * Register a callback for when the settings button is clicked
	 */
	whenSettingsRequestedRun(callback: Function) {
		if (this.elementButtonSettings) {
			this.elementButtonSettings.addEventListener(
				EVENT_CLICK,
				() => {
					if (this.elementSettingsDialog) {
						void openModalDialog(this.elementSettingsDialog, {
							returnFocusTo: this.elementButtonSettings
						})
					}
					if (callback) {
						callback()
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/**
	 * Register a callback for when the timer type select changes
	 */
	whenTimerTypeChangesRun(callback: Function) {
		if (this.elementTimerTypeSelect) {
			this.elementTimerTypeSelect.addEventListener(
				EVENT_CHANGE,
				(e) => {
					const timerType = (e.target as HTMLSelectElement).value
					if (callback) {
						callback(timerType)
					}
				},
				{ signal: this.abortController.signal }
			)
		}
	}

	/**
	 * Set the current timer type in the select element
	 */
	setTimerType(timerType: string) {
		if (
			this.elementTimerTypeSelect &&
			this.elementTimerTypeSelect instanceof HTMLSelectElement
		) {
			this.elementTimerTypeSelect.value = timerType
		}
	}

	/**
	 * Render VexFlow score in a modal dialog
	 * @param renderer Function to render VexFlow to container
	 * @param recorder Audio event recorder instance
	 * @param timer Timer instance
	 * @param htmlCreator Function to create downloadable HTML
	 * @param htmlSaver Function to save HTML blob to file system
	 */
	async renderVexFlowModal(
		renderer: (container: HTMLElement, recorder: any, timer: any) => void,
		recorder: any,
		timer: any,
		htmlCreator: (recorder: any, timer: any) => Promise<Blob>,
		htmlSaver: (blob: Blob, filename: string) => void
	) {
		await renderVexFlowScoreModal(
			document,
			(title, message) => this.showInfoDialog(title, message),
			renderer,
			recorder,
			timer,
			htmlCreator,
			htmlSaver
		)
	}

	/**
	 * Clean up
	 */
	destroy() {
		this.noteVisualiser.destroy()
		this.noteTimeline.destroy()
		this.#keyboard?.destroy()
		this.abortController.abort()
	}
}