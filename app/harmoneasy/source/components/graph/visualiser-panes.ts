import { createActionButton } from "audiobus/io/action-button"
import {
	componentBindings,
	hasDeclaredControls,
	renderControls,
	subscribeControlSchema
} from "audiobus/io/component-ui"
import { deviceId } from "audiobus/io/device-definition"
import {
	isVisualiser,
	opensInTab,
	setVisualiserDisplay,
	visualiserDisplay
} from "audiobus/io/output-definitions"
import { EVENT_CONFIGURATION_CHANGED } from "audiobus/events/event-constants"
import { gadgetSwitch } from "audiobus/io/device-controls"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import { EVENT_CLICK } from "audiobus/events/event-constants"
import { element } from "./dom"
import { GUI_PRIORITY, mountDeviceGui } from "./device-gui-views"
import { openNodeSettings, type NodeMenuAction } from "./node-menu"
import { announceLive } from "../../libs/dialog-utils"

/** Canvas visualisers get a workspace tab under this id prefix, so saved layouts can name them. */
const VISUALISER_PREFIX = "visualiser:"

export const visualiserPaneId = (device: object) => `${VISUALISER_PREFIX}${deviceId(device)}`
export const isVisualiserPaneId = (id: string) => id.startsWith(VISUALISER_PREFIX)

export interface VisualiserEntry {
	id: string
	device: any
}

/** Every visualiser output set to open in a tab, once, however many chains share it. */
export function visualiserDevices(manager: IOChainManager): VisualiserEntry[] {
	return manager.devices
		.filter((entry) => entry.direction === "output" && opensInTab(entry.device))
		.map((entry) => ({ id: visualiserPaneId(entry.device), device: entry.device }))
}

const displayListeners = new Set<() => void>()
/** For views that swap between a node's settings and its GUI when the choice changes. */
export function subscribeVisualiserDisplay(listener: () => void): () => void {
	displayListeners.add(listener)
	return () => {
		displayListeners.delete(listener)
	}
}

/** Choose where a visualiser opens; the chain announces it so layouts rebuild and the choice is saved. */
export function chooseVisualiserDisplay(
	chain: EventTarget,
	device: object,
	display: "tab" | "graph"
): void {
	setVisualiserDisplay(device, display)
	for (const listener of [...displayListeners]) {
		listener()
	}
	chain.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
}

/** Node ☰ menu entry for a visualiser, opening a dialog with the "own tab" switch. */
export function visualiserMenuAction(chain: EventTarget, device: any): NodeMenuAction | undefined {
	if (!isVisualiser(device)) {
		return undefined
	}
	const inTab = visualiserDisplay(device) === "tab"
	return {
		label: `Visualiser: ${inTab ? "In tab" : "In graph"}`,
		icon: "Visualiser",
		run() {
			const setting = gadgetSwitch(
				"Show in its own tab",
				visualiserDisplay(device) === "tab",
				(next) => {
					chooseVisualiserDisplay(chain, device, next ? "tab" : "graph")
					announceLive(
						`${device.name} now shows in ${next ? "its own tab" : "the graph"}.`
					)
				}
			)
			openNodeSettings(`${device.name}: display`, setting.host)
		}
	}
}

let showHandler: ((device: object) => void) | undefined
/** The workspace that owns the visualiser tabs registers here; returns how to unregister. */
export function onShowVisualiser(handler: (device: object) => void): () => void {
	showHandler = handler
	return () => {
		if (showHandler === handler) {
			showHandler = undefined
		}
	}
}
export const canShowVisualiser = () => showHandler !== undefined
export function showVisualiser(device: object): void {
	showHandler?.(device)
}

/**
 * The pane that shows one visualiser's GUI. The GUI is mounted only while the pane is
 * visible, so a tab that is not on screen stops rendering.
 */
export function createVisualiserPane(device: any, id: string) {
	const pane = element("section", "visualiser-pane")
	pane.id = `visualiser-pane-${id}`
	pane.tabIndex = -1
	pane.setAttribute("role", "tabpanel")
	const host = element("div", "visualiser-pane-host")
	pane.append(host)
	let release: (() => void) | undefined
	return {
		element: pane,
		setVisible(visible: boolean) {
			if (visible && !release) {
				release = mountDeviceGui(device, host, GUI_PRIORITY.tab)
			} else if (!visible && release) {
				release()
				release = undefined
			}
		},
		get mounted() {
			return release !== undefined
		},
		destroy() {
			release?.()
			release = undefined
			pane.remove()
		}
	}
}

/**
 * What a graph node shows in place of a canvas visualiser: its generated settings, if it
 * declares any, and a way to reach the visualiser in its tab. It never builds the device GUI.
 */
export function mountVisualiserSettings(device: any, host: HTMLElement): () => void {
	const note = element("p", "visualiser-settings-note", "The visualiser is shown in its own tab.")
	const show = createActionButton("Show visualiser")
	show.host.classList.add("visualiser-settings-show")
	const open = () => showVisualiser(device)
	show.button.addEventListener(EVENT_CLICK, open)
	show.button.disabled = !canShowVisualiser()
	const controls = element("div", "visualiser-settings-controls")
	host.replaceChildren(note, show.host, controls)
	let rendered: ReturnType<typeof renderControls> | undefined
	let generation = 0
	const refresh = async () => {
		const version = ++generation
		try {
			const bindings = await componentBindings(device, "generated")
			if (version !== generation) {
				return
			}
			rendered?.destroy()
			rendered = undefined
			if (bindings.length) {
				rendered = renderControls(bindings)
				controls.replaceChildren(rendered.element)
				note.hidden = true
			}
		} catch (error) {
			console.warn("Visualiser settings unavailable", error)
		}
	}
	// A device without declared controls would build its canvas GUI just to be inspected.
	const unsubscribe = hasDeclaredControls(device)
		? (void refresh(), subscribeControlSchema(device, () => void refresh()))
		: undefined
	return () => {
		generation++
		unsubscribe?.()
		show.button.removeEventListener(EVENT_CLICK, open)
		rendered?.destroy()
		host.replaceChildren()
	}
}