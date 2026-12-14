import {
	getProtocolRegistry,
	ProtocolError,
	type Json,
	type Params
} from "audiobus/io/protocol-registry"
import {
	applyControlValue,
	availableChoices,
	currentValue,
	describeControl,
	isEditableControl,
	paletteControls,
	REMOTE_INTERFACE_COMMAND_PREFIX,
	type PaletteControl
} from "./command-palette"
import { isCheckboxGadget, isSelectGadget, isSliderGadget } from "../libs/gadget-controls"

const ACTION_INPUT_TYPES = new Set(["button", "submit", "reset"])
type Kind = "action" | "toggle" | "choice" | "text" | "number"

function kind(element: HTMLElement): Kind {
	if (element instanceof HTMLSelectElement || isSelectGadget(element)) {
		return "choice"
	}
	if (isSliderGadget(element)) {
		return "number"
	}
	if (isCheckboxGadget(element)) {
		return "toggle"
	}
	if (element instanceof HTMLTextAreaElement) {
		return "text"
	}
	if (element instanceof HTMLInputElement) {
		if (["checkbox", "radio"].includes(element.type)) {
			return "toggle"
		}
		if (ACTION_INPUT_TYPES.has(element.type)) {
			return "action"
		}
		return ["number", "range"].includes(element.type) ? "number" : "text"
	}
	return element.getAttribute("aria-pressed") === null ? "action" : "toggle"
}

const slug = (text: string) =>
	text
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")

/**
 * IDs derive from context and label. Each element keeps its ID while it is on the page, so a
 * stale ID never moves to another control when one is hidden, disabled or reordered; an ID is
 * only reused once its element has been removed, such as when a panel is re-rendered.
 */
function createIdentities(root: Document) {
	const byElement = new WeakMap<HTMLElement, string>()
	const byId = new Map<string, WeakRef<HTMLElement>>()
	const assign = (control: PaletteControl): string => {
		const base = [slug(control.context), slug(control.label)].filter(Boolean).join("/")
		let id = base
		for (let index = 2; ; index++) {
			const holder = byId.get(id)?.deref()
			if (!holder || !holder.isConnected) {
				if (holder) {
					byElement.delete(holder)
				}
				break
			}
			id = `${base}~${index}`
		}
		byElement.set(control.element, id)
		byId.set(id, new WeakRef(control.element))
		return id
	}
	return {
		list(): Map<string, PaletteControl> {
			const controls = new Map<string, PaletteControl>()
			for (const control of paletteControls(root, root.getElementById("command-palette"))) {
				controls.set(byElement.get(control.element) ?? assign(control), control)
			}
			return controls
		},
		/**
		 * One control by ID. IDs that ui.list handed out resolve without scanning the page; an ID
		 * nobody listed yet, such as one derived by a caller, is looked up with one scan.
		 */
		get(id: string): PaletteControl | undefined {
			const element = byId.get(id)?.deref()
			if (element?.isConnected && byElement.get(element) === id) {
				return describeControl(element)
			}
			// A removed or never-seen holder may have a replacement on the page.
			return element?.isConnected ? undefined : this.list().get(id)
		}
	}
}
type Identities = ReturnType<typeof createIdentities>
/** A plain decimal number, as a person would type it; no hexadecimal or Infinity. */
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

function describe(id: string, { element, label, context }: PaletteControl): Json {
	const type = kind(element)
	const description: Record<string, Json> = {
		id,
		label,
		context,
		kind: type,
		value: currentValue(element)
	}
	const choices = availableChoices(element)
	if (choices) {
		description.options = choices
			.filter((option) => !option.disabled)
			.map((option) => option.text)
	}
	const bounds = numberLimits(element)
	if (bounds) {
		for (const bound of ["min", "max", "step"] as const) {
			// Only finite metadata is valid JSON; `step="any"` is omitted.
			const value = Number(bounds[bound])
			if (bounds[bound] !== "" && Number.isFinite(value)) {
				description[bound] = value
			}
		}
	}
	return description
}

/** The limits a numeric control declares, as the text a native field would hold. */
function numberLimits(
	element: HTMLElement
): { min: string; max: string; step: string } | undefined {
	if (isSliderGadget(element)) {
		return { min: String(element.min), max: String(element.max), step: String(element.step) }
	}
	if (element instanceof HTMLInputElement && kind(element) === "number") {
		return { min: element.min, max: element.max, step: element.step }
	}
}

function find(identify: Identities, id: string): PaletteControl {
	const control = identify.get(id)
	if (!control) {
		throw new ProtocolError(
			"unavailable",
			`Unknown or unavailable control: ${id}. Call ui.list again.`
		)
	}
	return control
}

/**
 * Expose every control the command palette offers to paired applications, using the palette's
 * own discovery, labels and value handling. Controls requiring a user gesture, such as file
 * pickers or audio start, may still need local interaction.
 */
export function registerInterfaceCommands(root: Document, registry = getProtocolRegistry()) {
	const identify = createIdentities(root)
	const string = (description: string) => ({ type: "string" as const, description })
	const removals = [
		registry.register({
			id: `${REMOTE_INTERFACE_COMMAND_PREFIX}list`,
			title: "List interface controls",
			description:
				"List the visible buttons, toggles, choices and fields that the command palette offers",
			inputSchema: {
				type: "object",
				properties: {
					query: string("Only controls whose label or context contains this text")
				},
				additionalProperties: false
			},
			execute: ({ query }: Params) => {
				const needle = typeof query === "string" ? query.toLowerCase().trim() : ""
				return [...identify.list()]
					.filter(([, { label, context }]) =>
						`${context} ${label}`.toLowerCase().includes(needle)
					)
					.map(([id, control]) => describe(id, control))
			}
		}),
		registry.register({
			id: `${REMOTE_INTERFACE_COMMAND_PREFIX}activate`,
			title: "Press an interface control",
			description: "Press a button or switch a toggle listed by ui.list",
			inputSchema: {
				type: "object",
				properties: { id: string("Control ID from ui.list") },
				required: ["id"],
				additionalProperties: false
			},
			execute: ({ id }: Params) => {
				const control = find(identify, id as string)
				if (!["action", "toggle"].includes(kind(control.element))) {
					throw new ProtocolError(
						"invalid_params",
						`${control.label} takes a value; use ui.setValue`
					)
				}
				control.element.click()
				return describe(id as string, control)
			}
		}),
		registry.register({
			id: `${REMOTE_INTERFACE_COMMAND_PREFIX}setValue`,
			title: "Set an interface value",
			description:
				"Set a choice, number or text field listed by ui.list; choices accept an option's text or value",
			inputSchema: {
				type: "object",
				properties: {
					id: string("Control ID from ui.list"),
					value: string("New value")
				},
				required: ["id", "value"],
				additionalProperties: false
			},
			execute: ({ id, value }: Params) => {
				const control = find(identify, id as string)
				const element = control.element
				if (!isEditableControl(element) || ["action", "toggle"].includes(kind(element))) {
					throw new ProtocolError(
						"invalid_params",
						`${control.label} has no value; use ui.activate`
					)
				}
				let next = value as string
				const choices = availableChoices(element)
				if (choices) {
					const option = choices.find(
						(item) => !item.disabled && (item.value === next || item.text === next)
					)
					if (!option) {
						throw new ProtocolError(
							"invalid_params",
							`${control.label} has no available option ${next}`
						)
					}
					next = option.value
				} else if (kind(element) === "number") {
					next = next.trim()
					const number = Number(next)
					const input = numberLimits(element)!
					const step = input.step === "" ? 1 : Number(input.step)
					const base = input.min === "" ? 0 : Number(input.min)
					// Off-step values are rejected rather than silently snapped, as the field would.
					const offStep =
						input.step !== "any" &&
						Number.isFinite(step) &&
						step > 0 &&
						Math.abs(Math.round((number - base) / step) * step + base - number) >
							step * 1e-9
					if (
						!DECIMAL.test(next) ||
						!Number.isFinite(number) ||
						(input.min !== "" && number < Number(input.min)) ||
						(input.max !== "" && number > Number(input.max)) ||
						offStep
					) {
						throw new ProtocolError(
							"invalid_params",
							`${control.label} needs a number${input.min !== "" ? ` from ${input.min}` : ""}${input.max !== "" ? ` to ${input.max}` : ""}${input.step !== "" && input.step !== "any" ? ` in steps of ${input.step}` : ""}`
						)
					}
				}
				applyControlValue(element, next)
				return describe(id as string, control)
			}
		})
	]
	return () => removals.forEach((remove) => remove())
}