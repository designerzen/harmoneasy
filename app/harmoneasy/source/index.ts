import "./assets/style/index.scss"
import "./assets/style/harmony.scss"
import "./assets/style/player.scss"
import { adoptUrlPin, playerMode } from "./services/player-mode"
import { createPlayerStart, screenPlayerPreset } from "./services/player-start"

// Polyfills : https://github.com/webrtc/adapter
import "webrtc-adapter"

import { DEFAULT_OPTIONS } from "./options.ts"
import State from "./libs/state.ts"
import { getLocationSettings } from "./libs/location"

// Front End
import UI from "./ui.ts"
import {
	loadCheckboxGadget,
	loadInputGadget,
	loadPopoverGadget,
	loadSelectGadget,
	loadSliderGadget
} from "audiobus/io/device-controls"
import { createAboutDialog } from "./services/about-dialog"
import { createSessionOverflow } from "./services/session-overflow"
import { createAppMenu } from "./services/app-menu"
import { loadMenuBarGadget } from "./libs/gadget-controls"
import { createPluginGuide } from "./services/plugin-guide"
import { createCommandPalette } from "./services/command-palette"
import { registerInterfaceCommands } from "./services/interface-commands"
import { registerApplicationCommands } from "./services/application-commands"
import { registerWebMcpBridge } from "./services/webmcp-bridge"
import { connectStandaloneMcp } from "./services/standalone-mcp"
import { createRemoteControlButton } from "./services/remote-control-window"
import { createAppFullscreen } from "./services/app-fullscreen"
import { createThemeControls } from "./services/theme"
import {
	applySensoryPreset,
	createAccessibilityControls,
	extractAccessibilityPreferences,
	type SensoryPresetId
} from "./services/accessibility"
import { createCalibrationDialog } from "./services/access-calibration-dialog"
import { readAccessProfileFromUrl, type AccessProfile } from "./services/access-profile"
import { createFocusStage } from "./services/focus-stage"
import { installMotorStabilizer } from "./services/motor-stabilizer"
import { setStartPresetPage } from "./services/start-preset-page"
import { recordPresetPlay } from "./services/preset-usage"
import { createEmptySetup } from "./services/empty-setup"
import { warmUp } from "./services/start-warmup"
import { loadMutopiaPresets } from "./components/graph/mutopia-presets"
import { nextPaint, setButtonBusy, showLoadingVeil } from "./libs/loader"
import { applySetup } from "./components/graph/saved-presets"
import type { PresetSetup } from "audiobus/io/preset-library"
import { createNetronomeLink } from "./services/netronome-link"
import { mountTimingSettings } from "./services/timing-settings"
import { readRoomUrl } from "./services/room-url"
import { loadPresetPage, presetWorkspace } from "./services/preset-page"
import { PLAY_REDIRECT_KEY, playRoute, playUrl } from "./services/play-page"
import { restorePartsUrl, createPartsUrl } from "./services/parts-url"
import { createMidiControlPanel } from "./services/midi-control-panel"
import { startKnownMidiInputs } from "audiobus/hardware/midi-devices/known-midi-inputs"
import { showMidiDeviceDisconnected } from "./services/midi-device-errors"
import { chooseChainsForMidiDevice } from "./services/midi-device-connected-dialog"
import { createMidiDevicesDialog } from "./services/midi-devices-dialog"
import { createMidiDeviceChains } from "./services/midi-device-chains"
import { linkLyricsToVoices } from "./services/lyrics-voices"
import { createMixer } from "./services/mixer"
import { createWorkspacePersistence } from "./services/workspace-persistence"
import { configureAudiobus } from "./audiobus-host"
import { createRecordingControls } from "./services/recording-dialog"
import { createMusicalFeatureControls } from "./services/musical-feature-controls"
import { closeDialog, loadDialogGadget, openDialog } from "control-surface/dialog"
import {
	EVENT_CLICK,
	EVENT_PAGE_HIDE,
	EVENT_VISIBILITY_CHANGE,
	EVENT_SUBMIT,
	EVENT_TEMPO_CHANGED,
	EVENT_TRANSPORT_CHANGED
} from "audiobus/events/event-constants"
import { createClockSourceControls } from "./services/clock-source-controls"
import { createClockOutputControls } from "./services/clock-output-controls"
import type { ClockOutput } from "./services/clock-output"
import { createMediaImporter, groupMedia, type MediaImport } from "./services/media-import"
import { createPermissionPrompt, type PermissionPrompt } from "./services/permission-prompt"
import { wireExportControls } from "./services/export-wiring"
import {
	parseInitialTempo,
	parseInitialVolumePercent,
	wireFrontEndControls
} from "./services/transport-wiring"
import {
	isClockPreference,
	clockDvsInputs,
	type ClockSourceController
} from "./services/clock-source"

// Timing
import { AudioTimer } from "netronome"

// Audio
import AudioBus from "./audio.ts"
import "audiobus/models/audio-event.ts"
import AudioEventRecorder from "audiobus/events/audio-event-recorder.ts"
import IOChainManager from "audiobus/io/IO-chain-manager.ts"
import OutputMetronome from "audiobus/io/outputs/output-metronome.ts"
import { harmonyMetronomeClicks } from "audiobus/timing/harmony-metronome"
import * as Commands from "audiobus/commands/commands"

// IAudioInputs
import { ALL_KEYBOARD_NOTES } from "audiobus/io/inputs/input-onscreen-keyboard.ts"

// Back End
import OPFSStorage, { hasOPFS } from "audiobus/storage/opfs-storage.ts"

connectStandaloneMcp()
configureAudiobus()

createThemeControls(document)
let pendingSensoryPreset: SensoryPresetId | undefined
const accessibilityControls = createAccessibilityControls(document, {
	onSensoryPreset: async (preset) => {
		if (ioManager) {
			const result = await applySensoryPreset(ioManager, preset, accessibilityControls)
			return result.summary
		}
		pendingSensoryPreset = preset
		return preset === "low-vision"
			? "Low-vision preset applied. Speech & description outputs will attach when you start."
			: "Deaf & tactile preset applied. Notation & haptic outputs will attach when you start."
	}
})
let pendingAccessProfile: AccessProfile | undefined = readAccessProfileFromUrl(window.location.href)
if (pendingAccessProfile) {
	accessibilityControls.update(extractAccessibilityPreferences(pendingAccessProfile))
}
createAboutDialog(document)
createPluginGuide(document)
createAppMenu(document)
void loadMenuBarGadget()
// A PIN in the link moves to this device, then leaves the address bar.
void adoptUrlPin()
const webMcpBridge = registerWebMcpBridge()
if (!playerMode().player) {
	createCommandPalette(document)
	registerInterfaceCommands(document)
	webMcpBridge.sync()
}
createRemoteControlButton(document)
createAppFullscreen(document)

const storage = hasOPFS() ? new OPFSStorage() : null
const recorder: AudioEventRecorder = new AudioEventRecorder("Harmoneasy", { memoryLimit: 20000 })
let recordingReady: Promise<void> = Promise.resolve()
const flushRecording = () => {
	void recorder.flush().catch((error) => console.error("Could not save recording", error))
}
window.addEventListener(EVENT_PAGE_HIDE, flushRecording)
document.addEventListener(EVENT_VISIBILITY_CHANGE, () => {
	if (document.hidden) {
		flushRecording()
	}
})
let timer: any = null
let bus: AudioBus
let state: State
let ui: UI
let ioManager: IOChainManager
let permissionPrompt: PermissionPrompt | undefined
let unlinkLyricsVoices: (() => void) | undefined
let metronome: OutputMetronome | null = null
let metronomeEnabled = false
let netronomeLink: ReturnType<typeof createNetronomeLink> | undefined
let clockSource: ClockSourceController | undefined
let clockOutput: ClockOutput | undefined
let musicalFeatureControls: ReturnType<typeof createMusicalFeatureControls> | undefined
let focusStage: ReturnType<typeof createFocusStage> | undefined

const loadSessionGadgets = () =>
	Promise.all([
		loadSliderGadget(),
		loadSelectGadget(),
		loadCheckboxGadget(),
		loadInputGadget(),
		loadPopoverGadget()
	])
const loadGraph = () => import("./components/transformers-graph")

/**
 * Create the UI and front end.
 */
const initialiseFrontEnd = async (audioBus: AudioBus, initialVolumePercent: number = 100) => {
	// The session bar's popovers, sliders, selects and fields are gadgets in the page, so define them before use.
	await loadSessionGadgets()
	const frontEnd = new UI(ALL_KEYBOARD_NOTES)
	frontEnd.setTempo(timer.BPM)
	frontEnd.setSwing(timer.swing)
	frontEnd.setVolume(initialVolumePercent)
	frontEnd.setMetronomeEnabled(metronomeEnabled)
	createSessionOverflow()

	wireFrontEndControls({
		frontEnd,
		audioBus,
		timer,
		state,
		recorder,
		getIOManager: () => ioManager,
		getNetronomeLink: () => netronomeLink,
		onMetronomeToggle: async () => {
			metronomeEnabled = !metronomeEnabled
			frontEnd.setMetronomeEnabled(metronomeEnabled)
			if (!metronomeEnabled) {
				return
			}
			try {
				await bus.audioContext.resume()
				metronome ??= new OutputMetronome(bus.audioContext)
				if (metronomeEnabled && clockSource?.source === "internal") {
					await ioManager.transport("start")
				}
			} catch (error) {
				metronomeEnabled = false
				frontEnd.setMetronomeEnabled(false)
				frontEnd.showError(
					"Metronome unavailable",
					error instanceof Error ? error.message : String(error)
				)
			}
		}
	})

	wireExportControls({
		frontEnd,
		audioBus,
		recorder,
		getTimer: () => timer,
		getIOManager: () => ioManager
	})

	let importMedia: ReturnType<typeof createMediaImporter> | undefined
	let importQueue = Promise.resolve()
	const loadOne = ({ media, audio, lyrics }: MediaImport) => {
		importQueue = importQueue.then(async () => {
			try {
				frontEnd.showExportOverlay(
					`Loading ${typeof media === "string" ? "WAM plugin" : media.name}…`,
					"Importing…"
				)
				if (!ioManager) {
					throw new Error(
						"Audio is still starting. Try dropping the file again in a moment."
					)
				}
				importMedia ??= createMediaImporter(
					ioManager,
					undefined,
					{
						get: () => timer.BPM,
						canSet: () =>
							clockSource?.source === "internal" && !netronomeLink?.isFollower,
						set: (bpm) => {
							timer.BPM = bpm
							frontEnd.setTempo(bpm)
							state.set("tempo", bpm)
							netronomeLink?.tempoChanged()
						}
					},
					(message) => frontEnd.setExportOverlayText(message)
				)
				await importMedia(media, audio, lyrics)
			} catch (error) {
				frontEnd.showError(
					"Failed to load media",
					error instanceof Error ? error.message : String(error)
				)
			} finally {
				frontEnd.hideExportOverlay()
			}
		})
	}
	// Files chosen or dropped together arrive one call after another
	const received: (File | string)[] = []
	const loadMedia = (media: File | string) => {
		if (received.push(media) === 1) {
			queueMicrotask(() => groupMedia(received.splice(0)).forEach(loadOne))
		}
	}
	frontEnd.whenFileImportRequestedRun(loadMedia)
	frontEnd.whenMediaDroppedRun(loadMedia)

	return frontEnd
}

/**
 * Connect the parts of our application and watches for
 * any events to alter behaviour
 *
 * @param onEveryTimingTick
 * @returns
 */
const initialiseApplication = async (
	onEveryTimingTick: Function,
	autoConnect: boolean = false,
	startupSetup?: PresetSetup
) => {
	const roomInvitation = readRoomUrl(window.location.href)
	const hasWorkspaceBookmark = new URLSearchParams(window.location.hash.slice(1)).has(
		"harmoneasy-state"
	)

	// Get state from session and URL & update GUI
	const elementMain = document.querySelector("main")
	state = State.getInstance(elementMain)
	state.addEventListener((event?: string) => {
		const bookmark = state.asURI
		console.info(bookmark, "State Changed", { event, bookmark })
		// update onscreen QR code
	})
	state.loadFromLocation(DEFAULT_OPTIONS)
	const roomSetup = hasWorkspaceBookmark && state.get("io") ? undefined : roomInvitation.setup
	const hasSavedWorkspace = hasWorkspaceBookmark && Boolean(state.get("io"))
	const pageResult = await presetPageResult
	if (pageResult.error && !startupSetup && !roomSetup && !hasSavedWorkspace) {
		throw pageResult.error
	}
	let pageSetup =
		!startupSetup && !roomSetup && (!hasSavedWorkspace || playerMode().player)
			? pageResult.preset
			: undefined
	if (pageSetup && playOnScreen) {
		pageSetup = screenPlayerPreset(pageSetup)
	}
	const presetClock = startupSetup?.clock ?? pageSetup?.clock
	if (presetClock) {
		state.set("tempo", presetClock.bpm)
		state.set("swing", presetClock.swing)
		state.set("divisions", presetClock.divisions)
		state.set("bars", presetClock.bars)
	}
	if (pageSetup) {
		state.set("midiControls", JSON.stringify(pageSetup.midiControls))
	}
	if (roomSetup) {
		state.set("tempo", roomSetup.bpm)
		state.set("swing", roomSetup.swing)
	}
	state.updateLocation()

	// Volume initialization (needed before UI setup)
	const initialVolumePercent: number = parseInitialVolumePercent(state.get("volume"), 50)
	const initialVolume: number = Math.max(0, Math.min(1, initialVolumePercent / 100))

	bus ??= new AudioBus(initialVolume)
	bus.volume = initialVolume
	await bus.loaded

	timer = new AudioTimer(bus.audioContext, bus.hasAudioWorklets)
	await timer.loaded
	await recordingReady
	if (roomSetup) {
		timer.setPPQ(roomSetup.divisions)
		timer.bars = roomSetup.bars
	} else {
		timer.setPPQ(Number(state.get("divisions") ?? timer.divisions))
		timer.bars = Number(state.get("bars") ?? timer.bars)
	}

	ui = await initialiseFrontEnd(bus, initialVolumePercent)

	// IO Chain Manager Setup -----
	ioManager = new IOChainManager({
		timer,
		outputMixer: bus.mixer,
		audioContext: bus.audioContext,
		autoConnect,
		externalDevices: { ui }
	})
	createMixer(ioManager, bus.output)
	permissionPrompt?.destroy()
	permissionPrompt = createPermissionPrompt(ioManager)
	unlinkLyricsVoices?.()
	unlinkLyricsVoices = linkLyricsToVoices(ioManager)
	installMotorStabilizer(ioManager, () => {
		const prefs = accessibilityControls.getPreferences()
		return {
			enabled: prefs.stabilizerEnabled,
			debounceMs: prefs.debounceMs,
			holdThresholdMs: prefs.holdThresholdMs,
			minDurationMs: prefs.minDurationMs
		}
	})
	focusStage = createFocusStage({
		manager: ioManager,
		doc: document,
		accessibility: accessibilityControls,
		audioContext: bus.audioContext,
		outputNode: bus.output,
		getNow: () => timer.now,
		onCalibrate: () => calibrationDialog.open()
	})
	if (pendingAccessProfile) {
		focusStage.applyProfile(pendingAccessProfile)
	}
	const audioRecording = createRecordingControls(
		bus.audioContext,
		bus.output,
		document,
		ioManager,
		{
			get: () => timer.BPM,
			canSet: () => clockSource?.source === "internal" && !netronomeLink?.isFollower,
			set: (bpm) => {
				timer.BPM = bpm
				ui.setTempo(bpm)
				state.set("tempo", bpm)
				netronomeLink?.tempoChanged()
			}
		}
	)
	// The timeline's cut in and end point trim the saved take.
	ui.noteTimeline.onCuts = (cuts) => audioRecording.setCuts(cuts)

	const transportError = (error: unknown) => {
		console.error("Shared MIDI transport failed", error)
		ui.setPlaying(ioManager.transportRunning)
		ui.showError("Transport failed", error instanceof Error ? error.message : String(error))
	}
	ioManager.addEventListener(EVENT_TRANSPORT_CHANGED, () => {
		ui.setPlaying(ioManager.transportRunning)
		if (!ioManager.transportRunning) {
			void recorder.flush().catch(transportError)
		}
		netronomeLink?.transportChanged()
	})
	ioManager.transportHandler = (type) => {
		void ioManager.handleTransportCommand(type).catch(transportError)
	}
	ui.whenTransportRequestedRun((action) => {
		void ioManager
			.transport(action)
			.then(() => {
				if (action === "reset") {
					ui.resetClock()
				}
			})
			.catch(transportError)
	})

	// Check if there are saved IO configurations in state
	const savedIOState = state.get("io") as string | null
	if (roomSetup) {
		await ioManager.restoreWorkspace(roomSetup.workspace)
		state.set("io", ioManager.exportWorkspace())
	} else if (startupSetup) {
		await applySetup(ioManager, startupSetup)
		state.set("io", ioManager.exportWorkspace())
	} else if (pageSetup) {
		await ioManager.restoreWorkspace(presetWorkspace(pageSetup))
		if (pageSetup.catalogue?.id) {
			recordPresetPlay(pageSetup.catalogue.id)
		}
		state.set("io", ioManager.exportWorkspace())
	} else if (savedIOState) {
		try {
			await ioManager.restoreWorkspace(savedIOState)
		} catch (error) {
			console.error("Failed to restore IO workspace:", error)
			await ioManager.createDefaultChain([], [ui])
		}
	} else {
		await ioManager.createDefaultChain([], [ui])
	}

	// Listen to every chain, including chains created after startup.
	ioManager.addEventListener(Commands.INPUT_EVENT, (event) => {
		const inputEvent = event as CustomEvent
		const { chain, command } = inputEvent.detail
		switch (command.type) {
			case Commands.TEMPO_TAP:
				ui.setTempo(timer.BPM)
				state.set("tempo", timer.BPM)
				break

			case Commands.TEMPO_INCREASE:
				ui.setTempo(timer.BPM)
				state.set("tempo", timer.BPM)
				break

			case Commands.TEMPO_DECREASE:
				ui.setTempo(timer.BPM)
				state.set("tempo", timer.BPM)
				break

			case Commands.PITCH_BEND:
				break

			case Commands.NOTE_ON:
				if (!chain.isQuantised && clockSource?.source === "internal") {
					timer.retrigger()
				}
				break

			case Commands.NOTE_OFF:
				if (!chain.isQuantised && clockSource?.source === "internal") {
					timer.retrigger()
				}
				break
		}
	})

	createWorkspacePersistence(ioManager, state)

	const { createGraph } = await loadGraph()
	createMidiDevicesDialog(document, createMidiDeviceChains(ioManager))
	const midiControls = createMidiControlPanel(
		ioManager,
		state.get("midiControls") as string | undefined,
		(serialized) => state.set("midiControls", serialized)
	)
	void startKnownMidiInputs(ioManager, {
		onDeviceDisconnected: (loss) => showMidiDeviceDisconnected(ui, loss),
		onDeviceConnected: (device) => chooseChainsForMidiDevice(ioManager, device)
	}).catch((error) => console.warn("MIDI instrument discovery unavailable", error))

	// start the clock going
	timer.BPM = parseInitialTempo(state.get("tempo"), 99)
	ui.setTempo(timer.BPM)
	const savedSwing = Number(state.get("swing") ?? 0)
	timer.swing = Number.isFinite(savedSwing) ? savedSwing : 0
	ui.setSwing(timer.swing)
	timer.setCallback(onEveryTimingTick)
	// Older versions saved "internal" for everyone, so only their other choices are kept
	const legacyClockSource = state.get("clockSource")
	const savedClockSource =
		state.get("clockMode") ?? (legacyClockSource === "internal" ? "auto" : legacyClockSource)
	const savedClockDevice = state.get("clockMidiDevice")
	const incomingRoom = new URLSearchParams(window.location.hash.slice(1)).has("sync-bundle")
	const initialClockSource = incomingRoom
		? "shared"
		: roomInvitation.roomId || roomInvitation.setup
			? "auto"
			: isClockPreference(savedClockSource)
				? savedClockSource
				: "auto"
	netronomeLink = createNetronomeLink(timer, () => ioManager.transportRunning, {
		manager: ioManager,
		roomId: roomInvitation.roomId,
		getAccessProfile: () => ({
			...accessibilityControls.getPreferences(),
			...focusStage?.getStageConfig()
		}),
		onConductorChanged: (conductor) => clockSource?.adoptRoomRole(conductor),
		onLeaveRequested: () => clockSource?.leaveRoom() ?? Promise.resolve(),
		source: initialClockSource === "auto" ? "internal" : initialClockSource,
		autoStart: false,
		onSharedRequested: () => clockSource?.setSource("shared", false) ?? Promise.resolve()
	})
	clockSource = createClockSourceControls(
		timer,
		ioManager,
		netronomeLink,
		(settings) => {
			for (const [key, value] of [
				["clockMode", settings.source],
				["clockMidiDevice", settings.device],
				["clockMidiDeviceName", settings.deviceName],
				["clockFollowTransport", settings.followTransport],
				["clockKeepPlaying", settings.keepPlaying]
			] as const) {
				if (state.get(key) !== value) {
					state.set(key, value)
				}
			}
		},
		() => ui.setPlaying(ioManager.transportRunning),
		async (enabled) => {
			await musicalFeatureControls?.followMicrophone(enabled)
		},
		(bpm) => state.set("dvsReferenceBpm", bpm),
		(enabled) => state.set("dvsRestartOnStart", enabled)
	)
	const savedDvsRestart = state.get("dvsRestartOnStart")
	clockSource.dvsRestartOnStart = savedDvsRestart === true || savedDvsRestart === "true"
	const savedDvsBpm = Number(state.get("dvsReferenceBpm"))
	if (Number.isFinite(savedDvsBpm) && savedDvsBpm > 0) {
		clockSource.setDvsReferenceBPM(savedDvsBpm)
	}
	// Before clockMode the device was picked by the app, so it only counts as a choice for MIDI
	if (state.get("clockMode") != null || legacyClockSource === "midi") {
		clockSource.pinnedDevice = String(savedClockDevice ?? "")
		clockSource.pinnedDeviceName = String(state.get("clockMidiDeviceName") ?? "")
	}
	clockSource.followTransport = String(state.get("clockFollowTransport") ?? true) !== "false"
	clockSource.keepPlaying = String(state.get("clockKeepPlaying") ?? true) !== "false"
	clockOutput = createClockOutputControls(
		ioManager,
		clockSource,
		{
			device: String(state.get("clockOutputDevice") ?? ""),
			deviceName: String(state.get("clockOutputDeviceName") ?? "")
		},
		(device, deviceName) => {
			state.set("clockOutputDevice", device)
			state.set("clockOutputDeviceName", deviceName)
		}
	)
	ioManager.addEventListener(EVENT_TEMPO_CHANGED, () => {
		if (clockSource?.source === "midi") {
			ui.setTempo(timer.BPM)
		}
	})
	await clockSource.setSource(
		initialClockSource === "dvs" && !clockDvsInputs(ioManager).length
			? "auto"
			: initialClockSource
	)
	await netronomeLink.initialize()
	const removeApplicationCommands = registerApplicationCommands({
		getTransport: () => ({
			bpm: timer.BPM,
			running: ioManager.transportRunning,
			clockSource: clockSource?.source ?? "internal"
		}),
		canSetTempo: () => clockSource?.source === "internal" && !netronomeLink?.isFollower,
		setTempo: (bpm) => {
			timer.BPM = bpm
			ui.setTempo(bpm)
			state.set("tempo", bpm)
			netronomeLink?.tempoChanged()
		},
		transport: async (action) => {
			await ioManager.transport(action)
			ui.setPlaying(ioManager.transportRunning)
		},
		panic: () => {
			netronomeLink?.silence()
			ioManager.chains.forEach((chain) => chain.allNotesOff())
		},
		presets: async () => {
			const { PUBLISHED_PRESETS } = await import("./services/preset-files")
			return PUBLISHED_PRESETS.map(({ preset, page }) => ({
				id: preset.id,
				name: preset.name,
				category: preset.category,
				description: preset.useCase,
				// Loading a preset without a protocol Input ends remote control.
				remote: page.workspace.devices.some(
					(device: { direction?: string; definition?: { type?: string } }) =>
						device.direction === "input" && device.definition?.type === "protocol"
				)
			}))
		},
		loadPreset: async (id) => {
			const { publishedPreset } = await import("./services/preset-files")
			const entry = publishedPreset(id)
			if (!entry) {
				return
			}
			if (clockSource?.source === "internal" && !netronomeLink?.isFollower) {
				timer.BPM = entry.page.clock.bpm
				ui.setTempo(entry.page.clock.bpm)
				state.set("tempo", entry.page.clock.bpm)
				netronomeLink?.tempoChanged()
			}
			await ioManager.restoreWorkspace(presetWorkspace(entry.page))
			state.set("io", ioManager.exportWorkspace())
		},
		getWorkspace: () =>
			JSON.parse(
				JSON.stringify({
					format: "harmoneasy-preset",
					version: 1,
					name: "Current workspace",
					description: "Live Harmoneasy workspace snapshot",
					clock: {
						bpm: timer.BPM,
						swing: timer.swing,
						divisions: timer.divisions,
						bars: timer.bars
					},
					midiControls: {
						enabled: midiControls.enabled,
						bindings: midiControls.bindings
					},
					workspace: ioManager.exportWorkspaceData({ runState: false })
				})
			),
		applySetup: async (page) => {
			if (clockSource?.source === "internal" && !netronomeLink?.isFollower) {
				timer.BPM = page.clock.bpm
				ui.setTempo(page.clock.bpm)
				state.set("tempo", page.clock.bpm)
				netronomeLink?.tempoChanged()
			}
			midiControls.enabled = page.midiControls.enabled
			midiControls.bindings = page.midiControls.bindings
			await ioManager.restoreWorkspace(presetWorkspace(page))
			state.set("io", ioManager.exportWorkspace())
		},
		buildUrl: (options, source) =>
			createPartsUrl(window.location.href, import.meta.env.BASE_URL, options, source)
	})
	webMcpBridge.sync()
	window.addEventListener(EVENT_PAGE_HIDE, (event) => {
		if (!event.persisted) {
			removeApplicationCommands()
			webMcpBridge.destroy()
		}
	})
	ui.setPlaying(ioManager.transportRunning)
	musicalFeatureControls = createMusicalFeatureControls({
		manager: ioManager,
		context: bus.audioContext,
		master: bus.output,
		recorder,
		recording: audioRecording,
		midi: midiControls,
		getBpm: () => timer.BPM,
		getSwing: () => timer.swing,
		getClock: () => ({ divisions: timer.divisions, bars: timer.bars }),
		getNow: () => timer.now,
		beatsPerBar: () => timer.syncOptions.beatsPerBar ?? 4,
		canFollow: () => clockSource?.source === "internal" && !netronomeLink?.isFollower,
		setTempo: (bpm, swing) => {
			timer.BPM = bpm
			ioManager.notifyTempoChanged()
			ui.setTempo(bpm)
			state.set("tempo", bpm)
			if (swing !== undefined) {
				timer.swing = swing
				ui.setSwing(swing)
				state.set("swing", swing)
			}
			netronomeLink?.tempoChanged()
		},
		persistMidi: (value) => state.set("midiControls", value)
	})

	mountTimingSettings({
		manager: ioManager,
		getPPQ: () => timer.ppq,
		canSetPPQ: () => clockSource?.source === "internal" && !netronomeLink?.isFollower,
		setPPQ: (ppq) => {
			timer.setPPQ(ppq)
			state.set("divisions", timer.ppq)
			netronomeLink?.tempoChanged()
		}
	})

	createGraph(
		"graph",
		ioManager,
		Boolean(pageSetup || (startupSetup && startupSetup.id !== "blank")),
		{
			saved: state.get("workspaceLayout"),
			save: (layout) => state.set("workspaceLayout", layout)
		},
		undefined,
		focusStage
	)

	// Update UI - this will check all the inputs according to our state
	state.updateFrontEnd()

	return state
}

/**
 * EVENT:
 * Bar TICK - 24 divisions per quarter note
 * received from Timer.
 * Handles scheduling commands and converting to events
 * @param values
 */
const onTick = (values: Record<string, any>) => {
	ioManager.recordTimerPerformance({
		drift: values.drift,
		lag: values.lag,
		timePassed: values.timePassed,
		expected: values.expected
	})

	const { divisionsElapsed, barsElapsed, bar, bars } = values

	const options = {
		grid: false
	}
	const now = timer.now
	const musicalTiming = ioManager.musicalTiming
	if (clockSource?.source !== "internal" || netronomeLink?.isFollower) {
		ui.setTempo(Math.round(timer.BPM * 100) / 100)
	}
	if (clockSource?.source === "shared" || netronomeLink?.isFollower) {
		ui.setSwing(timer.swing)
	}
	if (clockSource?.source === "shared") {
		ui.setPlaying(ioManager.transportRunning)
	}
	// The timer wraps divisions once per quarter note; its bar counter counts beats.
	if (divisionsElapsed === 0) {
		const beatIndex = barsElapsed * bars + bar
		const signature = musicalTiming.timeSignature
		const beatsPerBar = signature
			? (signature.numerator * 32) / signature.denominator / signature.thirtySecondNotes
			: (timer.syncOptions.beatsPerBar ?? 4)
		focusStage?.pulseBeat(beatIndex, beatsPerBar)
		if (metronomeEnabled && !musicalTiming.timeSignature && !musicalTiming.metronome) {
			metronome?.playBeat(beatIndex, beatsPerBar, values.scheduledContextTimeSeconds)
		}
	}
	if (metronomeEnabled && (musicalTiming.timeSignature || musicalTiming.metronome)) {
		const quarter = barsElapsed * bars + bar + divisionsElapsed / timer.divisions
		for (const click of harmonyMetronomeClicks(
			quarter,
			quarter + 1 / timer.divisions,
			musicalTiming,
			timer.syncOptions.beatsPerBar ?? 4
		)) {
			metronome?.playMusicalClick(
				click.accent,
				click.secondary,
				(values.scheduledContextTimeSeconds ?? bus.audioContext.currentTime) +
					((click.at - quarter) * 60) / timer.BPM
			)
		}
	}
	if (clockOutput?.isOn) {
		const ahead = (values.scheduledContextTimeSeconds ?? 0) - bus.audioContext.currentTime
		clockOutput.tick({
			position: (barsElapsed * bars + bar) * timer.divisions + divisionsElapsed,
			divisions: timer.divisions,
			time: performance.now() + Math.max(0, ahead) * 1000
		})
	}
	musicalFeatureControls?.tick(barsElapsed * bars + bar + divisionsElapsed / timer.divisions)
	const capturedEvents = ioManager.updateTime(now, divisionsElapsed, options)
	if (capturedEvents.length) {
		recorder.addEvents(capturedEvents)
	}
	const ticksPerStep = timer.divisions / 4
	if (divisionsElapsed % ticksPerStep === 0) {
		ioManager.updateClock({
			step: (barsElapsed * bars + bar) * 4 + divisionsElapsed / ticksPerStep,
			bpm: timer.BPM,
			triggerAt: values.scheduledContextTimeSeconds ?? bus.audioContext.currentTime,
			stepDuration: 60 / timer.BPM / 4
		})
	}

	// Loop through all Chains managed by the IOManager and process events
	// ioManager.chains.forEach(chain => {

	//     // Always process the queue, with or without quantisation
	//     const activeCommands: IAudioCommand[] = chain.updateTimeForCommandQueue(now, divisionsElapsed, state)

	//     // Act upon any command that has now been executed
	//     if (activeCommands && activeCommands.length > 0) {
	//         const events: AudioEvent[] = IOChain.convertAudioCommandsToAudioEvents(activeCommands, now)
	//         const allEvents = recorder.addEvents(events)
	//         const triggers = chain.triggerAudioCommandsOnDevice(events)	// send to Outputs!
	//     }
	// })

	ui.updateClock(values, recorder.quantity)
}

/**
 * AudioContext is now available
 * This is the main initialisation routine
 * @param event
 */
// Background data load from any stored sessions
// If we have OPFS backend, initialize and load any previously recorded data
if (storage) {
	recorder.setStorage(storage)
	// Initialize storage and load existing commands on app startup
	recordingReady = storage
		.prepare("harmoneasy-commands.bin")
		.then(async (success) => {
			if (success) {
				// console.info('OPFS storage initialized, loading existing commands...')
				await recorder.loadDataFromStorage()
				// TODO: add timer starts at position from recorder.duration
				// TODO: SET AS LOADED
				// ui.setLoaded()
			} else {
				recorder.setStorage(null)
				console.warn("Failed to initialize OPFS storage")
			}
		})
		.catch((error) => {
			recorder.setStorage(null)
			console.error("Error initializing OPFS storage:", error)
		})
}

// Keep context browsing available until the explicit audio activation gesture.
const startDialog = document.querySelector<HTMLElement>("#start-dialog")!
// The start dialog is painted open by the page itself; this upgrades it into a real modal.
const dialogReady = loadDialogGadget()
let playerStart: ReturnType<typeof createPlayerStart> | undefined
let playOnScreen = false
let startContexts:
	| ReturnType<(typeof import("./services/start-contexts"))["createStartContexts"]>
	| undefined
let startPreset: import("./services/preset-page").PresetPage | undefined
const presetsButton = startDialog.querySelector<HTMLButtonElement>("#show-start-presets")!
const dismissRoomButton = startDialog.querySelector<HTMLButtonElement>("#dismiss-start-room")!
const dismissStartRoom = () => {
	startDialog.querySelector<HTMLElement>("#start-room-context")!.hidden = true
	presetsButton.focus({ preventScroll: true })
}
// Room invitations must be dismissible before the optional preset browser loads.
dismissRoomButton.addEventListener(EVENT_CLICK, dismissStartRoom)
let startContextsMount: Promise<void> | undefined
/** Build the preset browser, hidden, once: ahead of time when idle, or on the first request. */
const mountStartContexts = () =>
	(startContextsMount ??= import("./services/start-contexts")
		.then(({ createStartContexts }) => {
			if (startDialog.inert) {
				startContextsMount = undefined
				return
			}
			startContexts = createStartContexts(startDialog, (setup) =>
				startApplication(
					startDialog.querySelector<HTMLButtonElement>(".preset-apply-button")!,
					setup
				)
			)
			if (startPreset) {
				startContexts.setPresetPage(startPreset)
			}
			dismissRoomButton.removeEventListener(EVENT_CLICK, dismissStartRoom)
			presetsButton.removeEventListener(EVENT_CLICK, loadStartContexts)
		})
		.catch((error) => {
			startContextsMount = undefined
			throw error
		}))
const loadStartContexts = async (event: Event) => {
	event.stopImmediatePropagation()
	presetsButton.disabled = true
	try {
		await mountStartContexts()
		presetsButton.disabled = false
		if (startContexts && !startDialog.inert) {
			presetsButton.click()
		}
	} catch (error) {
		const message = document.getElementById("start-error")!
		message.hidden = false
		message.textContent = String(error)
	} finally {
		presetsButton.disabled = false
	}
}
presetsButton.addEventListener(EVENT_CLICK, loadStartContexts)
try {
	const restored = restorePartsUrl(window.location.href, import.meta.env.BASE_URL)
	if (restored.href !== window.location.href) {
		history.replaceState(history.state, "", restored)
	}
	const play = playRoute(window.location.href, import.meta.env.BASE_URL)
	if (play && new URLSearchParams(window.location.search).has(PLAY_REDIRECT_KEY)) {
		const url = playUrl(play, import.meta.env.BASE_URL, window.location.origin)
		const options = new URLSearchParams(window.location.search)
		options.delete(PLAY_REDIRECT_KEY)
		url.search = options.toString()
		url.hash = window.location.hash
		history.replaceState(history.state, "", url)
	}
} catch {
	// loadPresetPage reports invalid play links in the start dialog.
}
// Name the main action for the workspace this link will actually open.
startDialog.querySelector<HTMLElement>(".btn-continue-session span")!.textContent =
	getLocationSettings(null).io ? "Continue session" : "Start making music"
// Fetch before the audio activation gesture, and retain failures for the start dialog.
const presetPageResult = loadPresetPage(window.location.href, import.meta.env.BASE_URL)
	.then((preset) => {
		playerStart?.setPreset(preset)
		if (preset) {
			startPreset = preset
			setStartPresetPage(startDialog, preset)
			startContexts?.setPresetPage(preset)
		}
		return { preset, error: undefined }
	})
	.catch((error: unknown) => {
		playerStart?.setError()
		const message = document.getElementById("start-error")!
		message.hidden = false
		message.textContent = error instanceof Error ? error.message : "Could not load preset."
		return { preset: undefined, error }
	})
try {
	const invitation = readRoomUrl(window.location.href)
	if (invitation.setup) {
		document.getElementById("start-room-context")!.hidden = false
		document.getElementById("start-room-description")!.textContent = invitation.roomId
			? `This link includes the setup for room “${invitation.roomId}”. Start it, then complete QR/reply pairing to connect to other players.`
			: "This link includes a shared setup. Start it to create a new room with those instruments and chains."
	}
} catch (error) {
	const message = document.getElementById("start-error")!
	message.hidden = false
	message.textContent = error instanceof Error ? error.message : "Invalid room setup link."
}
const applyAccessChoice = (profile: AccessProfile, sensoryPreset: SensoryPresetId | "none") => {
	pendingAccessProfile = profile
	accessibilityControls.update(extractAccessibilityPreferences(profile))
	if (ioManager && sensoryPreset !== "none") {
		void applySensoryPreset(ioManager, sensoryPreset, accessibilityControls)
	} else if (sensoryPreset !== "none") {
		pendingSensoryPreset = sensoryPreset
	}
	if (focusStage) {
		focusStage.applyProfile(profile)
		if (profile.openFocusStage) {
			focusStage.open("pads")
		}
	}
}
const calibrationDialog = createCalibrationDialog({
	doc: document,
	accessibility: accessibilityControls,
	getStageConfig: () => focusStage?.getStageConfig() ?? {},
	baseUrl: import.meta.env.BASE_URL,
	onApply: applyAccessChoice
})
for (const trigger of document.querySelectorAll("#a11y-calibrate, #start-calibrate")) {
	trigger.addEventListener(EVENT_CLICK, () => calibrationDialog.open())
}
const wizardButton = startDialog.querySelector<HTMLButtonElement>("#start-wizard")!
const loadWizard = async (event: Event) => {
	event.stopImmediatePropagation()
	wizardButton.disabled = true
	try {
		const { createSetupWizard } = await import("./services/setup-wizard")
		if (startDialog.inert) {
			return
		}
		createSetupWizard(
			wizardButton,
			(setup) => {
				void startApplication(wizardButton, setup)
			},
			{ onCalibrate: () => calibrationDialog.open(), onAccess: applyAccessChoice }
		)
		wizardButton.removeEventListener(EVENT_CLICK, loadWizard)
		wizardButton.disabled = false
		// Disabling it dropped focus, which the wizard returns here when it closes.
		wizardButton.focus()
		wizardButton.click()
	} catch (error) {
		const message = document.getElementById("start-error")!
		message.hidden = false
		message.textContent = String(error)
	} finally {
		wizardButton.disabled = false
	}
}
wizardButton.addEventListener(EVENT_CLICK, loadWizard)
if (playerMode().player) {
	document.documentElement.dataset.playerLocked = String(playerMode().locked)
	playerStart = createPlayerStart(startDialog, (button, onScreen) => {
		playOnScreen = onScreen
		void startApplication(button)
	})
}
void dialogReady
	.then(() => openDialog(startDialog))
	.then(() =>
		// Fetch what choosing and starting a preset needs while the start screen is being read.
		warmUp(
			[
				...(playerMode().player ? [] : [mountStartContexts]),
				loadGraph,
				loadSessionGadgets,
				...(playerMode().player ? [] : [() => loadMutopiaPresets()])
			],
			() => startDialog.inert
		)
	)
async function startApplication(button: HTMLButtonElement, setup?: PresetSetup) {
	if (startDialog.inert) {
		return
	}
	startDialog.inert = true
	// Start the audio context in the tap gesture, before loading or painting.
	if (playerMode().player) {
		bus ??= new AudioBus(0)
	}
	const buttons = startDialog.querySelectorAll<HTMLButtonElement>(
		'button[type="submit"], .preset-apply-button'
	)
	buttons.forEach((button) => {
		button.disabled = true
	})
	button.textContent = "Starting…"
	setButtonBusy(button, true)
	const errorMessage = startDialog.querySelector<HTMLElement>("#start-error")!
	errorMessage.hidden = true
	// Paint the veil before initialisation blocks the main thread, and keep it
	// until the graph has rendered and the application responds to input.
	const veil = await showLoadingVeil("Starting Harmoneasy…")
	try {
		await initialiseApplication(onTick, false, setup)
		if (playerMode().player && clockSource?.source === "internal") {
			await ioManager.transport("start")
		}
		closeDialog(startDialog)
		startContexts?.destroy()
		presetsButton.removeEventListener(EVENT_CLICK, loadStartContexts)
		wizardButton.removeEventListener(EVENT_CLICK, loadWizard)
		dismissRoomButton.removeEventListener(EVENT_CLICK, dismissStartRoom)
		await nextPaint()
		veil.hide()
		if (pendingSensoryPreset && ioManager) {
			const presetToApply = pendingSensoryPreset
			pendingSensoryPreset = undefined
			void applySensoryPreset(ioManager, presetToApply, accessibilityControls)
		}
		if (pendingAccessProfile?.openFocusStage && focusStage) {
			focusStage.applyProfile(pendingAccessProfile)
			focusStage.open("pads")
		}
		if (playerMode().player) {
			focusStage?.open(playOnScreen ? "pads" : playerMode().view)
		}
	} catch (error) {
		veil.hide()
		setButtonBusy(button, false)
		startDialog.inert = false
		await dialogReady
		openDialog(startDialog)
		console.error("Failed to start application:", error)
		errorMessage.textContent =
			error instanceof Error
				? error.message
				: "Could not start the application. Please reload and try again."
		errorMessage.hidden = false
		button.textContent = "Reload to try again"
		button.disabled = false
		button.onclick = (event) => {
			event.preventDefault()
			window.location.reload()
		}
	}
}

document.querySelector<HTMLFormElement>("#start-form")!.addEventListener(EVENT_SUBMIT, (event) => {
	event.preventDefault()
	const button = event.submitter as HTMLButtonElement | null
	if (!button || button.disabled) {
		return
	}
	if (button.value === "empty") {
		void startApplication(button, createEmptySetup())
	} else {
		void startApplication(button)
	}
})