import {
	formatForAria,
	formatForDisplay,
	registerShortcut
} from "audiobus/hardware/keyboard/shortcut-registry"
import { PALETTE_SHORTCUT } from "./shortcuts"
import {
	EVENT_BLUR,
	EVENT_CHANGE,
	EVENT_CLICK,
	EVENT_FOCUS_OUT,
	EVENT_INPUT,
	EVENT_KEY_DOWN,
	EVENT_KEY_UP,
	EVENT_SUBMIT
} from "audiobus/events/event-constants"
import {
	closeDialog,
	dialogContent,
	isDialogOpen,
	OPEN_DIALOG,
	openDialog
} from "control-surface/dialog"
import {
	commandSearchField,
	commandSearchScore,
	normalizeCommandSearch
} from "../libs/command-search"
import {
	getProtocolRegistry,
	type CommandDescriptor,
	type Params
} from "audiobus/io/protocol-registry"
import {
	chooseOption,
	isCheckboxGadget,
	isSelectGadget,
	isSliderGadget,
	moveSlider,
	selectOptions,
	type SelectGadget,
	type SelectOption,
	type SliderGadget
} from "../libs/gadget-controls"

export type ValueControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
/** Controls that take a typed or chosen value, native or an accessible-gadgets slider or select. */
export type EditableControl = ValueControl | SliderGadget | SelectGadget
export interface PaletteControl {
	element: HTMLElement
	label: string
	context: string
}
type Command = {
	element?: HTMLElement
	descriptor?: CommandDescriptor
	propertyId?: string
	label: string
	context: string
	fields: ReturnType<typeof commandSearchField>[]
}
const CONTROL_SELECTOR =
	"button, summary, input, select, textarea, ag-slider, ui-select, ui-checkbox"
// A gadget's own trigger and field parts are driven through the gadget, never listed beside it.
const GADGET_PART_SELECTOR = "ag-select, ag-checkbox, ag-switch"
// Menu items that open a submenu, or that press a control listed in its own right.
const MENU_ALIAS_SELECTOR = "ag-menu-bar :is(button:has(+ ul), [data-control], [data-select])"
const TEXT_TYPES = new Set([
	"text",
	"search",
	"url",
	"email",
	"tel",
	"number",
	"range",
	"color",
	"date",
	"time",
	"datetime-local",
	"month",
	"week"
])

export function isValueControl(element: HTMLElement): element is ValueControl {
	return (
		element instanceof HTMLInputElement ||
		element instanceof HTMLSelectElement ||
		element instanceof HTMLTextAreaElement
	)
}

/** Whether the control takes a value: a text, number, range or select field, or a gadget slider or select. */
export function isEditableControl(element: HTMLElement): element is EditableControl {
	return (
		isSliderGadget(element) ||
		isSelectGadget(element) ||
		(isValueControl(element) &&
			!(
				element instanceof HTMLInputElement &&
				["checkbox", "radio", "button", "submit", "reset"].includes(element.type)
			))
	)
}

/** The choices a select offers, or undefined when the element is not a select. */
export function availableChoices(element: HTMLElement): SelectOption[] | undefined {
	if (isSelectGadget(element)) {
		return selectOptions(element)
	}
	if (element instanceof HTMLSelectElement) {
		return [...element.options].map((option) => ({
			value: option.value,
			text: option.text,
			disabled:
				option.disabled ||
				(option.parentElement instanceof HTMLOptGroupElement &&
					option.parentElement.disabled)
		}))
	}
}

function labelText(element: Element | null): string {
	const copy = element?.cloneNode(true) as Element | undefined
	copy?.querySelectorAll('input, select, textarea, output, small, [aria-hidden="true"]').forEach(
		(child) => child.remove()
	)
	return copy?.textContent?.replace(/\s+/g, " ").trim() ?? ""
}

/** The name a gadget carries in its own markup, since its inner controls are not labelled elements. */
export function gadgetLabel(element: HTMLElement): string {
	if (isSliderGadget(element)) {
		return element.getAttribute("label") ?? ""
	}
	if (isSelectGadget(element)) {
		return labelText(element.querySelector("ui-select-label"))
	}
	return isCheckboxGadget(element) ? labelText(element.closest("label")) : ""
}

function controlLabel(element: HTMLElement): string {
	const labelledBy = element
		.getAttribute("aria-labelledby")
		?.split(/\s+/)
		.map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "")
		.join(" ")
		.trim()
	const label = isValueControl(element) ? (element.labels?.[0] ?? element.closest("label")) : null
	return (
		element.getAttribute("aria-label") ||
		gadgetLabel(element) ||
		labelledBy ||
		element.dataset.midiControl ||
		labelText(label) ||
		(element instanceof HTMLInputElement && ["button", "submit", "reset"].includes(element.type)
			? element.value
			: "") ||
		element.title ||
		(isValueControl(element) ? element.getAttribute("placeholder") : labelText(element)) ||
		element.getAttribute("name") ||
		element.id
	)
}

function controlContext(element: HTMLElement): string {
	const names: string[] = []
	for (let group = element.parentElement; group; group = group.parentElement) {
		if (
			!group.matches(
				'[data-midi-label], fieldset, [data-midi-scope], [role="group"], details, dialog, [id^="iochain-"]'
			)
		) {
			continue
		}
		const labelledBy = group
			.getAttribute("aria-labelledby")
			?.split(/\s+/)
			.map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "")
			.join(" ")
			.trim()
		const name =
			group.getAttribute("data-midi-label") ||
			group.getAttribute("aria-label") ||
			labelledBy ||
			labelText(
				group.querySelector(
					":scope > legend, :scope > summary, :scope > header :is(h2, h5, h6), :scope > h2"
				)
			)
		if (name && !names.includes(name)) {
			names.unshift(name)
		}
	}
	return names.join(" / ")
}

/** True when an ancestor's computed style hides the element; results are shared across one scan. */
function hiddenByStyle(element: HTMLElement, cache?: Map<Element, boolean>): boolean {
	const chain: HTMLElement[] = []
	let hidden = false
	for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
		const known = cache?.get(ancestor)
		if (known !== undefined) {
			hidden = known
			break
		}
		chain.push(ancestor)
		const style = getComputedStyle(ancestor)
		if (style.display === "none" || style.visibility === "hidden") {
			hidden = true
			break
		}
	}
	if (cache) {
		for (const ancestor of chain) {
			cache.set(ancestor, hidden)
		}
	}
	return hidden
}

/**
 * Whether the control sits in inert content. An open modal makes the rest of the page inert, so a
 * palette over one passes the elements that were inert before it opened: only those count.
 */
function inertAncestor(element: Element, inertBefore?: ReadonlySet<Element>): boolean {
	for (let node: Element | null = element; node; node = node.parentElement) {
		if (node.hasAttribute("inert") && (!inertBefore || inertBefore.has(node))) {
			return true
		}
	}
	return false
}

/**
 * True when a person could use the control now. Pass one `cache` to repeated calls within a scan
 * so shared ancestors are style-checked once.
 */
export function available(
	element: HTMLElement,
	cache?: Map<Element, boolean>,
	inertBefore?: ReadonlySet<Element>
): boolean {
	if (
		!element.isConnected ||
		element.matches(':disabled, [disabled], [aria-disabled="true"]') ||
		element.closest('[hidden], [aria-hidden="true"]') ||
		inertAncestor(element, inertBefore)
	) {
		return false
	}
	if (
		(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) &&
		element.readOnly
	) {
		return false
	}
	if (element instanceof HTMLSelectElement && element.multiple) {
		return false
	}
	if (
		element instanceof HTMLInputElement &&
		!TEXT_TYPES.has(element.type) &&
		!["checkbox", "radio", "button", "submit", "reset"].includes(element.type)
	) {
		return false
	}
	// Closed dialogs are reached through their opening commands first.
	const panel = element.closest("ui-dialog-content")
	if (panel && !panel.matches(OPEN_DIALOG)) {
		return false
	}
	for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
		if (
			ancestor instanceof HTMLFieldSetElement &&
			ancestor.disabled &&
			!ancestor.querySelector(":scope > legend")?.contains(element)
		) {
			return false
		}
	}
	return !hiddenByStyle(element, cache)
}

export function currentValue(element: HTMLElement): string {
	if (isSliderGadget(element)) {
		return String(element.value)
	}
	if (isSelectGadget(element)) {
		return selectOptions(element).find((option) => option.value === element.value)?.text ?? ""
	}
	if (isCheckboxGadget(element)) {
		return element.checked ? "On" : "Off"
	}
	if (element instanceof HTMLSelectElement) {
		return element.selectedOptions[0]?.textContent ?? ""
	}
	if (element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type)) {
		return element.checked ? "On" : "Off"
	}
	if (isValueControl(element)) {
		return element.value
	}
	const pressed = element.getAttribute("aria-pressed")
	return pressed === null ? "Run" : pressed === "true" ? "On" : "Off"
}

/** One control's label and context, when it is available. */
export function describeControl(
	element: HTMLElement,
	cache?: Map<Element, boolean>,
	inertBefore?: ReadonlySet<Element>
): PaletteControl | undefined {
	if (!available(element, cache, inertBefore)) {
		return
	}
	const label = controlLabel(element)
	return label ? { element, label, context: controlContext(element) } : undefined
}

/** The visible controls the palette offers, in document order. Remote commands use the same list. */
export function paletteControls(
	scope: ParentNode,
	exclude?: Element | null,
	inertBefore?: ReadonlySet<Element>
): PaletteControl[] {
	const cache = new Map<Element, boolean>()
	const controls: PaletteControl[] = []
	for (const element of scope.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)) {
		if (
			exclude?.contains(element) ||
			element.id === "btn-command-palette" ||
			element.matches(MENU_ALIAS_SELECTOR) ||
			(element.matches("button, input") && element.closest(GADGET_PART_SELECTOR))
		) {
			continue
		}
		const control = describeControl(element, cache, inertBefore)
		if (control) {
			controls.push(control)
		}
	}
	return controls
}

/**
 * Set a value as a person would. A gadget slider or select takes it through its own value and
 * events; a native field bypasses React's value tracker and sends the original UI's events.
 */
export function applyControlValue(target: EditableControl, value: string): void {
	if (isSliderGadget(target)) {
		moveSlider(target, Number(value))
	} else if (isSelectGadget(target)) {
		chooseOption(target, value)
	} else {
		// A native field is what is left once the gadgets are ruled out.
		const field = target as ValueControl
		const prototype =
			field instanceof HTMLSelectElement
				? HTMLSelectElement.prototype
				: field instanceof HTMLTextAreaElement
					? HTMLTextAreaElement.prototype
					: HTMLInputElement.prototype
		Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value)
		field.dispatchEvent(new Event(EVENT_INPUT, { bubbles: true }))
		field.dispatchEvent(new Event(EVENT_CHANGE, { bubbles: true }))
	}
	target.dispatchEvent(new FocusEvent(EVENT_BLUR))
	target.dispatchEvent(new FocusEvent(EVENT_FOCUS_OUT, { bubbles: true }))
}

/**
 * The field the palette edits a control's value in. A native control is cloned; a gadget slider or
 * select has no native twin, so the palette offers a plain number or choice field for it.
 */
function valueEditor(root: Document, element: EditableControl): ValueControl {
	let editor: ValueControl
	if (isSliderGadget(element)) {
		editor = root.createElement("input")
		editor.type = "number"
		editor.min = String(element.min)
		editor.max = String(element.max)
		editor.step = String(element.step)
		editor.required = true
		editor.value = String(element.value)
	} else if (isSelectGadget(element)) {
		editor = root.createElement("select")
		for (const choice of selectOptions(element)) {
			const option = root.createElement("option")
			option.value = choice.value
			option.textContent = choice.text
			option.disabled = choice.disabled
			editor.append(option)
		}
		editor.value = element.value
	} else {
		// A native field is what is left once the gadgets are ruled out.
		const field = element as ValueControl
		editor = field.cloneNode(true) as ValueControl
		editor.removeAttribute("id")
		editor.removeAttribute("name")
		editor.removeAttribute("form")
		editor.removeAttribute("autofocus")
		editor.removeAttribute("aria-labelledby")
		editor.removeAttribute("aria-describedby")
		editor.removeAttribute("aria-label")
		editor.removeAttribute("style")
		for (const attribute of Array.from(editor.attributes)) {
			if (attribute.name.startsWith("on")) {
				editor.removeAttribute(attribute.name)
			}
		}
		editor.className = ""
		if (editor instanceof HTMLInputElement && editor.type === "range") {
			editor.type = "number"
			editor.min ||= "0"
			editor.max ||= "100"
			editor.required = true
		}
		editor.value = field.value
	}
	editor.id = "command-value"
	return editor
}

/** Remote interface commands drive the palette's own controls, so the palette does not list them. */
export const REMOTE_INTERFACE_COMMAND_PREFIX = "ui."

export function createCommandPalette(
	root: Document,
	signal?: AbortSignal,
	registry = getProtocolRegistry()
) {
	const dialog = root.querySelector<HTMLElement>("#command-palette")!
	// An open panel can be moved out of its host, so the palette's own controls are excluded by element.
	const panel = dialogContent(dialog)
	const search = dialog.querySelector<HTMLInputElement>("#command-search")!
	const results = dialog.querySelector<HTMLElement>("#command-results")!
	const editorPanel = dialog.querySelector<HTMLElement>("#command-editor")!
	const editorLabel = dialog.querySelector<HTMLLabelElement>("#command-value-label")!
	const editorHost = dialog.querySelector<HTMLElement>("#command-value-host")!
	const status = dialog.querySelector<HTMLElement>("#command-status")!
	const options = { signal }
	let commands: Command[] = []
	let matches: Command[] = []
	let active = 0
	let selected: Command | undefined
	let editor: ValueControl | undefined
	const argumentEditors = new Map<string, ValueControl>()
	let sourceDialog: HTMLElement | null = null
	// What was inert before the palette opened; the palette's own modal inerts the rest.
	let inertBefore: ReadonlySet<Element> | undefined

	const collect = () => {
		const scope = sourceDialog ?? root
		commands = paletteControls(scope, dialog, inertBefore)
			.filter(({ element }) => !panel.contains(element))
			.map(({ element, label, context }) => {
				const choices =
					availableChoices(element)
						?.map((option) => option.text)
						.join(" ") ?? ""
				return {
					element,
					label,
					context,
					fields: [label, context, `${element.title} ${element.id} ${choices}`].map(
						commandSearchField
					)
				}
			})
		commands.push(
			...registry
				.list()
				.filter(
					(command) =>
						command.available && !command.id.startsWith(REMOTE_INTERFACE_COMMAND_PREFIX)
				)
				.map((descriptor) => ({
					descriptor,
					label: descriptor.title,
					context: "Application commands",
					fields: [descriptor.title, descriptor.id, descriptor.description].map(
						commandSearchField
					)
				}))
		)
		commands.push(
			...registry
				.listProperties()
				.filter((property) => property.available && !property.readOnly)
				.map((property) => ({
					propertyId: property.id,
					descriptor: {
						id: property.id,
						title: `Set ${property.title}`,
						description: property.description,
						available: true,
						inputSchema: {
							type: "object" as const,
							properties: { value: property.schema },
							required: ["value"],
							additionalProperties: false as const
						}
					},
					label: `Set ${property.title}${property.unit ? ` (${property.unit})` : ""}`,
					context: "Application properties",
					fields: [
						property.title,
						property.id,
						property.description,
						property.unit ?? ""
					].map(commandSearchField)
				}))
		)
	}

	const resetEditor = () => {
		selected = undefined
		editor = undefined
		argumentEditors.clear()
		editorPanel.hidden = true
		editorLabel.removeAttribute("role")
		editorLabel.removeAttribute("aria-level")
		results.hidden = false
		search.setAttribute("aria-expanded", String(matches.length > 0))
	}

	const highlight = () => {
		results.querySelectorAll<HTMLElement>('[role="option"]').forEach((row, index) => {
			row.setAttribute("aria-selected", String(index === active))
			if (index === active) {
				row.scrollIntoView?.({ block: "nearest" })
			}
		})
		if (matches.length) {
			search.setAttribute("aria-activedescendant", `command-result-${active}`)
		} else {
			search.removeAttribute("aria-activedescendant")
		}
	}

	const render = () => {
		const query = normalizeCommandSearch(search.value)
		matches = commands
			.map((command) => ({ command, score: commandSearchScore(query, command.fields) }))
			.filter(({ score }) => Number.isFinite(score))
			.sort((a, b) => a.score - b.score)
			.map(({ command }) => command)
		active = 0
		results.replaceChildren(
			...matches.map((command, index) => {
				const row = root.createElement("div")
				row.id = `command-result-${index}`
				row.setAttribute("role", "option")
				const text = root.createElement("span")
				const label = root.createElement("strong")
				label.textContent = command.label
				const context = root.createElement("small")
				context.textContent = command.context || "Application"
				text.append(label, context)
				const value = root.createElement("span")
				value.className = "command-current-value"
				value.textContent = command.element ? currentValue(command.element) : "Run"
				row.append(text, value)
				row.addEventListener(EVENT_CLICK, () => choose(command), options)
				return row
			})
		)
		status.textContent = matches.length
			? `${matches.length} command${matches.length === 1 ? "" : "s"} available`
			: "No matching commands. Try another name or open a device’s controls."
		search.setAttribute("aria-expanded", String(matches.length > 0 && !results.hidden))
		highlight()
	}

	function choose(command: Command) {
		if (command.descriptor) {
			const descriptor = command.descriptor
			if (!Object.keys(descriptor.inputSchema.properties).length) {
				status.textContent = `Running ${descriptor.title}…`
				void registry
					.call(descriptor.id)
					.then(() => closeDialog(dialog))
					.catch((error) => {
						status.textContent = error.message
					})
				return
			}
			selected = command
			argumentEditors.clear()
			editorHost.replaceChildren()
			for (const [name, parameter] of Object.entries(descriptor.inputSchema.properties)) {
				const label = root.createElement("label")
				label.textContent = parameter.description ?? name
				let control: HTMLInputElement | HTMLSelectElement
				if (parameter.enum || parameter.type === "boolean") {
					control = root.createElement("select")
					for (const choice of parameter.enum ?? [true, false]) {
						const option = root.createElement("option")
						option.value = String(choice)
						option.textContent = String(choice)
						control.append(option)
					}
				} else {
					control = root.createElement("input")
					control.type = parameter.type === "string" ? "text" : "number"
					if (control.type === "number") {
						control.step = parameter.type === "integer" ? "1" : "any"
						if (parameter.minimum !== undefined) {
							control.min = String(parameter.minimum)
						}
						if (parameter.maximum !== undefined) {
							control.max = String(parameter.maximum)
						}
					}
				}
				control.required =
					command.propertyId && parameter.type === "string"
						? false
						: (descriptor.inputSchema.required?.includes(name) ?? false)
				control.id = `command-argument-${name}`
				label.append(control)
				editorHost.append(label)
				argumentEditors.set(name, control)
			}
			editorLabel.textContent = descriptor.title
			editorLabel.removeAttribute("for")
			editorLabel.setAttribute("role", "heading")
			editorLabel.setAttribute("aria-level", "3")
			results.hidden = true
			editorPanel.hidden = false
			search.setAttribute("aria-expanded", "false")
			search.removeAttribute("aria-activedescendant")
			status.textContent = descriptor.description
			if (command.propertyId) {
				void registry
					.getProperty(command.propertyId)
					.then((value) => {
						if (selected === command) {
							status.textContent = `${descriptor.description}. Current value: ${value}`
						}
					})
					.catch((error) => {
						status.textContent = error.message
					})
			}
			argumentEditors.values().next().value?.focus()
			return
		}
		const element = command.element
		if (!element || !available(element, undefined, inertBefore)) {
			collect()
			render()
			return
		}
		if (!isEditableControl(element)) {
			// Close before running actions so native dialogs and permission prompts can open normally.
			closeDialog(dialog)
			element.click()
			return
		}
		selected = command
		editor = valueEditor(root, element)
		editorLabel.textContent = command.label
		editorLabel.htmlFor = "command-value"
		editorHost.replaceChildren(editor)
		results.hidden = true
		editorPanel.hidden = false
		search.setAttribute("aria-expanded", "false")
		search.removeAttribute("aria-activedescendant")
		status.textContent = `Current value: ${currentValue(element)}. Change the value, then Apply.`
		if (editor instanceof HTMLSelectElement) {
			for (const option of editor.options) {
				if (
					option.parentElement instanceof HTMLOptGroupElement &&
					option.parentElement.disabled
				) {
					option.disabled = true
				}
			}
		}
		editor.focus()
	}

	const open = () => {
		if (isDialogOpen(dialog)) {
			closeDialog(dialog)
			return
		}
		const previousFocus = root.activeElement instanceof HTMLElement ? root.activeElement : null
		inertBefore = new Set(root.querySelectorAll("[inert]"))
		sourceDialog =
			previousFocus?.closest<HTMLElement>(OPEN_DIALOG) ??
			root.querySelector<HTMLElement>(OPEN_DIALOG)
		collect()
		resetEditor()
		search.value = ""
		render()
		openDialog(dialog, search)
	}

	const removeShortcut = registerShortcut({
		...PALETTE_SHORTCUT,
		handler: () => open()
	})
	signal?.addEventListener("abort", removeShortcut, { once: true })
	const trigger = root.getElementById("btn-command-palette")
	trigger?.setAttribute("aria-keyshortcuts", formatForAria(PALETTE_SHORTCUT.chord))
	const label = formatForDisplay(PALETTE_SHORTCUT.chord)
	trigger?.setAttribute("title", `Find and control commands (${label})`)
	trigger?.addEventListener(EVENT_CLICK, open, options)
	dialog.querySelector("[data-command-back]")!.addEventListener(
		EVENT_CLICK,
		() => {
			resetEditor()
			collect()
			render()
			search.focus()
		},
		options
	)
	// Keep typing and navigation away from the musical QWERTY keyboard.
	panel.addEventListener(EVENT_KEY_UP, (event) => event.stopPropagation(), options)
	panel.addEventListener(
		EVENT_KEY_DOWN,
		(event) => {
			// Escape reaches the dialog, which closes itself and returns focus.
			if (event.key !== "Escape") {
				event.stopPropagation()
			}
			if (event.isComposing) {
				return
			}
			if (event.target !== search) {
				return
			}
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault()
				if (matches.length) {
					active =
						(active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) %
						matches.length
				}
				highlight()
			} else if ((event.key === "Home" || event.key === "End") && matches.length) {
				event.preventDefault()
				active = event.key === "Home" ? 0 : matches.length - 1
				highlight()
			} else if (event.key === "Enter") {
				event.preventDefault()
				if (matches[active]) {
					choose(matches[active])
				}
			}
		},
		options
	)
	search.addEventListener(
		EVENT_INPUT,
		() => {
			resetEditor()
			collect()
			render()
		},
		options
	)
	dialog.querySelector("form")!.addEventListener(
		EVENT_SUBMIT,
		(event) => {
			event.preventDefault()
			if (selected?.descriptor) {
				const descriptor = selected.descriptor
				const args: Params = {}
				for (const [name, control] of argumentEditors) {
					if (!control.reportValidity()) {
						return
					}
					if (control.value === "" && !control.required && !selected.propertyId) {
						continue
					}
					const type = descriptor.inputSchema.properties[name].type
					args[name] =
						type === "boolean"
							? control.value === "true"
							: type === "string"
								? control.value
								: Number(control.value)
				}
				const request = selected.propertyId
					? registry.setProperty(selected.propertyId, args.value)
					: registry.call(descriptor.id, args)
				void request
					.then(() => {
						resetEditor()
						collect()
						render()
						status.textContent = `${descriptor.title} completed.`
						search.focus()
					})
					.catch((error) => {
						status.textContent = error.message
					})
				return
			}
			if (!selected || !editor) {
				return
			}
			const target = selected.element as EditableControl
			if (!available(target, undefined, inertBefore)) {
				status.textContent = "This control is no longer available. Search again."
				return
			}
			if (!editor.reportValidity()) {
				return
			}
			if (
				availableChoices(target) &&
				!availableChoices(target)!.some(
					(option) => option.value === editor!.value && !option.disabled
				)
			) {
				status.textContent = "This choice is no longer available. Search again."
				return
			}
			applyControlValue(target, editor.value)
			const label = selected.label
			resetEditor()
			collect()
			render()
			status.textContent = `${label} updated to ${currentValue(target)}.`
			search.focus()
			search.select()
		},
		options
	)
	return open
}