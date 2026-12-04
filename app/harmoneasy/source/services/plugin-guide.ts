import { EVENT_ADD_DAW_LINK, EVENT_CLICK } from "audiobus/events/event-constants"

/** Rebuilt from main by .github/workflows/harmony-plugin.yml. */
export const PLUGIN_DOWNLOAD_URL =
	"https://github.com/designerzen/harmoneasy/releases/download/harmony-plugin/Harmoneasy-Harmony-Windows-VST3.zip"

export function createPluginGuide(root: Document) {
	const dialog = root.querySelector<HTMLDialogElement>("#plugin-dialog")!
	const connect = root.querySelector<HTMLButtonElement>("#plugin-open-daw")!
	const hint = root.querySelector<HTMLElement>("#plugin-open-daw-hint")!
	const open = () => {
		const started = Boolean(root.querySelector(".btn-session-key"))
		connect.disabled = !started
		hint.hidden = started
		if (!dialog.open) {
			dialog.showModal()
		}
	}
	connect.addEventListener(EVENT_CLICK, () => {
		dialog.close()
		root.dispatchEvent(new Event(EVENT_ADD_DAW_LINK))
	})
	root.querySelectorAll<HTMLButtonElement>("[data-plugin-guide]").forEach((button) => {
		button.addEventListener(EVENT_CLICK, () => {
			button.closest("dialog")?.close()
			open()
		})
	})
	return { open }
}