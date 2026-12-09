import {
	applySessionKey,
	setSessionKeySource,
	supportsSessionKey,
	usesSessionKey
} from "audiobus/io/transformers/apply-key"
import { appendDevicePreview } from "./device-preview"
import { TRANSFORMER_DEFINITIONS } from "audiobus/io/transformer-definitions"
import { createClassificationFilter } from "./ClassificationFilter"
import { choiceMatches, groupChoices } from "./device-filters"
import { elementDescription, elementIcon } from "./element-icons"
import type { Transformer } from "audiobus/io/transformers/abstract-transformer"
import { tranformerFactory, TRANSFORMERS } from "audiobus/io/transformer-factory"
import type { ChainUIContext } from "./chain-ui-context"
import { element, button, icon } from "./dom"
import { createPickerSearch } from "./picker-header"
import { deviceAvailability } from "audiobus/io/device-requirements"
import { createUnavailableSection, markUnavailable } from "./unavailable-choices"
import { createAuditionPanel } from "./audition-panel"
import { createGlobalSwitch } from "./global-setting"

export function createTransformerPicker(
	context: ChainUIContext,
	{
		dialog = false,
		replacing,
		header,
		titleBar,
		footer,
		onAdded
	}: {
		dialog?: boolean
		/** Holds the search and filter row; defaults to the picker itself */
		header?: HTMLElement
		/** Holds the trial's play and add bar; defaults to the picker itself */
		footer?: HTMLElement
		/** Holds the global switch; offering it outside dialogs */
		titleBar?: HTMLElement
		replacing?: Transformer<any>
		onAdded?: () => void
	} = {}
) {
	const { chain, manager } = context
	const host = element("div", "transformer-picker")
	const error = element("p")
	error.setAttribute("role", "alert")
	error.hidden = true
	const choices = TRANSFORMERS.map((id) => TRANSFORMER_DEFINITIONS[id]).flatMap((definition) => {
		const { hidden, missing } = deviceAvailability(definition)
		return hidden ? [] : [{ ...definition, missing }]
	})
	let classification = ""
	const filter = createClassificationFilter({
		choices,
		value: "",
		label: "Filter transformers by type",
		onChange: (value) => {
			classification = value
			render()
		}
	})
	const { row, search, updateReset } = createPickerSearch({
		choiceLabel: "transformers",
		autofocus: dialog,
		filter: filter.element,
		onReset: () => filter.clear()
	})
	;(header ?? host).append(row)
	const results = element("div")
	let global = false
	// Swapping keeps the replaced transformer's global setting, so only adding offers it.
	const globalSetting =
		(dialog || titleBar) && !replacing
			? createGlobalSwitch(
					global,
					(value) => {
						global = value
					},
					{ compact: true }
				)
			: undefined
	if (globalSetting) {
		;(titleBar ?? header ?? host).append(globalSetting.element)
	}
	host.append(error, results)
	// New transformers follow the session key; a swap keeps the replaced one's choice.
	const adoptKeySource = (next: Transformer<any>) => {
		if (supportsSessionKey(next) && (!replacing || usesSessionKey(replacing))) {
			setSessionKeySource(next, true)
		}
	}
	const place = (next: Transformer<any>) => {
		if (chain.isDestroyed) {
			throw new Error("This chain has been deleted")
		}
		adoptKeySource(next)
		if (replacing) {
			manager.replaceTransformer(chain, replacing, next)
		} else {
			manager.addTransformer(chain, next, { global })
		}
		onAdded?.()
	}
	const showError = (failure: unknown) => {
		error.textContent = String(failure)
		error.hidden = false
	}
	const onAdd = (transformerType: string) => () => {
		try {
			place(tranformerFactory(transformerType) as Transformer<any>)
		} catch (failure) {
			showError(failure)
		}
	}
	let audition: { id: string; view: ReturnType<typeof createAuditionPanel> } | undefined
	const closeAudition = () => {
		audition?.view.destroy()
		audition = undefined
	}
	/** A card shows the live transformer in place of its preview; choosing it again closes it. */
	const tryTransformer = (choice: (typeof choices)[number]) => {
		error.hidden = true
		const reopen = audition?.id !== choice.id
		closeAudition()
		if (!reopen) {
			render()
			return
		}
		const candidate = tranformerFactory(choice.id) as Transformer<any>
		adoptKeySource(candidate)
		if (usesSessionKey(candidate)) {
			applySessionKey(candidate, manager.harmony)
		}
		try {
			if (replacing && !chain.transformerManager.getTransformers().includes(replacing)) {
				throw new Error("This transformer has been removed")
			}
			const view = createAuditionPanel(context, {
				kind: "transformer",
				name: choice.name,
				candidate,
				place(copy) {
					// The copy holds its own transformers in the same order as the chain.
					const index = replacing
						? chain.transformerManager.getTransformers().indexOf(replacing)
						: -1
					const transformers = copy.transformerManager.getTransformers()
					copy.setTransformers(
						index >= 0
							? transformers.map((item, at) => (at === index ? candidate : item))
							: [...transformers, candidate]
					)
				},
				commitLabel: replacing ? `Swap in ${choice.name}` : `Add ${choice.name}`,
				onCommit() {
					// The tried copy ends with the audition; add a fresh one with its settings.
					const settings = JSON.parse(candidate.exportConfig())
					delete settings.midiControlId
					delete settings.globalId
					closeAudition()
					try {
						place(tranformerFactory(choice.id, settings) as Transformer<any>)
					} catch (failure) {
						showError(failure)
						render()
					}
				},
				onCancel() {
					closeAudition()
					render()
					resultsHost
						.querySelector<HTMLElement>(`[data-choice="${CSS.escape(choice.id)}"]`)
						?.focus()
				}
			})
			audition = { id: choice.id, view }
			;(footer ?? host).append(view.bar)
		} catch (failure) {
			candidate.destroy()
			showError(failure)
			return
		}
		render()
		audition.view.commit.focus({ preventScroll: true })
		audition.view.element.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
	}

	function choiceItem(choice: (typeof choices)[number]) {
		const item = element("li")
		const node = button(
			"",
			dialog ? () => tryTransformer(choice) : onAdd(choice.id),
			dialog ? "grid-item transformer-choice" : "element-choice"
		)
		node.dataset.choice = choice.id
		node.title = elementDescription("transformer", choice.id, choice.name, choice.description)
		const choiceIcon = icon(elementIcon("transformer", choice.id), node.title)
		node.append(choiceIcon, element("span", "", choice.name))
		if (dialog) {
			node.classList.add("device-choice-card")
			choiceIcon.classList.add("item-icon")
			appendDevicePreview("transformer", choice.id, choiceIcon)
			node.append(element("small", "item-description", choice.description))
		}
		if (choice.missing.length) {
			markUnavailable(node, choice.missing)
		}
		item.append(node)
		if (dialog && !choice.missing.length) {
			const open = audition?.id === choice.id
			node.setAttribute("aria-expanded", String(open))
			if (open) {
				item.classList.add("is-trying")
				node.setAttribute("aria-controls", audition!.view.element.id)
				item.append(audition!.view.element)
			}
		}
		return item
	}

	const statusCount = element("p", "")
	statusCount.setAttribute("role", "status")
	statusCount.setAttribute("aria-live", "polite")
	const resultsHost = element("div")
	results.append(statusCount, resultsHost)

	function render() {
		updateReset(Boolean(search.value || classification))
		filter.update(choices, search.value)
		const focused = document.activeElement
		// Re-rendering moves the open trial; keep focus where it was inside it.
		const focusedTrial =
			focused instanceof HTMLElement && audition?.view.element.contains(focused)
				? focused
				: undefined
		resultsHost.replaceChildren()
		const matching = choices.filter((choice) =>
			choiceMatches(choice, search.value, classification)
		)
		const filtered = matching.filter((choice) => !choice.missing.length)
		const unavailable = matching.filter((choice) => choice.missing.length)
		statusCount.textContent =
			!filtered.length && !unavailable.length
				? "No transformers match the selected filters"
				: `${filtered.length} matching transformers`
		for (const group of groupChoices(filtered)) {
			const section = element("section", "choice-group")
			section.setAttribute("aria-label", group.label)
			section.append(element("h3", "section-title", group.label))
			const list = element("ul", dialog ? "items-grid" : "")
			list.setAttribute("role", "list")
			list.append(...group.items.map(choiceItem))
			section.append(list)
			resultsHost.append(section)
		}
		if (unavailable.length) {
			resultsHost.append(
				createUnavailableSection(unavailable.map(choiceItem), dialog, "transformers")
			)
		}
		if (!filtered.length && !unavailable.length) {
			resultsHost.append(element("p", "", "No transformers match the selected filters"))
		}
		if (audition && !audition.view.element.isConnected) {
			// Its card was filtered out of the list.
			closeAudition()
		}
		focusedTrial?.focus({ preventScroll: true })
	}
	search.oninput = render
	render()
	return {
		element: host,
		destroy() {
			closeAudition()
			row.remove()
			globalSetting?.element.remove()
			host.remove()
		}
	}
}