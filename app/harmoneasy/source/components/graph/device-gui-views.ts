import { deviceId } from "audiobus/io/device-definition"
import { installComponentUi } from "audiobus/io/component-ui"

// A device's createGui commonly returns one cached DOM element. Keep it mounted
// in one view at a time; moving/deleting a chain must not destroy another view.
const views = new WeakMap<
	object,
	{ hosts: Map<HTMLElement, boolean>; gui?: HTMLElement; loading?: Promise<void> }
>()

const FIXED_GUI_SELECTOR = ".webclap-gui, [data-fixed-size], iframe"

/**
 * Returns true when host currently displays a mounted GUI that scales dynamically
 * (excluding empty hosts, placeholder messages, and fixed-size WAM/CLAP/iframe GUIs).
 */
export function isDynamicDeviceGui(host: HTMLElement | null): boolean {
	if (!host || host.childElementCount === 0) {
		return false
	}
	return host.querySelector(FIXED_GUI_SELECTOR) === null
}

/**
 * Show a device's createGui element in host, sharing it with the device's other views.
 * A preferred host (an expanded node, a control surface) takes the GUI from the others.
 */
export function mountDeviceGui(
	device: any,
	host: HTMLElement,
	preferred = false,
	onDynamicChange?: (dynamic: boolean) => void
): () => void {
	installComponentUi(device)
	host.dataset.midiScope = `device:${deviceId(device)}`
	host.dataset.midiLabel = device.name
	if (!device.createGui) {
		onDynamicChange?.(false)
		return () => {}
	}
	let lastDynamic: boolean | undefined
	const reportDynamic = () => {
		const next = isDynamicDeviceGui(host)
		if (next !== lastDynamic) {
			lastDynamic = next
			onDynamicChange?.(next)
		}
	}
	const observer =
		typeof MutationObserver !== "undefined" ? new MutationObserver(reportDynamic) : undefined
	observer?.observe(host, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ["data-fixed-size", "data-dynamic-gui", "class"]
	})
	let view = views.get(device)
	if (!view) {
		views.set(device, (view = { hosts: new Map() }))
	}
	const shared = view
	shared.hosts.set(host, preferred)
	const place = () => {
		const first =
			[...shared.hosts].find(([, isPreferred]) => isPreferred)?.[0] ??
			shared.hosts.keys().next().value
		if (first && shared.gui && shared.gui.parentElement !== first) {
			first.replaceChildren(shared.gui)
		}
		for (const item of shared.hosts.keys()) {
			if (item !== first) {
				item.textContent = "Controls are shown in another view of this device."
			} else if (!shared.gui) {
				item.textContent = ""
			}
		}
		reportDynamic()
	}
	const release = () => {
		if (shared.hosts.size || shared.loading) {
			return
		}
		shared.gui?.remove()
		shared.gui = undefined
		views.delete(device)
		void Promise.resolve()
			.then(() => device.destroyGui?.())
			.catch((error) => {
				console.warn("Device controls cleanup failed", error)
			})
	}
	if (!shared.gui && !shared.loading) {
		shared.loading = Promise.resolve()
			.then(() => device.createGui())
			.then((gui) => {
				shared.gui = gui
				place()
			})
			.catch((error) => {
				host.textContent = `Controls unavailable: ${String(error)}`
				reportDynamic()
			})
			.finally(() => {
				shared.loading = undefined
				release()
			})
	}
	place()
	return () => {
		observer?.disconnect()
		shared.hosts.delete(host)
		host.replaceChildren()
		place()
		queueMicrotask(release)
	}
}