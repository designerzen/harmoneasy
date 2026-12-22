import { EVENT_KEY_DOWN } from "audiobus/events/event-constants"
import {
	closeDialog,
	createDialogGadget,
	isDialogOpen,
	onDialogClose,
	openDialog
} from "control-surface/dialog"
import { createDevicePicker } from "./DevicePicker"
import { createTransformerPicker } from "./Transformers"
import type AbstractInput from "audiobus/io/inputs/abstract-input"
import type { IAudioOutput } from "audiobus/io/outputs/output-interface"
import type { Transformer } from "audiobus/io/transformers/abstract-transformer"
import type { ChainUIContext } from "./chain-ui-context"
import { element, type NativeView } from "./dom"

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
	const gadget = createDialogGadget({
		title,
		className: `${className} nodrag nopan nowheel`,
		closeLabel: cancelLabel
	})
	const { host: dialog } = gadget
	// The global switch and the search and filter row stay in view above the scrolling results.
	const header = element("header", "picker-header")
	const titleBar = element("div", "picker-title-bar")
	header.append(titleBar)
	const content = element("div", "dialog-content")
	// Trying a choice shows its play and add bar here, pinned below the list.
	const footer = element("footer", "picker-footer")
	footer.slot = "footer"
	const picker = createPicker({ header, titleBar, footer }, () => closeDialog(dialog))
	content.append(picker.element)
	gadget.content.append(header, content, footer)
	// Typing in the picker must not reach the app's shortcuts, but Escape still closes the dialog.
	const stopPropagation = (event: KeyboardEvent) => {
		if (event.key !== "Escape") {
			event.stopPropagation()
		}
	}
	gadget.content.addEventListener(EVENT_KEY_DOWN, stopPropagation)
	let destroyed = false
	const destroy = () => {
		if (destroyed) {
			return
		}
		destroyed = true
		stopListening()
		if (isDialogOpen(dialog)) {
			closeDialog(dialog)
		}
		gadget.content.removeEventListener(EVENT_KEY_DOWN, stopPropagation)
		picker.destroy()
		dialog.remove()
	}
	const stopListening = onDialogClose(dialog, () => {
		destroy()
		onClose()
	})
	document.body.append(dialog)
	openDialog(dialog)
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