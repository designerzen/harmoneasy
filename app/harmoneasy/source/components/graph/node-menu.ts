import { createDropdown, menuIcon } from "control-surface/dropdown"
import "control-surface/dropdown.css"
import {
	closeDialog,
	createDialogGadget,
	dialogCloser,
	onDialogClose,
	openDialog
} from "control-surface/dialog"
import { EVENT_CLICK, EVENT_SUBMIT } from "audiobus/events/event-constants"
import { button, element } from "./dom"

export interface NodeMenuAction {
	label: string
	className?: string
	icon?: string
	disabled?: boolean
	run(): void
}

export function createNodeMenu(actions: NodeMenuAction[]) {
	const menu = createDropdown("Node actions")
	menu.element.classList.add("node-menu")
	menu.trigger.classList.add("device-menu")
	menu.panel.classList.add("node-menu-panel")
	let currentActions: NodeMenuAction[] = []
	const setActions = (actions: NodeMenuAction[]) => {
		const unchanged =
			actions.length === currentActions.length &&
			actions.every((action, index) => {
				const previous = currentActions[index]
				return (
					action.label === previous.label &&
					action.icon === previous.icon &&
					action.className === previous.className &&
					action.disabled === previous.disabled
				)
			})
		currentActions = actions
		if (unchanged) {
			return
		}
		menu.close(menu.panel.contains(document.activeElement))
		menu.content.replaceChildren()
		for (const [index, action] of actions.entries()) {
			const item = button(
				action.label,
				() => {
					menu.close(true)
					currentActions[index].run()
				},
				action.className
			)
			item.tabIndex = -1
			item.title = action.label
			item.setAttribute("aria-label", action.label)
			item.disabled = action.disabled ?? false
			item.setAttribute("role", "menuitem")
			item.prepend(menuIcon(action.icon ?? action.label))
			menu.content.append(item)
		}
	}
	setActions(actions)
	return { element: menu.element, setActions, destroy: menu.destroy }
}

/** Modal dialog hosting arbitrary settings content; the title bar closes it. */
export function openNodeSettings(title: string, content: HTMLElement, onClose?: () => void) {
	const { host, content: panel } = createDialogGadget({
		title,
		className: "node-value-dialog node-settings-dialog"
	})
	panel.append(content)
	panel.addEventListener(EVENT_CLICK, (event) => event.stopPropagation())
	onDialogClose(
		host,
		() => {
			host.remove()
			onClose?.()
		},
		{ once: true }
	)
	document.body.append(host)
	openDialog(host)
}

export function editNodeValue(
	title: string,
	value: string,
	type: "text" | "color",
	save: (value: string) => void
) {
	const { host, content, addActions } = createDialogGadget({
			title,
			className: "node-value-dialog",
			closeOnOutsidePress: false
		}),
		form = element("form"),
		input = element("input"),
		submit = element("button", "", "Save")
	form.id = `node-value-${crypto.randomUUID()}`
	input.type = type
	input.value = value
	input.required = true
	input.setAttribute("aria-label", title)
	submit.type = "submit"
	submit.setAttribute("form", form.id)
	addActions(dialogCloser("Cancel"), submit)
	form.append(input)
	form.addEventListener(EVENT_SUBMIT, (event) => {
		event.preventDefault()
		if (!input.value.trim()) {
			return
		}
		save(input.value.trim())
		closeDialog(host)
	})
	content.addEventListener(EVENT_CLICK, (event) => event.stopPropagation())
	content.append(form)
	onDialogClose(host, () => host.remove(), { once: true })
	document.body.append(host)
	openDialog(host, input)
}