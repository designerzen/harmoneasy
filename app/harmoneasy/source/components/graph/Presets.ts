import {
	closeDialog,
	createDialogGadget,
	dialogCloser,
	isDialogOpen,
	openDialog
} from "control-surface/dialog"
import type IOChain from "audiobus/io/IO-chain"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import { readPresets, savePreset } from "./saved-presets"
import { element, button } from "./dom"

export function createPresets(chain: IOChain, _manager: IOChainManager) {
	const host = element("div", "presets")
	const status = element("span")
	status.setAttribute("role", "status")
	status.setAttribute("aria-live", "polite")
	const showStatus = (text: string) => {
		status.textContent = text
	}
	const {
		host: dialog,
		content,
		addActions
	} = createDialogGadget({
		title: "Save as a preset",
		className: "save-preset-dialog",
		closeOnOutsidePress: false
	})
	const form = element("form", "save-preset")
	form.id = `save-preset-${crypto.randomUUID()}`
	const name = element("input")
	name.required = true
	name.maxLength = 80
	const label = element("label", "", "Preset name")
	label.append(name)
	const message = element("p")
	message.setAttribute("role", "alert")
	message.setAttribute("aria-live", "assertive")
	const save = element("button", "primary", "Save")
	save.type = "submit"
	save.setAttribute("form", form.id)
	let overwriteId: string | undefined
	const close = () => closeDialog(dialog)
	const rename = button("Rename", () => {
		overwriteId = undefined
		message.textContent = ""
		save.textContent = "Save"
		rename.hidden = true
		name.readOnly = false
		name.focus()
		name.select()
	})
	rename.hidden = true
	addActions(save, rename, dialogCloser("Cancel"))
	form.append(label, message)
	form.onsubmit = (event) => {
		event.preventDefault()
		try {
			if (!overwriteId) {
				const duplicate = readPresets().find(
					(item) => item.name.toLowerCase() === name.value.trim().toLowerCase()
				)
				if (duplicate) {
					overwriteId = duplicate.id
					message.textContent = `A preset named “${duplicate.name}” already exists. Overwrite it with this chain, or rename your new preset.`
					save.textContent = "Overwrite"
					rename.hidden = false
					name.readOnly = true
					rename.focus()
					return
				}
			}
			savePreset(chain, name.value, overwriteId)
			close()
			showStatus("Preset saved")
		} catch (error) {
			message.textContent = error instanceof Error ? error.message : String(error)
		}
	}
	content.append(form)
	document.body.append(dialog)
	host.append(status)
	return {
		element: host,
		openSave() {
			name.value = chain.options.name ?? ""
			name.readOnly = false
			overwriteId = undefined
			message.textContent = ""
			rename.hidden = true
			save.textContent = "Save"
			showStatus("")
			openDialog(dialog, name)
		},
		destroy() {
			if (isDialogOpen(dialog)) {
				close()
			}
			dialog.remove()
			host.remove()
		}
	}
}