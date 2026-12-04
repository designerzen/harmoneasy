import { appendDevicePreview } from "./device-preview"
import { TRANSFORMER_DEFINITIONS } from "audiobus/io/transformer-definitions"
import { createClassificationFilter } from "./ClassificationFilter"
import { choiceMatches, groupChoices } from "./device-filters"
import { elementDescription, elementIcon } from "./element-icons"
import type { Transformer } from "audiobus/io/transformers/abstract-transformer"
import { tranformerFactory, TRANSFORMERS } from "audiobus/io/transformer-factory"
import type { ChainUIContext } from "./chain-ui-context"
import { element, button, icon, searchReset } from "./dom"
import { deviceAvailability } from "audiobus/io/device-requirements"
import { createUnavailableSection, markUnavailable } from "./unavailable-choices"
import { createAuditionPanel } from "./audition-panel"
import { createGlobalSwitch } from "./global-setting"

export function createTransformerPicker(
	context: ChainUIContext,
	{
		dialog = false,
		replacing,
		onAdded
	}: {
		dialog?: boolean
		replacing?: Transformer<any>
		onAdded?: () => void
	} = {}
) {
	const { chain, manager } = context
	const host = element("div", "transformer-picker")
	const error = element("p")
	error.setAttribute("role", "alert")
	error.hidden = true
	const row = element("div", "picker-filter-row")
	const searchLabel = element("div", dialog ? "dialog-filter" : "filter-label filter-transformer")
	const search = element("input", dialog ? "filter-input-global" : "")
	search.type = "search"
	search.placeholder = "Search transformers…"
	search.autofocus = dialog
	search.setAttribute("aria-label", "Search transformers")
	searchLabel.innerHTML =
		'<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" /></svg>'
	searchLabel.append(search)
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
	const updateReset = searchReset(searchLabel, search, () => {
		search.value = ""
		filter.clear()
	})
	row.append(searchLabel, filter.element)
	const results = element("div")
	let global = false
	// Swapping keeps the replaced transformer's global setting, so only adding offers it.
	const globalSetting =
		dialog && !replacing
			? createGlobalSwitch(global, (value) => {
					global = value
				})
			: undefined
	host.append(error, row, ...(globalSetting ? [globalSetting.element] : []), results)
	const place = (next: Transformer<any>) => {
		if (chain.isDestroyed) {
			throw new Error("This chain has been deleted")
		}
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
	let audition: ReturnType<typeof createAuditionPanel> | undefined
	const closeAudition = () => {
		audition?.destroy()
		audition = undefined
		row.hidden = false
		results.hidden = false
		if (globalSetting) {
			globalSetting.element.hidden = false
			globalSetting.control.checked = global
		}
	}
	const tryTransformer = (choice: (typeof choices)[number]) => {
		error.hidden = true
		const candidate = tranformerFactory(choice.id) as Transformer<any>
		try {
			if (replacing && !chain.transformerManager.getTransformers().includes(replacing)) {
				throw new Error("This transformer has been removed")
			}
			audition = createAuditionPanel(context, {
				kind: "transformer",
				name: choice.name,
				description: choice.description,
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
				global: replacing ? undefined : global,
				onGlobalChange(value) {
					global = value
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
					}
				},
				onBack: closeAudition
			})
		} catch (failure) {
			candidate.destroy()
			showError(failure)
			return
		}
		row.hidden = true
		results.hidden = true
		if (globalSetting) {
			globalSetting.element.hidden = true
		}
		host.append(audition.element)
	}

	function choiceItem(choice: (typeof choices)[number]) {
		const item = element("li")
		const node = button(
			"",
			onAdd(choice.id),
			dialog ? "grid-item transformer-choice" : "element-choice"
		)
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
			const trial = button("Try", () => tryTransformer(choice), "device-try")
			trial.title = `Try ${choice.name} in this chain before ${replacing ? "swapping" : "adding"} it`
			trial.setAttribute("aria-label", trial.title)
			item.append(trial)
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
	}
	search.oninput = render
	render()
	return {
		element: host,
		destroy() {
			closeAudition()
			host.remove()
		}
	}
}