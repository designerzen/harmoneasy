import type IOChainManager from "audiobus/io/IO-chain-manager"
import InputSessionTool from "audiobus/io/inputs/input-session-tool"
import OutputFretboardGuide from "audiobus/io/outputs/output-fretboard-guide"
import { EVENT_HARMONY_CHANGED, EVENT_WORKSPACE_RESTORED } from "audiobus/events/event-constants"
import { mountDawBridge } from "./harmony-daw"
import { mountFlexDataBridge } from "./harmony-flex-data"
import { mountHarmonyFingering } from "./harmony-fingering"
import { mountHarmonyFretboard } from "./harmony-fretboard"
import { mountSessionProgression } from "./harmony-sections"
import { createAudition } from "./session-audition"
import type { SettingStore } from "./gadget-fields"
import { changed } from "audiobus/io/device-controls"

export interface SessionToolOptions {
	manager: IOChainManager
	context: AudioContext
	getBpm(): number
	setTempo(bpm: number): void
}

/** Panel settings kept in the device's options, which are saved with the project. */
function settingsOf(device: InputSessionTool | OutputFretboardGuide): SettingStore {
	return {
		read: (key) => device.options.settings?.[key],
		write(key, value) {
			device.options.settings = { ...device.options.settings, [key]: value }
			changed(device)
		}
	}
}

/** Give a harmony device its tools. Returns a release function, or undefined for other devices. */
export function bindSessionTool(
	device: object,
	{ manager, context, getBpm, setTempo }: SessionToolOptions
): (() => void) | undefined {
	if (device instanceof InputSessionTool) {
		device.bindTools((host, status) => {
			if (device.tool === "daw-harmony") {
				return mountDawBridge(host, manager, getBpm, setTempo, settingsOf(device))
			}
			if (device.tool === "flex-data-harmony") {
				return mountFlexDataBridge(host, manager, getBpm, setTempo, settingsOf(device))
			}
			return mountSessionProgression(
				host,
				manager,
				() =>
					manager.entries
						.filter(([, chain]) => chain.inputs.includes(device))
						.map(([id]) => id),
				status
			)
		})
		return () => device.releaseTools()
	}
	if (device instanceof OutputFretboardGuide) {
		device.bindTools((host, status) => {
			const abort = new AbortController()
			const audition = createAudition(context, () =>
				manager.chains.find((chain) => chain.outputs.includes(device))
			)
			const fretboard = mountHarmonyFretboard(
				host,
				manager,
				audition.play,
				status,
				settingsOf(device)
			)
			const fingering = mountHarmonyFingering(
				host,
				manager,
				audition.play,
				status,
				settingsOf(device)
			)
			const refresh = () => {
				fretboard.refresh()
				fingering.refresh()
			}
			for (const event of [EVENT_HARMONY_CHANGED, EVENT_WORKSPACE_RESTORED]) {
				manager.addEventListener(event, refresh, { signal: abort.signal })
			}
			refresh()
			return {
				destroy() {
					abort.abort()
					audition.destroy()
				}
			}
		})
		return () => device.releaseTools()
	}
}