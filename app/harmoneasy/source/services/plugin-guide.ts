import { EVENT_ADD_DAW_LINK, EVENT_CLICK } from "audiobus/events/event-constants"
import { closeDialog, isDialogOpen, openDialog } from "control-surface/dialog"

/** Rebuilt from main by .github/workflows/harmony-plugin.yml. */
export const PLUGIN_DOWNLOAD_URL =
	"https://github.com/designerzen/harmoneasy/releases/download/harmony-plugin/Harmoneasy-Harmony-Windows-VST3.zip"

export function createPluginGuide(root: Document) {
	const dialog = root.querySelector<HTMLElement>("#plugin-dialog")!
	const connect = root.querySelector<HTMLButtonElement>("#plugin-open-daw")!
	const hint = root.querySelector<HTMLElement>("#plugin-open-daw-hint")!
	const open = () => {
		const started = Boolean(root.querySelector(".btn-session-key"))
		connect.disabled = !started
		hint.hidden = started
		openDialog(dialog)
	}
	connect.addEventListener(EVENT_CLICK, () => {
		closeDialog(dialog)
		root.dispatchEvent(new Event(EVENT_ADD_DAW_LINK))
	})
	root.querySelectorAll<HTMLButtonElement>("[data-plugin-guide]").forEach((button) => {
		button.addEventListener(EVENT_CLICK, () => {
			// About links here too; the start dialog it is also reachable from stays open beneath.
			const about = root.getElementById("about-dialog")
			if (about && isDialogOpen(about)) {
				closeDialog(about)
			}
			open()
		})
	})
	return { open }
}