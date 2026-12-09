import { EVENT_CLOSE, EVENT_KEY_DOWN } from "audiobus/events/event-constants"
import { captureFocusReturn } from "../../libs/dialog-utils"
import { createDevicePicker } from "./DevicePicker"
import { createTransformerPicker } from "./Transformers"
import type AbstractInput from "audiobus/io/inputs/abstract-input"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import type { Transformer } from "audiobus/io/transformers/abstract-transformer"
import type { ChainUIContext } from "./chain-ui-context"
import { element, type NativeView } from "./dom"
import { createPickerHeader } from "./picker-header"

function createPickerDialog(
	title: string,
	className: string,
	cancelLabel: string,
	onClose: () => void,
	createPicker: (
		slots: { header: HTMLElement; titleBar: HTMLElement; footer: HTMLElement },
		close: () => void
	) => NativeView
) {
	const restoreFocus = captureFocusReturn()
	const dialog = element("dialog", `${className} nodrag nopan nowheel`)
	dialog.setAttribute("aria-label", title)
	dialog.setAttribute("closedby", "any")
	const { header, titleBar } = createPickerHeader(title)
	const content = element("div", "dialog-content")
	// Trying a choice shows its play and add bar here, pinned below the list.
	const footer = element("footer", "picker-footer")
	const picker = createPicker({ header, titleBar, footer }, () => dialog.close())
	content.append(picker.element)
	const form = element("form")
	form.method = "dialog"
	const cancel = element("button", "btn-close")
	cancel.type = "submit"
	cancel.title = "Cancel"
	cancel.setAttribute("aria-label", cancelLabel)
	form.append(cancel)
	dialog.append(header, content, footer, form)
	const stopPropagation = (event: Event) => event.stopPropagation()
	dialog.addEventListener(EVENT_KEY_DOWN, stopPropagation)
	let destroyed = false
	const destroy = () => {
		if (destroyed) {
			return
		}
		destroyed = true
		dialog.removeEventListener(EVENT_CLOSE, closed)
		dialog.removeEventListener(EVENT_KEY_DOWN, stopPropagation)
		picker.destroy()
		dialog.remove()
	}
	const closed = () => {
		destroy()
		restoreFocus()
		onClose()
	}
	dialog.addEventListener(EVENT_CLOSE, closed)
	document.body.append(dialog)
	dialog.showModal()
	return { element: dialog, destroy }
}
export function createDeviceDialog(
	context: ChainUIContext,
	{
		direction,
		replacing,
		audioProcessorsOnly = direction === "output" &&
			Boolean(replacing && "audioInput" in replacing && replacing.audioInput),
		onClose
	}: {
		direction: "input" | "output"
		audioProcessorsOnly?: boolean
		replacing?: AbstractInput | IAudioOutput
		onClose: () => void
	}
) {
	const deviceLabel = audioProcessorsOnly ? "effect" : direction
	return createPickerDialog(
		`${replacing ? "Swap" : "Add new"} ${deviceLabel}`,
		`add-${direction}-dialog`,
		`Cancel ${replacing ? "swapping" : "adding"} ${deviceLabel}`,
		onClose,
		(slots, close) =>
			createDevicePicker(context, {
				direction,
				replacing,
				audioProcessorsOnly,
				dialog: true,
				...slots,
				onAdded: close
			})
	)
}
export function createTransformerDialog(
	context: ChainUIContext,
	{ replacing, onClose }: { replacing?: Transformer<any>; onClose: () => void }
) {
	return createPickerDialog(
		replacing ? "Swap transformer" : "Add new transformer",
		"add-transformer-dialog",
		`Cancel ${replacing ? "swapping" : "adding"} transformer`,
		onClose,
		(slots, close) =>
			createTransformerPicker(context, { dialog: true, replacing, ...slots, onAdded: close })
	)
}