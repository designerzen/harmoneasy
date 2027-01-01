import type IOChainManager from "audiobus/io/IO-chain-manager"
import type { TransformerPreset, PresetSetup, PresetLibrary } from "audiobus/io/preset-library"
import {
	closeDialog,
	createDialogGadget,
	isDialogOpen,
	onDialogClose,
	openDialog
} from "control-surface/dialog"
import {
	EVENT_CHECKED_CHANGE,
	EVENT_GAMEPAD_CONNECTED,
	EVENT_GAMEPAD_DISCONNECTED,
	EVENT_DEVICE_CHANGE,
	EVENT_PRESET_LIBRARY_UPDATED,
	EVENT_STORAGE
} from "audiobus/events/event-constants"
import { createPresetDetails, createPresetNeeds } from "./PresetDetails"
import { createPresetArtwork } from "./PresetArtwork"
import { createPresetPlayer, type Playable } from "./PresetPlayer"
import { completePresets, presetSetup } from "./preset-catalogue"
import {
	filterMutopiaPresets,
	loadMutopiaPresets,
	type MutopiaDiscoveryPreset
} from "./mutopia-presets"
import { presetTags, type PresetTag } from "./preset-tags"
import {
	gadgetInput,
	gadgetSelect,
	gadgetCheckbox,
	gadgetFile,
	gadgetTextarea
} from "audiobus/io/device-controls"
import { createActionButton } from "audiobus/io/action-button"
import {
	EVENT_PRESET_USAGE_CHANGED,
	readPresetUsage,
	recordPresetPlay,
	savedPresetUsageId,
	savedSetupUsageId,
	toggleFavouritePreset
} from "../../services/preset-usage"
import {
	AUDIENCE_FILTERS,
	buildPresetShelves,
	detectPresetDevices,
	matchesAudienceFilters,
	matchesSavedFilters,
	newestFirst,
	rankDiscoveryPresets,
	usageKey,
	type AudienceFilters,
	type DiscoveryPreset
} from "./preset-discovery"
import type { PresetDevice } from "../../services/preset-audience"
import { builtinPresetRoute } from "../../services/builtin-preset-pages"
import { isWorkspacePreset } from "../../services/preset-files"
import { isUserPresetId, presetAudienceFor } from "../../services/preset-origin"
import { exportPublishedPreset } from "../../services/preset-export"
import { getState } from "../../libs/state"
import { TRANSFORMER_DEFINITIONS } from "audiobus/io/transformer-definitions"
import { discoveryMatches, discoveryRank } from "./discovery-search"
import {
	applySetup,
	deleteLibraryItem,
	downloadLibrary,
	exportLibrary,
	importLibrary,
	readLibrary,
	saveSetup,
	type SavedPreset,
	type SavedSetup,
	updatePreset,
	writeLibrary
} from "./saved-presets"
import { element, searchReset } from "./dom"
import { setButtonBusy } from "../../libs/loader"
import {
	gadgetPopover,
	gadgetSegmented,
	setGadgetChecked,
	type CheckboxGadget
} from "../../libs/gadget-controls"

/** Presets shown before "Show all": a few on a shelf, more once a search has narrowed them. */
const SHELF_LIMIT = 6,
	RESULTS_LIMIT = 24
const RESULTS_TITLE = "Matching presets"
const MUTOPIA_TITLE = "Classical scores from the Mutopia Project"
const AUDIENCE_TITLES: Record<keyof AudienceFilters, string> = {
	players: "How many people are playing?",
	ages: "Who is it for?",
	devices: "What will you play it with?",
	needs: "Access needs"
}

/** An accessible-gadgets button in the shape the browser uses throughout. */
function action(text: string, run: () => void, className = "") {
	const { host, button: control } = createActionButton(text)
	control.className = className
	control.onclick = run
	return { host, control }
}

/** A checkbox row that also says how many presets the choice would leave. */
function countedChoice(label: string, checked: boolean, change: (checked: boolean) => void) {
	const { host, control } = gadgetCheckbox(label, checked)
	const count = element("span", "preset-choice-count")
	host.querySelector("label")!.append(count)
	host.classList.add("preset-choice")
	control.addEventListener(EVENT_CHECKED_CHANGE, (event) =>
		change(Boolean((event as CustomEvent<{ value: boolean }>).detail?.value))
	)
	return {
		host,
		control: control as CheckboxGadget,
		setCount(value: number) {
			count.textContent = String(value)
			count.append(element("span", "sr-only", value === 1 ? " preset" : " presets"))
		}
	}
}

export interface PresetBrowserOptions {
	manager?: IOChainManager
	onApply: (preset: TransformerPreset) => void | Promise<void>
	createChain?: boolean
	startup?: boolean
	lazy?: boolean
	onChooseSetup?: (setup: PresetSetup) => void | Promise<void>
}

export function createPresetBrowser({
	manager,
	onApply,
	createChain = false,
	startup = false,
	lazy = false,
	onChooseSetup
}: PresetBrowserOptions) {
	let library: PresetLibrary = {
		format: "harmoneasy-preset-library",
		version: 1,
		presets: [],
		setups: []
	}
	let storageError = "",
		selection = "",
		message = "",
		undo: string | null = null
	let busy = false,
		destroyed = false
	let editor: { kind: "presets" | "setups"; id: string; json: string } | null = null
	let devices: PresetDevice[] = ["screen", "computer-keyboard"]
	let view: "suggested" | "all" | "mutopia" = "suggested"
	let mutopiaPresets: MutopiaDiscoveryPreset[] = []
	let mutopiaLoaded = false
	let mutopiaLoading = false
	let mutopiaError = ""
	let mutopiaLimit = RESULTS_LIMIT
	const expandedShelves = new Set<string>()
	const audienceFilters: AudienceFilters = {
		players: new Set(),
		ages: new Set(),
		devices: new Set(),
		needs: new Set()
	}
	const host = element(
		startup ? "section" : createChain ? "button" : "span",
		startup ? "preset-browser preset-browser-inline" : ""
	)
	const gadget = startup
		? null
		: createDialogGadget({
				title: "Browse presets",
				className: "preset-browser",
				closeLabel: "Close presets"
			})
	const dialog = gadget?.host ?? null
	const surface = gadget?.content ?? host
	if (startup) {
		host.setAttribute("aria-label", "Browse presets")
	}
	const close = () => dialog && closeDialog(dialog)
	const description = document.createElement("ui-dialog-description")
	description.className = "sr-only"
	description.textContent = createChain
		? "Listen to presets, then choose one for your new chain, or start with a blank chain."
		: "Listen to presets, then choose one for your chain."
	const scroll = element("div", "preset-browser-scroll")
	const toolbar = element("div", "preset-browser-toolbar")
	toolbar.setAttribute("role", "search")
	toolbar.setAttribute("aria-label", "Presets")
	const run = (action: () => void) => {
		try {
			action()
		} catch (error) {
			message = error instanceof Error ? error.message : String(error)
		}
		render()
	}
	const perform = async (action: () => void | Promise<void>) => {
		if (busy || destroyed) {
			return
		}
		busy = true
		render()
		try {
			const result = action()
			if (result) {
				await result
			}
			close()
		} catch (error) {
			message = error instanceof Error ? error.message : String(error)
		} finally {
			busy = false
			if (!destroyed) {
				render()
			}
		}
	}
	const searchLabel = element("div", "preset-search")
	const searchField = gadgetInput("Search presets")
	const search = searchField.control
	search.type = "search"
	search.placeholder = "Search presets…"
	search.autofocus = startup
	// The magnifier and placeholder show the purpose, so the label is for assistive tech.
	searchField.host.querySelector("label")!.classList.add("sr-only")
	searchLabel.append(searchField.host)
	const filtersGadget = createDialogGadget({
		title: "Filters",
		className: "preset-filters-dialog",
		closeLabel: "Close filters"
	})
	const filtersDialog = filtersGadget.host
	const openFilters = action("Filters", () => openDialog(filtersDialog), "preset-filters-trigger")
	openFilters.control.setAttribute("aria-haspopup", "dialog")
	const filterCount = element("span", "preset-filter-count")
	openFilters.control.append(filterCount)
	const filterBody = element("div", "preset-filter-body")
	const audienceFields = element("div", "preset-audience-filters")
	filterBody.append(audienceFields)
	const audienceGroups = Object.entries(AUDIENCE_FILTERS).map(([key, choices]) => {
		const group = key as keyof AudienceFilters
		const fieldset = element("fieldset")
		const list = element("div", "preset-choices")
		fieldset.append(element("legend", "", AUDIENCE_TITLES[group]), list)
		const items = choices.map(([value, label]) => {
			const choice = countedChoice(label, false, (checked) => {
				if (checked) {
					audienceFilters[group].add(value)
				} else {
					audienceFilters[group].delete(value)
				}
				narrow()
			})
			choice.control.dataset.audienceFilter = `${group}:${value}`
			list.append(choice.host)
			return { value: value as string, label: label as string, ...choice }
		})
		audienceFields.append(fieldset)
		return { group, items }
	})
	const selectFilters = element("div", "preset-select-filters")
	filterBody.append(selectFilters)
	const mutopiaBar = element("div", "preset-select-filters")
	mutopiaBar.hidden = true
	const makeFilter = (parent: HTMLElement, className: string, name: string, initial = "") => {
		const slot = element("div", className)
		parent.append(slot)
		let previous = ""
		let gadget: ReturnType<typeof gadgetSelect> | undefined
		return {
			value: initial,
			populate(items: { name: string; value: string }[]) {
				const signature = JSON.stringify(items)
				if (signature === previous) {
					return
				}
				previous = signature
				gadget = gadgetSelect(name, items, this.value, (value) => {
					this.value = value
					narrow()
				})
				slot.replaceChildren(gadget.host)
			},
			clear() {
				this.value = initial
				gadget?.set(initial)
			}
		}
	}
	const everything = (name: string, values: string[], label = (value: string) => value) => [
		{ name, value: "" },
		...values.map((value) => ({ name: label(value), value }))
	]
	const category = makeFilter(selectFilters, "preset-filter", "Preset type")
	const transformer = makeFilter(selectFilters, "preset-filter", "Transformer")
	const mutopiaStyle = makeFilter(mutopiaBar, "preset-mutopia-filter", "Style")
	const mutopiaComposer = makeFilter(mutopiaBar, "preset-mutopia-filter", "Composer")
	const mutopiaSort = makeFilter(mutopiaBar, "preset-mutopia-filter", "Sort by", "title")
	mutopiaSort.populate([
		{ name: "Title", value: "title" },
		{ name: "Composer", value: "composer" },
		{ name: "Filename", value: "file" }
	])
	const ensureMutopiaLoaded = () => {
		if (mutopiaLoaded || mutopiaLoading || destroyed) {
			return
		}
		mutopiaLoading = true
		mutopiaError = ""
		void loadMutopiaPresets()
			.then((loaded) => {
				mutopiaPresets = loaded
				mutopiaLoaded = true
				mutopiaLoading = false
				if (!destroyed) {
					render()
				}
			})
			.catch((error) => {
				mutopiaLoading = false
				mutopiaError =
					error instanceof Error ? error.message : "Mutopia catalogue unavailable"
				if (!destroyed) {
					render()
				}
			})
	}
	const selectedTags = new Set<string>()
	const tagGroups = element("div", "preset-tag-groups")
	/** Only one group of tags shows at a time; the segmented control picks which. */
	const tagPicker = element("div", "preset-tag-picker")
	let tagGroup = "Styles"
	const showTagGroup = () => {
		for (const fieldset of tagGroups.querySelectorAll<HTMLElement>("fieldset")) {
			fieldset.hidden = fieldset.dataset.group !== tagGroup
		}
	}
	const tagSection = element("section", "preset-tag-filters")
	tagSection.append(element("h3", "", "Style and sound"), tagPicker, tagGroups)
	filterBody.append(tagSection)
	const filterStatus = element("p", "sr-only")
	filterStatus.setAttribute("role", "status")
	filtersGadget.content.append(filterBody, mutopiaBar, filterStatus)
	let tagChoices = new Map<string, ReturnType<typeof countedChoice>>()
	let tagSignature = ""
	/** Rebuilt only when the library's tags change, so a choice keeps focus while filtering. */
	const populateTags = (tags: PresetTag[]) => {
		const signature = JSON.stringify(tags)
		if (signature === tagSignature) {
			return
		}
		tagSignature = signature
		tagChoices = new Map()
		tagGroups.replaceChildren()
		const groups = ["Styles", "Sounds", "Inputs", "Guitar", "Tags"].filter((group) =>
			tags.some((tag) => tag.group === group)
		)
		if (!groups.includes(tagGroup)) {
			tagGroup = groups[0] ?? ""
		}
		tagPicker.replaceChildren(
			gadgetSegmented(
				"Tags to show",
				groups.map((group) => ({
					name: group === "Tags" ? "Other tags" : group,
					value: group
				})),
				tagGroup,
				(group) => {
					tagGroup = group
					showTagGroup()
				}
			).host
		)
		for (const group of groups) {
			const groupTags = tags.filter((tag) => tag.group === group)
			const fieldset = element("fieldset")
			const list = element("div", "preset-choices")
			fieldset.dataset.group = group
			fieldset.append(element("legend", "sr-only", group), list)
			for (const tag of groupTags) {
				const choice = countedChoice(tag.label, selectedTags.has(tag.id), (checked) => {
					if (checked) {
						selectedTags.add(tag.id)
					} else {
						selectedTags.delete(tag.id)
					}
					narrow()
				})
				choice.control.dataset.tag = tag.id
				tagChoices.set(tag.id, choice)
				list.append(choice.host)
			}
			tagGroups.append(fieldset)
		}
		showTagGroup()
	}
	/** A changed search or filter starts again from the top of the results. */
	const narrow = () => {
		expandedShelves.delete(RESULTS_TITLE)
		mutopiaLimit = RESULTS_LIMIT
		if (search.value.trim()) {
			ensureMutopiaLoaded()
		}
		render()
		const pane = scroller()
		if (pane) {
			pane.scrollTop = 0
		}
	}
	search.oninput = narrow
	const updateReset = searchReset(
		searchLabel,
		search,
		() => {
			search.value = ""
			narrow()
		},
		"Clear search"
	)
	const clearAll = () => {
		search.value = ""
		for (const filter of [category, transformer, mutopiaStyle, mutopiaComposer, mutopiaSort]) {
			filter.clear()
		}
		for (const { control } of tagChoices.values()) {
			setGadgetChecked(control, false)
		}
		selectedTags.clear()
		for (const { group, items } of audienceGroups) {
			audienceFilters[group].clear()
			items.forEach(({ control }) => setGadgetChecked(control, false))
		}
		narrow()
	}
	const clearFilters = action(
		"Clear all",
		() => {
			clearAll()
			search.focus({ preventScroll: true })
		},
		"preset-clear-filters tertiary"
	)
	const showResults = action("", () => closeDialog(filtersDialog), "primary")
	filtersGadget.addActions(action("Clear all", clearAll).host, showResults.host)
	const activeFilters = element("div", "preset-active-filters")
	activeFilters.setAttribute("role", "group")
	activeFilters.setAttribute("aria-label", "Filters in use")
	/** Each filter in use, by name, with a way to drop just that one. */
	const filtersInUse = (tags: PresetTag[]) =>
		view === "mutopia"
			? [mutopiaStyle, mutopiaComposer]
					.filter(({ value }) => value)
					.map((filter) => ({ label: filter.value, remove: () => filter.clear() }))
			: presetFiltersInUse(tags)
	const presetFiltersInUse = (tags: PresetTag[]) => [
		...audienceGroups.flatMap(({ group, items }) =>
			items
				.filter(({ value }) => audienceFilters[group].has(value))
				.map(({ value, label, control }) => ({
					label,
					remove() {
						audienceFilters[group].delete(value)
						setGadgetChecked(control, false)
					}
				}))
		),
		...[category, transformer]
			.filter(({ value }) => value)
			.map((filter) => ({
				label:
					filter === transformer
						? (TRANSFORMER_DEFINITIONS[filter.value]?.name ?? filter.value)
						: filter.value,
				remove: () => filter.clear()
			})),
		...[...selectedTags].map((id) => ({
			label: tags.find((tag) => tag.id === id)?.label ?? id,
			remove() {
				selectedTags.delete(id)
				const choice = tagChoices.get(id)
				if (choice) {
					setGadgetChecked(choice.control, false)
				}
			}
		}))
	]
	const renderActiveFilters = (tags: PresetTag[]) => {
		const inUse = filtersInUse(tags)
		activeFilters.replaceChildren(
			...inUse.map(({ label, remove }, index) => {
				const chip = action(
					label,
					() => {
						remove()
						narrow()
						// The chip is gone: move to its neighbour, or back to the search.
						const chips =
							activeFilters.querySelectorAll<HTMLElement>(".preset-active-filter")
						const next = chips[Math.min(index, chips.length - 1)] ?? search
						next.focus({ preventScroll: true })
					},
					"preset-active-filter"
				)
				chip.control.setAttribute("aria-label", `Remove filter: ${label}`)
				return chip.host
			}),
			clearFilters.host
		)
		activeFilters.hidden = !inUse.length
		openFilters.control.toggleAttribute("data-active", inUse.length > 0)
		filterCount.hidden = !inUse.length
		filterCount.textContent = inUse.length ? String(inUse.length) : ""
		if (inUse.length) {
			filterCount.append(element("span", "sr-only", " on"))
		}
	}
	const viewControl = gadgetSegmented(
		"Presets to show",
		[
			{ name: "Suggested", value: "suggested" },
			{ name: "All", value: "all" },
			{ name: "Classical", value: "mutopia" }
		],
		view,
		(value) => {
			view = value as typeof view
			mutopiaLimit = RESULTS_LIMIT
			if (view === "mutopia") {
				ensureMutopiaLoaded()
			}
			render()
		}
	)
	viewControl.host.classList.add("preset-view")
	const resultCount = element("p", "preset-result-count")
	resultCount.setAttribute("role", "status")
	const toolsGadget = createDialogGadget({
		title: "Library options",
		className: "preset-library-dialog",
		closeLabel: "Close library options"
	})
	const tools = toolsGadget.host
	const openTools = action("", () => openDialog(tools), "preset-library-trigger")
	const menuMark = element("span", "preset-library-short", "☰")
	menuMark.setAttribute("aria-hidden", "true")
	openTools.control.append(element("span", "preset-library-word", "Library"), menuMark)
	openTools.control.setAttribute("aria-label", "Library options")
	openTools.control.title = "Library options"
	openTools.control.setAttribute("aria-haspopup", "dialog")
	toolbar.append(searchLabel, openFilters.host, openTools.host)
	if (dialog) {
		onDialogClose(dialog, () => {
			player.stop()
			closeDialog(tools)
			closeDialog(filtersDialog)
		})
	}
	const toolActions = element("div", "preset-library-actions")
	const importFile = gadgetFile("Import JSON file", ".json,application/json", async ([file]) => {
		if (busy) {
			return
		}
		busy = true
		render()
		try {
			if (file.size > 10 * 1024 * 1024) {
				throw new Error("Choose a JSON file smaller than 10 MB")
			}
			importLibrary(await file.text())
			message = "Imported into your library. Your playing workspace has not changed."
			undo = null
		} catch (error) {
			message = error instanceof Error ? error.message : String(error)
		} finally {
			importFile.control.value = []
			busy = false
			if (!destroyed) {
				render()
			}
		}
	})
	const fileHost = importFile.host
	const saveForm = element("form", "preset-setup-save")
	saveForm.hidden = true
	const setupField = gadgetInput("Setup name")
	const setupName = setupField.control
	setupName.required = true
	setupName.maxLength = 80
	const saveSetupButton = action("Save setup", () => {}, "primary")
	saveSetupButton.control.type = "submit"
	saveForm.append(
		setupField.host,
		saveSetupButton.host,
		action("Cancel", () => {
			saveForm.hidden = true
			saveCurrentBtn?.focus()
		}).host
	)
	saveForm.onsubmit = (event) => {
		event.preventDefault()
		if (manager) {
			run(() => {
				const item = saveSetup(manager, setupName.value)
				selection = `setup:${item.id}`
				saveForm.hidden = true
				undo = null
				message = "Setup saved to your library. Use Save selected to download it."
			})
		}
	}
	toolActions.append(
		action("Save library to file", () => run(() => downloadLibrary(exportLibrary()))).host,
		fileHost,
		action("New preset", () => {
			const item: TransformerPreset = {
				id: crypto.randomUUID(),
				name: "New preset",
				category: "My presets",
				description: "",
				useCase: "",
				steps: []
			}
			editor = { kind: "presets", id: item.id, json: JSON.stringify(item, null, 2) }
			closeDialog(tools)
			message = ""
			render()
		}).host
	)
	let saveCurrentBtn: HTMLButtonElement | undefined
	if (manager) {
		const saveCurrent = action("Save current setup", () => {
			setupName.value = "My setup"
			saveForm.hidden = false
			setupName.focus()
		})
		saveCurrentBtn = saveCurrent.control
		toolActions.append(saveCurrent.host)
	}
	const publishForm = element("form", "preset-setup-save")
	publishForm.hidden = true
	const publishField = (labelText: string, initial: string) => {
		const field = gadgetInput(labelText)
		const input = field.control
		input.value = initial
		input.required = true
		publishForm.append(field.host)
		return input
	}
	const publishName = publishField("Preset name ", "My performance")
	const publishDescription = publishField("Description and playing instructions ", "")
	const publishPath = publishField("Repository path inside presets/ ", "community/my-performance")
	const publishHint = element("p", "preset-library-note")
	const updatePublishHint = () => {
		publishHint.textContent = `Add the downloaded file as app/harmoneasy/presets/${publishPath.value.replace(/\.json$/, "")}.json in your pull request.`
	}
	publishPath.oninput = updatePublishHint
	updatePublishHint()
	const publishSubmit = action("Download preset JSON", () => {}, "primary")
	publishSubmit.control.type = "submit"
	publishForm.append(
		publishHint,
		publishSubmit.host,
		action("Cancel", () => {
			publishForm.hidden = true
			exportPublishBtn?.focus()
		}).host
	)
	publishForm.onsubmit = (event) => {
		event.preventDefault()
		if (!manager) {
			return
		}
		run(() => {
			const timer = manager.chains[0]?.timer
			const midi = getState("midiControls")
			const exported = exportPublishedPreset(
				manager,
				publishPath.value,
				publishName.value,
				publishDescription.value,
				{
					bpm: Number(timer?.BPM ?? getState("tempo") ?? 110),
					swing: Number(getState("swing") ?? 0),
					divisions: Number(timer?.divisions ?? 24),
					bars: Number(timer?.bars ?? 4)
				},
				typeof midi === "string" ? JSON.parse(midi) : undefined
			)
			downloadLibrary(exported.json, exported.filename.slice(0, -5))
			message = `Downloaded. Add the file at ${exported.repositoryPath} in your pull request.`
		})
	}
	let exportPublishBtn: HTMLButtonElement | undefined
	if (manager) {
		const exportPublish = action("Export preset for publishing", () => {
			publishForm.hidden = false
			publishName.focus()
		})
		exportPublishBtn = exportPublish.control
		toolActions.append(exportPublish.host)
	}
	const undoButton = action("Undo delete", () =>
		run(() => {
			if (undo) {
				importLibrary(undo)
			}
			undo = null
			message = "Deletion undone."
		})
	)
	toolActions.append(undoButton.host)
	const libraryStatus = element("p", "preset-library-note")
	libraryStatus.setAttribute("role", "status")
	const toolsBody = element("div", "preset-library-body")
	toolsBody.append(
		toolActions,
		saveForm,
		publishForm,
		libraryStatus,
		element(
			"p",
			"preset-library-note",
			"Saved in this browser. Export your library to keep a portable copy; imports are added to your existing presets."
		)
	)
	toolsGadget.content.append(toolsBody)
	const status = element("p", "preset-library-note")
	status.setAttribute("role", "status")
	const content = element("div", "preset-browser-content")
	const list = element("div", "preset-list")
	const nav = element("nav")
	nav.setAttribute("aria-label", "Presets")
	const meta = element("div", "preset-browser-meta")
	meta.append(viewControl.host, resultCount, activeFilters)
	list.append(meta, nav)
	const preview = element("section", "preset-preview")
	preview.setAttribute("aria-label", "Selected preset")
	// The pane scrolls on its own and may hold no controls, so the keyboard can reach it.
	preview.tabIndex = 0
	const back = action("Back to presets", () => {
		editor = null
		show("list")
		render()
		const chosen = nav.querySelector<HTMLElement>(`[data-preset-id="${CSS.escape(selection)}"]`)
		;(chosen ?? search).focus()
	})
	back.host.classList.add("preset-back")
	const previewBody = element("div", "preset-preview-body")
	preview.append(back.host, previewBody)
	content.append(list, preview)
	scroll.append(toolbar, status, content)
	const player = createPresetPlayer({
		manager,
		scope: scroll,
		onListen(id) {
			footer.dataset.picked = ""
			if (id !== selection) {
				select(id)
			}
		}
	})
	/** Wide windows show list and details side by side; narrow ones show one at a time. */
	const show = (pane: "list" | "details" | "editor") => {
		scroll.dataset.pane = pane
	}
	show("list")
	/** The element that scrolls the list: its own pane, or the whole browser in small windows. */
	const scroller = () =>
		[list, scroll, dialog && surface.shadowRoot?.querySelector<HTMLElement>('[part="body"]')]
			.filter((pane) => !!pane)
			.find(
				(pane) =>
					pane.scrollHeight > pane.clientHeight &&
					getComputedStyle(pane).overflowY === "auto"
			)
	const footer = element("div", "preset-browser-footer")
	const applyBar = element("div", "preset-apply-bar")
	const applyText = element("p")
	const applyAction = action(
		"",
		() => {
			const { preset, setup } = selected()
			void play(preset, setup)
		},
		"preset-apply-button primary"
	)
	const apply = applyAction.control
	applyBar.append(applyText, applyAction.host)
	let blank: ReturnType<typeof action> | undefined
	if (createChain && !startup) {
		blank = action(
			"Blank chain",
			() =>
				void perform(() =>
					onApply({
						id: "",
						name: "Blank chain",
						category: "",
						description: "",
						useCase: "",
						steps: []
					})
				),
			"preset-blank-chain"
		)
		footer.append(blank.host)
	}
	footer.append(player.live, applyBar)
	if (dialog) {
		footer.slot = "footer"
		surface.append(description)
	}
	surface.append(scroll, footer)
	const open = () => {
		if (!editor) {
			show("list")
		}
		delete footer.dataset.picked
		if (lazy) {
			refresh()
		}
		if (dialog) {
			openDialog(dialog, search)
		} else {
			search.focus({ preventScroll: true })
		}
	}
	if (dialog) {
		if (createChain) {
			const trigger = host as HTMLButtonElement
			trigger.type = "button"
			trigger.className = `preset-browse${createChain ? " secondary-action" : ""}`
			trigger.textContent = "New"
			trigger.onclick = open
			trigger.setAttribute("aria-label", "Add new chain")
		}
		if (lazy) {
			onDialogClose(dialog, () => {
				nav.replaceChildren()
				previewBody.replaceChildren()
			})
		}
		document.body.append(dialog)
	}
	document.body.append(tools, filtersDialog)
	function play(preset?: TransformerPreset, setup?: PresetSetup) {
		player.stop()
		return perform(() => {
			let result: void | Promise<void>
			if (setup) {
				if (onChooseSetup) {
					result = onChooseSetup(setup)
				} else if (manager) {
					result = applySetup(manager, setup, preset?.id)
				} else {
					return
				}
			} else if (preset) {
				// Discovery bookkeeping stays in the browser; callers get the library preset.
				const { saved: _saved, usageId: _usageId, ...plain } = preset as DiscoveryPreset
				result = onApply(plain)
			} else {
				return
			}
			// Saved presets and setups are counted where they are applied (see saved-presets).
			if (!preset || isUserPresetId(preset.id)) {
				return result
			}
			const record = () => recordPresetPlay(preset.id)
			if (result) {
				return Promise.resolve(result).then(record)
			}
			record()
		})
	}
	/** Identifies a card's preset or setup, as `selection` does. */
	function cardId(item: DiscoveryPreset) {
		return `${item.saved === "setup" ? "setup" : "preset"}:${item.id}`
	}
	function selected() {
		const presets: DiscoveryPreset[] = completePresets(library.presets).map((preset) => ({
			...preset,
			audience: presetAudienceFor(preset as SavedPreset),
			...(isUserPresetId(preset.id)
				? {
						saved: "preset" as const,
						usageId: savedPresetUsageId(preset.id),
						savedAt: (preset as SavedPreset).savedAt
					}
				: {})
		}))
		const setup = library.setups.find((item) => `setup:${item.id}` === selection)
		const preset = setup
			? undefined
			: (presets.find((item) => `preset:${item.id}` === selection) ??
				mutopiaPresets.find((item) => `preset:${item.id}` === selection) ??
				presets[0])
		return {
			presets,
			setup: setup ?? (preset && isWorkspacePreset(preset) ? presetSetup(preset) : undefined),
			preset
		}
	}
	/** Rebuild the list and details, keeping the focused card in place on screen. */
	function render() {
		const focused =
			document.activeElement instanceof HTMLElement && nav.contains(document.activeElement)
				? document.activeElement.closest<HTMLElement>("[data-focus-key]")
				: null
		const top = focused?.getBoundingClientRect().top ?? 0
		renderAll()
		if (focused && !focused.isConnected) {
			const { focusKey = "" } = focused.dataset
			const matches = [...nav.querySelectorAll<HTMLElement>("[data-focus-key]")].filter(
				(node) => node.dataset.focusKey === focusKey
			)
			const shelf = focused.dataset.shelf
			const next = matches.find((node) => node.dataset.shelf === shelf) ?? matches[0]
			if (next) {
				next.focus({ preventScroll: true })
				const pane = scroller()
				if (pane) {
					pane.scrollTop += next.getBoundingClientRect().top - top
				}
			}
		}
	}
	function renderAll() {
		updateReset(Boolean(search.value))
		const current = selected()
		const { presets } = current
		let { preset, setup } = current
		const categories = [...new Set(presets.map((item) => item.category))]
		const values = [
			...new Set(categories.map((value) => value.replace(/^Activities · /, ""))),
			...((!createChain || startup) && library.setups.length ? ["Setups"] : [])
		]
		category.populate(everything("All preset types", values))
		const types = [
			...new Set([
				...presets.flatMap((item) => item.steps.map((step) => step.type)),
				...library.setups.flatMap((item) =>
					item.chains.flatMap((chain) => chain.steps.map((step) => step.type))
				)
			])
		].sort((a, b) =>
			(TRANSFORMER_DEFINITIONS[a]?.name ?? a).localeCompare(
				TRANSFORMER_DEFINITIONS[b]?.name ?? b
			)
		)
		transformer.populate(
			everything(
				"All transformers",
				types,
				(type) => TRANSFORMER_DEFINITIONS[type]?.name ?? type
			)
		)
		const matches = (
			item: {
				name: string
				description: string
				category?: string
				useCase?: string
				audience?: DiscoveryPreset["audience"]
				steps?: TransformerPreset["steps"]
			},
			labels: string[] = []
		) =>
			discoveryMatches(
				search.value,
				item.name,
				item.description,
				item.category,
				item.useCase,
				item.audience?.blurb,
				...labels,
				...(item.steps?.flatMap((step) => [
					step.type,
					step.summary,
					TRANSFORMER_DEFINITIONS[step.type]?.name
				]) ?? [])
			)
		const tags = new Map(
			[...presets, ...library.setups].map((item) => [item, presetTags(item)])
		)
		const matchesTags = (item: TransformerPreset | PresetSetup, except?: string) => {
			const groups = new Map<string, string[]>()
			for (const id of selectedTags) {
				if (id === except) {
					continue
				}
				const group = id.split(":")[0]
				groups.set(group, [...(groups.get(group) ?? []), id])
			}
			return [...groups.values()].every((ids) =>
				ids.some((id) => tags.get(item)!.some((tag) => tag.id === id))
			)
		}
		const candidates = presets.filter(
			(item) =>
				matches(
					item,
					tags.get(item)!.map((tag) => tag.label)
				) &&
				(!transformer.value ||
					item.steps.some((step) => step.type === transformer.value)) &&
				(!category.value || item.category.replace(/^Activities · /, "") === category.value)
		)
		const setupCandidates =
			(createChain && !startup) || (category.value && category.value !== "Setups")
				? []
				: library.setups.filter((item) => {
						const steps = item.chains.flatMap((chain) => chain.steps)
						return (
							matches(
								{ ...item, steps },
								tags.get(item)!.map((tag) => tag.label)
							) &&
							(!transformer.value ||
								steps.some((step) => step.type === transformer.value))
						)
					})
		const query = search.value.trim()
		const matchesAudience = (item: DiscoveryPreset, wanted: AudienceFilters) =>
			(item.saved ? matchesSavedFilters : matchesAudienceFilters)(item.audience, wanted)
		const matchesSetupAudience = (item: PresetSetup, wanted: AudienceFilters) =>
			matchesSavedFilters(presetAudienceFor(item as SavedSetup), wanted)
		const tagged = candidates.filter((item) => matchesTags(item))
		const taggedSetups = setupCandidates.filter((item) => matchesTags(item))
		const filtered = rankDiscoveryPresets(
			tagged.filter((item) => matchesAudience(item, audienceFilters)),
			query,
			devices
		)
		const setups = taggedSetups.filter((item) => matchesSetupAudience(item, audienceFilters))
		if (query) {
			setups.sort((a, b) => discoveryRank(query, b.name) - discoveryRank(query, a.name))
		}
		const filtering = Boolean(
			query ||
			category.value ||
			transformer.value ||
			selectedTags.size ||
			Object.values(audienceFilters).some((values) => values.size)
		)
		const mutopiaOnly = view === "mutopia"
		mutopiaBar.hidden = !mutopiaOnly
		filterBody.hidden = mutopiaOnly
		if (mutopiaOnly && mutopiaLoaded) {
			const values = (pick: (piece: MutopiaDiscoveryPreset["mutopia"]) => string) =>
				[...new Set(mutopiaPresets.map((item) => pick(item.mutopia)))]
					.filter(Boolean)
					.sort((a, b) => a.localeCompare(b))
			mutopiaStyle.populate(
				everything(
					"All styles",
					values(({ style }) => style)
				)
			)
			mutopiaComposer.populate(
				everything(
					"All composers",
					values(({ composer }) => composer)
				)
			)
		}
		const existingIds = new Set(filtered.map((item) => item.id))
		const matchingMutopia = mutopiaOnly
			? filterMutopiaPresets(mutopiaPresets, {
					query,
					style: mutopiaStyle.value,
					composer: mutopiaComposer.value,
					sort: (mutopiaSort.value || "title") as "title" | "composer" | "file"
				})
			: query && mutopiaLoaded && !category.value && !transformer.value && !selectedTags.size
				? filterMutopiaPresets(mutopiaPresets, { query }).filter(
						(item) => !existingIds.has(item.id)
					)
				: []
		const displayedPresets = mutopiaOnly ? matchingMutopia : [...filtered, ...matchingMutopia]
		const usage = readPresetUsage()
		const setupCards: DiscoveryPreset[] = setups.map((item) => ({
			...item,
			category: "Setups",
			useCase: "",
			steps: item.chains.flatMap((chain) => chain.steps),
			audience: presetAudienceFor(item as SavedSetup),
			saved: "setup",
			usageId: savedSetupUsageId(item.id),
			savedAt: (item as SavedSetup).savedAt
		}))
		const shelves =
			filtering || view !== "suggested"
				? []
				: buildPresetShelves(
						filtered,
						usage,
						devices,
						newestFirst([...filtered.filter((item) => item.saved), ...setupCards])
					).filter((shelf) => shelf.id !== "all")
		const chosenIsListed =
			!!selection &&
			((preset && displayedPresets.includes(preset)) ||
				(setup && !preset && setups.includes(setup)))
		if (!chosenIsListed) {
			// Start on the first card on show, so the details always describe something in view.
			const lead = shelves[0]?.presets[0] ?? displayedPresets[0] ?? setupCards[0]
			selection = lead ? cardId(lead) : ""
			;({ preset, setup } = lead ? selected() : { preset: undefined, setup: undefined })
		}
		const availableTags = [
			...new Map([...tags.values()].flat().map((tag) => [tag.id, tag])).values()
		].sort((a, b) => a.label.localeCompare(b.label))
		populateTags(availableTags)
		for (const [id, choice] of tagChoices) {
			choice.setCount(
				[...candidates, ...setupCandidates].filter(
					(item) =>
						tags.get(item)!.some((value) => value.id === id) && matchesTags(item, id)
				).length
			)
		}
		for (const { group, items } of audienceGroups) {
			for (const { value, setCount } of items) {
				const wanted = { ...audienceFilters, [group]: new Set([value]) }
				setCount(
					tagged.filter((item) => matchesAudience(item, wanted)).length +
						taggedSetups.filter((item) => matchesSetupAudience(item, wanted)).length
				)
			}
		}
		renderActiveFilters(availableTags)
		const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`
		resultCount.textContent = mutopiaOnly
			? mutopiaLoading
				? "Loading scores…"
				: mutopiaError || plural(matchingMutopia.length, "score")
			: [
					plural(displayedPresets.length, "preset"),
					...(setups.length ? [plural(setups.length, "setup")] : [])
				].join(" · ")
		showResults.control.textContent = `Show ${resultCount.textContent}`
		filterStatus.textContent = resultCount.textContent
		nav.replaceChildren()
		const card = (item: DiscoveryPreset, shelf: string) => {
			const id = cardId(item)
			const node = element("li", "preset-card")
			const focusable = (control: Element | null, name: string) => {
				if (control instanceof HTMLElement) {
					control.dataset.focusKey = `${name} ${id}`
					control.dataset.shelf = shelf
				}
			}
			const listen = player.listenButton(playable(item, id))
			focusable(listen.querySelector("button"), "listen")
			const inspect = element("button", "preset-card-inspect")
			inspect.type = "button"
			inspect.onclick = () => choose(id)
			inspect.dataset.presetId = id
			inspect.disabled = busy
			inspect.setAttribute("aria-current", String(id === selection))
			inspect.append(element("span", "preset-card-title", item.name))
			const blurb = item.audience?.blurb || item.description
			if (blurb) {
				inspect.append(element("span", "preset-card-blurb", blurb))
			}
			const needs = createPresetNeeds(item.audience, devices)
			if (needs) {
				inspect.append(needs)
			}
			focusable(inspect, "inspect")
			const starred = usage.favourites.includes(usageKey(item))
			const favourite = action(
				starred ? "★" : "☆",
				() => toggleFavouritePreset(usageKey(item)),
				"preset-favourite"
			)
			favourite.control.setAttribute("aria-label", `Favourite ${item.name}`)
			favourite.control.setAttribute("aria-pressed", String(starred))
			favourite.control.disabled = busy
			focusable(favourite.control, "favourite")
			node.append(listen, inspect, favourite.host)
			return node
		}
		/** A titled list, with a button beside the title when there is more to show. */
		const addShelf = (title: string, items: DiscoveryPreset[], more?: HTMLElement) => {
			const section = element("section", "preset-shelf")
			const heading = element("div", "preset-shelf-heading")
			const rows = element("ul", "preset-card-grid")
			rows.setAttribute("role", "list")
			heading.append(element("h3", "", title))
			rows.append(...items.map((item) => card(item, title)))
			section.append(heading, rows)
			if (more) {
				heading.append(more)
			}
			nav.append(section)
			return section
		}
		const focusRow = (title: string, index: number) => {
			const shelf = [...nav.querySelectorAll(".preset-shelf")].find(
				(node) => node.querySelector("h3")?.textContent === title
			)
			shelf
				?.querySelectorAll<HTMLElement>(".preset-card-inspect")
				.item(index)
				?.focus({ preventScroll: index > 0 })
		}
		const addSection = (title: string, items: DiscoveryPreset[]) => {
			const limit = filtering ? RESULTS_LIMIT : SHELF_LIMIT
			const expanded = expandedShelves.has(title)
			if (items.length <= limit) {
				addShelf(title, items)
				return
			}
			const toggle = action(
				expanded ? "Show fewer" : `Show all ${items.length}`,
				() => {
					if (expanded) {
						expandedShelves.delete(title)
					} else {
						expandedShelves.add(title)
					}
					render()
					// Carry on from the first preset that was hidden, or go back to the first of all.
					focusRow(title, expanded ? 0 : limit)
				},
				"preset-show-all"
			)
			toggle.control.setAttribute("aria-label", `${toggle.control.textContent} in ${title}`)
			addShelf(title, expanded ? items : items.slice(0, limit), toggle.host)
		}
		const addMutopiaSection = (title: string, items: MutopiaDiscoveryPreset[]) => {
			const visible = items.slice(0, mutopiaLimit)
			const section = addShelf(title, visible)
			if (visible.length < items.length) {
				const showMore = action(
					`Show more (${visible.length} of ${items.length})`,
					() => {
						mutopiaLimit += RESULTS_LIMIT
						render()
						focusRow(title, visible.length)
					},
					"preset-show-all"
				)
				section.append(showMore.host)
			}
		}
		if (mutopiaOnly) {
			if (matchingMutopia.length) {
				addMutopiaSection(MUTOPIA_TITLE, matchingMutopia)
			} else if (!mutopiaLoading) {
				nav.append(
					element(
						"p",
						"preset-no-results",
						mutopiaError ||
							"No matching scores. Try another composer, title, opus or filename."
					)
				)
			}
		} else if (filtering) {
			if (filtered.length) {
				addSection(RESULTS_TITLE, filtered)
			}
			if (matchingMutopia.length) {
				addMutopiaSection(MUTOPIA_TITLE, matchingMutopia)
			}
		} else if (view === "all") {
			for (const name of categories) {
				addSection(
					name,
					filtered.filter((item) => item.category === name)
				)
			}
		} else {
			for (const shelf of shelves) {
				addSection(shelf.title, shelf.presets)
			}
		}
		if (!mutopiaOnly && setupCards.length && (filtering || view === "all")) {
			addSection("Setups · multiple chains", setupCards)
		}
		if (!mutopiaOnly && !displayedPresets.length && !setups.length) {
			nav.append(
				element(
					"p",
					"preset-no-results",
					"No matching presets. Try a different search, or remove a filter."
				)
			)
		}
		renderPreview(preset, setup)
	}
	/** What a row or the details need to let someone hear a preset or setup. */
	function playable(item: DiscoveryPreset | PresetSetup, id: string): Playable {
		const setup = library.setups.find((entry) => `setup:${entry.id}` === id)
		return {
			id,
			name: item.name,
			getSetup: () => setup ?? presetSetup(item as DiscoveryPreset)
		}
	}
	/** Show a preset's details. The list stays as it is, so its focus and position do too. */
	function choose(id: string) {
		footer.dataset.picked = ""
		show("details")
		select(id)
		// "Back" shows only when the details have replaced the list.
		if (back.host.offsetWidth) {
			back.control.focus()
		}
	}
	function select(id: string) {
		selection = id
		editor = null
		message = ""
		for (const node of nav.querySelectorAll<HTMLElement>("[data-preset-id]")) {
			node.setAttribute("aria-current", String(node.dataset.presetId === id))
		}
		const { preset, setup } = selected()
		renderPreview(preset, setup)
		preview.scrollTop = 0
	}
	function renderPreview(preset?: DiscoveryPreset, setup?: PresetSetup) {
		if (editor) {
			show("editor")
		} else if (scroll.dataset.pane === "editor") {
			show("details")
		}
		back.control.textContent = editor ? "Cancel and go back" : "Back to presets"
		if (editor || (!preset && !setup)) {
			player.stop()
		}
		// The player moves into each new set of details, which would drop its focus.
		const focused = player.element.contains(document.activeElement)
			? (document.activeElement as HTMLElement)
			: null
		previewBody.replaceChildren()
		if (editor) {
			const editing = editor
			const form = element("form", "preset-editor")
			const title = `Edit ${editing.kind === "presets" ? "preset" : "setup"} JSON`
			const { host: textHost, control: text } = gadgetTextarea(title, 20)
			text.required = true
			text.spellcheck = false
			text.value = editing.json
			text.oninput = () => {
				editing.json = text.value
			}
			const save = action("Save changes", () => {}, "primary")
			save.control.type = "submit"
			const actions = element("div", "preset-item-actions")
			actions.append(
				save.host,
				action("Cancel edit", () => {
					editor = null
					render()
					preview.focus({ preventScroll: true })
				}).host
			)
			form.append(
				element("h3", "", title),
				textHost,
				element(
					"p",
					"",
					"Change the name, description, category, use case or transformer settings. IDs remain stable when editing."
				),
				actions
			)
			form.onsubmit = (event) => {
				event.preventDefault()
				run(() => {
					const item = { ...JSON.parse(editing.json), id: editing.id }
					if (editing.kind === "presets") {
						updatePreset(item)
					} else {
						const latest = readLibrary()
						latest.setups = latest.setups.map((setup) =>
							setup.id === editing.id ? item : setup
						)
						writeLibrary(latest)
					}
					selection = `${editing.kind === "presets" ? "preset" : "setup"}:${item.id}`
					editor = null
					undo = null
					message = "Changes saved in this browser. Save to file for a portable copy."
				})
			}
			previewBody.append(form)
			// Start at the top of the document, not at its last line.
			text.setSelectionRange(0, 0)
			text.focus()
		} else {
			if (preset) {
				player.show(playable(preset, cardId(preset)), createPresetArtwork({ preset }))
				previewBody.append(createPresetDetails(preset, player.element))
			}
			if (setup && !preset) {
				const article = element("article", "preset-details")
				player.show(
					playable(setup, `setup:${setup.id}`),
					createPresetArtwork({
						preset: { ...setup, steps: setup.chains.flatMap((chain) => chain.steps) }
					})
				)
				article.append(
					element("h3", "", setup.name),
					element(
						"p",
						"",
						setup.description ||
							"A snapshot of chains, device settings and shared routing."
					),
					player.element,
					element("h4", "", `${setup.chains.length} chains`)
				)
				const list = element("ul")
				for (const chain of setup.chains) {
					list.append(
						element(
							"li",
							"",
							`${chain.options.name || chain.id} · ${chain.steps.length} transformers`
						)
					)
				}
				article.append(
					list,
					element(
						"p",
						"",
						"Loading replaces all current chains and routing. Save your current setup first if you want to keep it."
					)
				)
				previewBody.append(article)
			}
			if (preset && completePresets([]).some((item) => item.id === preset.id)) {
				const link = element("a", "preset-link", "Open this preset’s own page")
				link.href = `${import.meta.env.BASE_URL}${builtinPresetRoute(preset)}/`
				previewBody.append(link)
			}
			if (!preset && !setup) {
				previewBody.append(
					element(
						"p",
						"",
						library.presets.length || library.setups.length
							? "Choose a preset to see what it does."
							: "Your library is empty. Create a preset or import a JSON file to get started."
					)
				)
			}
			const item = setup ?? preset
			if (
				item &&
				!preset?.id.startsWith("activity:") &&
				(!preset || !isWorkspacePreset(preset))
			) {
				const kind = setup ? "setups" : "presets"
				const manage = gadgetPopover(`Manage this ${setup ? "setup" : "preset"}`)
				manage.host.classList.add("preset-item-tools")
				const actions = element("div", "preset-library-actions")
				actions.append(
					action("Save selected to file", () =>
						run(() => downloadLibrary(exportLibrary(preset?.id, setup?.id), item.name))
					).host,
					action("Edit JSON", () => {
						editor = { kind, id: item.id, json: JSON.stringify(item, null, 2) }
						render()
					}).host
				)
				if (preset) {
					actions.append(
						action("Duplicate preset", () => {
							editor = {
								kind: "presets",
								id: crypto.randomUUID(),
								json: JSON.stringify(
									{ ...preset, name: `${preset.name} copy` },
									null,
									2
								)
							}
							render()
						}).host
					)
				}
				actions.append(
					action(`Delete ${setup ? "setup" : "preset"}`, () => {
						run(() => {
							const before = exportLibrary(
								kind === "presets" ? item.id : undefined,
								kind === "setups" ? item.id : undefined
							)
							deleteLibraryItem(kind, item.id)
							undo = before
							selection = ""
							editor = null
							message = "Deleted from your library. Undo this in Library options."
						})
						preview.focus({ preventScroll: true })
					}).host
				)
				for (const node of actions.querySelectorAll("button")) {
					node.disabled = busy || !!storageError
				}
				manage.content.append(actions)
				previewBody.append(manage.host)
			}
		}
		focused?.focus({ preventScroll: true })
		const nextStatus = storageError || message
		status.hidden = !nextStatus
		status.setAttribute("role", storageError ? "alert" : "status")
		status.setAttribute("aria-live", storageError ? "assertive" : "polite")
		status.textContent = nextStatus
		libraryStatus.hidden = !nextStatus
		libraryStatus.setAttribute("role", storageError ? "alert" : "status")
		libraryStatus.setAttribute("aria-live", storageError ? "assertive" : "polite")
		libraryStatus.textContent = nextStatus
		undoButton.host.hidden = !undo
		for (const node of toolActions.querySelectorAll("button")) {
			node.disabled = busy || !!storageError
		}
		if (blank) {
			blank.control.disabled = busy
		}
		applyBar.hidden = !!editor || (!preset && !setup)
		footer.hidden = !!editor || (applyBar.hidden && !blank)
		applyText.replaceChildren(
			element("strong", "", (preset ?? setup)?.name),
			element(
				"span",
				"",
				startup
					? ""
					: setup
						? "Replaces all your chains."
						: createChain
							? "Adds a chain. Your others stay as they are."
							: "Replaces transformers on this chain. Your input and instrument stay connected."
			)
		)
		apply.disabled = busy || !!storageError || (!!setup && !manager && !onChooseSetup)
		apply.textContent = busy
			? startup
				? "Starting…"
				: "Applying…"
			: startup
				? "Start preset"
				: setup
					? "Replace workspace"
					: createChain
						? "Add chain"
						: "Apply preset"
		setButtonBusy(apply, busy)
	}
	const refresh = () => {
		player.forget()
		try {
			library = readLibrary()
			storageError = ""
		} catch (error) {
			storageError = error instanceof Error ? error.message : "Preset storage is unavailable"
		}
		render()
	}
	const onExternalRefresh = () => {
		if (lazy && dialog && !isDialogOpen(dialog)) {
			return
		}
		refresh()
	}
	window.addEventListener(EVENT_PRESET_LIBRARY_UPDATED, onExternalRefresh)
	window.addEventListener(EVENT_STORAGE, onExternalRefresh)
	window.addEventListener(EVENT_PRESET_USAGE_CHANGED, onExternalRefresh)
	const updateDevices = () => {
		void detectPresetDevices().then((next) => {
			if (!destroyed) {
				devices = next
				render()
			}
		})
	}
	window.addEventListener(EVENT_GAMEPAD_CONNECTED, updateDevices)
	window.addEventListener(EVENT_GAMEPAD_DISCONNECTED, updateDevices)
	navigator.mediaDevices?.addEventListener(EVENT_DEVICE_CHANGE, updateDevices)
	updateDevices()
	if (!lazy || !dialog) {
		refresh()
	}
	return {
		element: host,
		open,
		/** Silence any preset being listened to. */
		stopListening: () => player.stop(),
		destroy() {
			destroyed = true
			player.destroy()
			window.removeEventListener(EVENT_PRESET_LIBRARY_UPDATED, onExternalRefresh)
			window.removeEventListener(EVENT_STORAGE, onExternalRefresh)
			window.removeEventListener(EVENT_PRESET_USAGE_CHANGED, onExternalRefresh)
			window.removeEventListener(EVENT_GAMEPAD_CONNECTED, updateDevices)
			window.removeEventListener(EVENT_GAMEPAD_DISCONNECTED, updateDevices)
			navigator.mediaDevices?.removeEventListener(EVENT_DEVICE_CHANGE, updateDevices)
			for (const gadget of [tools, filtersDialog, dialog]) {
				if (gadget && isDialogOpen(gadget)) {
					closeDialog(gadget)
				}
			}
			tools.remove()
			filtersDialog.remove()
			dialog?.remove()
			host.remove()
		}
	}
}