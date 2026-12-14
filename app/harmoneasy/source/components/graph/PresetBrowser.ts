import type IOChainManager from "audiobus/io/IO-chain-manager"
import type { TransformerPreset, PresetSetup, PresetLibrary } from "audiobus/io/preset-library"
import {
	EVENT_CLOSE,
	EVENT_CHECKED_CHANGE,
	EVENT_GAMEPAD_CONNECTED,
	EVENT_GAMEPAD_DISCONNECTED,
	EVENT_DEVICE_CHANGE,
	EVENT_TOGGLE,
	EVENT_PRESET_LIBRARY_UPDATED,
	EVENT_STORAGE
} from "audiobus/events/event-constants"
import { createPresetDetails, createAudienceBadges } from "./PresetDetails"
import { createPresetArtwork } from "./PresetArtwork"
import { completePresets, presetSetup } from "./preset-catalogue"
import { presetTags } from "./preset-tags"
import {
	gadgetInput,
	gadgetSelect,
	gadgetCheckbox,
	gadgetFile,
	gadgetTextarea
} from "audiobus/io/device-controls"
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
import { element, button, searchReset } from "./dom"
import { setButtonBusy } from "../../libs/loader"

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
	let allOpen = false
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
	const dialog = startup ? null : element("dialog", "preset-browser")
	const surface = dialog ?? host
	const titleId = `preset-title-${crypto.randomUUID()}`
	surface.setAttribute("aria-labelledby", titleId)
	const close = () => dialog?.close()
	const header = element("header")
	const heading = element("div")
	const title = element("h2", "", "Browse presets")
	title.id = titleId
	heading.append(
		title,
		element(
			"p",
			"",
			createChain
				? "Choose a preset for your new chain, or start with a blank chain."
				: "Choose a preset, explore its pattern, then apply it to your chain."
		)
	)
	header.append(heading)
	if (!startup) {
		const dismiss = button("", close, "close-icon tertiary")
		dismiss.setAttribute("aria-label", "Close presets")
		header.append(dismiss)
	}
	const scroll = element("div", "preset-browser-scroll")
	const toolbar = element("div", "preset-browser-toolbar")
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
	if (createChain && !startup) {
		header.append(
			button(
				"Create blank chain",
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
					)
			)
		)
	}
	const searchLabel = element("div", "preset-search")
	const searchField = gadgetInput("Search presets")
	const search = searchField.control
	search.type = "search"
	search.placeholder = "Search sounds, moods or ideas…"
	search.autofocus = startup
	search.setAttribute("aria-label", "Search presets")
	searchLabel.append(searchField.host)
	const advanced = element("details", "preset-advanced")
	advanced.append(element("summary", "", "Advanced"))
	const advancedFilters = element("div", "preset-advanced-filters")
	advanced.append(advancedFilters)
	const makeFilter = (name: string, all: string) => {
		const label = element("div", "preset-filter")
		advancedFilters.append(label)
		let previous = ""
		return {
			value: "",
			populate(values: { name: string; value: string }[]) {
				const signature = JSON.stringify([this.value, values])
				if (signature === previous) {
					return
				}
				previous = signature
				label.replaceChildren(
					gadgetSelect(
						name,
						[{ name: all, value: "" }, ...values],
						this.value,
						(value) => {
							this.value = value
							render()
						}
					).host
				)
			}
		}
	}
	toolbar.append(searchLabel)
	const category = makeFilter("Preset type", "All preset types")
	const transformer = makeFilter("Transformer", "All transformers")
	const audienceChips = element("div", "preset-audience-filters")
	for (const [group, choices] of Object.entries(AUDIENCE_FILTERS)) {
		const fieldset = element("fieldset")
		fieldset.append(
			element(
				"legend",
				"",
				{ players: "Players", ages: "Age", devices: "Devices", needs: "Needs" }[group]
			)
		)
		for (const [value, label] of choices) {
			const chip = gadgetCheckbox(label, false)
			chip.host.classList.add("preset-audience-chip")
			chip.control.dataset.audienceFilter = `${group}:${value}`
			chip.control.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
				const values = audienceFilters[group as keyof AudienceFilters]
				if ((event as CustomEvent<{ value: boolean }>).detail?.value) {
					values.add(value)
				} else {
					values.delete(value)
				}
				render()
			})
			fieldset.append(chip.host)
		}
		audienceChips.append(fieldset)
	}
	toolbar.append(advanced)
	const selectedTags = new Set<string>()
	const tagFilters = element("details", "preset-tags")
	const tagSummary = element("summary", "", "Filter by tags")
	const tagGroups = element("div", "preset-tag-groups")
	tagFilters.append(tagSummary, tagGroups)
	advanced.append(tagFilters)
	search.oninput = () => render()
	const updateReset = searchReset(searchLabel, search, () => {
		search.value = category.value = transformer.value = ""
		selectedTags.clear()
		for (const values of Object.values(audienceFilters)) {
			values.clear()
		}
		for (const chip of audienceChips.querySelectorAll<HTMLElement & { checked: boolean }>(
			"ui-checkbox"
		)) {
			chip.checked = false
			chip.removeAttribute("default-checked")
		}
		render()
	})
	const resultCount = element("p", "preset-library-note")
	resultCount.setAttribute("role", "status")
	const tools = element("dialog", "preset-library-dialog")
	const toolsTitle = element("h2", "", "Library options")
	toolsTitle.id = `library-title-${crypto.randomUUID()}`
	tools.setAttribute("aria-labelledby", toolsTitle.id)
	const toolsHeader = element("header")
	const dismissTools = button("", () => tools.close(), "close-icon tertiary")
	dismissTools.setAttribute("aria-label", "Close library options")
	toolsHeader.append(toolsTitle, dismissTools)
	const openTools = button("Library options", () => tools.showModal(), "preset-library-trigger")
	openTools.setAttribute("aria-haspopup", "dialog")
	tools.addEventListener(EVENT_CLOSE, () => {
		if (!destroyed && openTools.isConnected) {
			openTools.focus()
		}
	})
	dialog?.addEventListener(EVENT_CLOSE, () => {
		if (tools.open) {
			tools.close()
		}
	})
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
	const saveSetupButton = element("button", "", "Save setup")
	saveSetupButton.type = "submit"
	saveForm.append(
		setupField.host,
		saveSetupButton,
		button("Cancel", () => {
			saveForm.hidden = true
			saveCurrentBtn?.focus()
		})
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
		button("Save library to file", () => run(() => downloadLibrary(exportLibrary()))),
		fileHost,
		button("New preset", () => {
			const item: TransformerPreset = {
				id: crypto.randomUUID(),
				name: "New preset",
				category: "My presets",
				description: "",
				useCase: "",
				steps: []
			}
			editor = { kind: "presets", id: item.id, json: JSON.stringify(item, null, 2) }
			tools.close()
			message = ""
			render()
		})
	)
	let saveCurrentBtn: HTMLButtonElement | undefined
	if (manager) {
		saveCurrentBtn = button("Save current setup", () => {
			setupName.value = "My setup"
			saveForm.hidden = false
			setupName.focus()
		})
		toolActions.append(saveCurrentBtn)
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
	const publishSubmit = element("button", "", "Download preset JSON")
	publishSubmit.type = "submit"
	publishForm.append(
		publishHint,
		publishSubmit,
		button("Cancel", () => {
			publishForm.hidden = true
			exportPublishBtn?.focus()
		})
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
		exportPublishBtn = button("Export preset for publishing", () => {
			publishForm.hidden = false
			publishName.focus()
		})
		toolActions.append(exportPublishBtn)
	}
	const undoButton = button("Undo delete", () =>
		run(() => {
			if (undo) {
				importLibrary(undo)
			}
			undo = null
			message = "Deletion undone."
		})
	)
	toolActions.append(undoButton)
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
	tools.append(toolsHeader, toolsBody)
	const status = element("p", "preset-library-note")
	status.setAttribute("role", "status")
	const content = element("div", "preset-browser-content")
	const nav = element("nav")
	nav.setAttribute("aria-label", "Preset sections")
	const preview = element("div", "preset-preview")
	content.append(nav, preview)
	const meta = element("div", "preset-browser-meta")
	meta.append(resultCount, openTools)
	scroll.append(toolbar, audienceChips, meta, status, content)
	const footer = element("footer", "preset-apply-bar")
	const applyText = element("p")
	const apply = button(
		"",
		() => {
			const { preset, setup } = selected()
			void play(preset, setup)
		},
		"preset-apply-button primary"
	)
	footer.append(applyText, apply)
	surface.append(header, scroll, footer)
	const open = () => {
		if (lazy) {
			refresh()
		}
		dialog?.showModal()
		search.focus({ preventScroll: true })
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
			dialog.addEventListener(EVENT_CLOSE, () => {
				nav.replaceChildren()
				preview.replaceChildren()
			})
		}
		document.body.append(dialog)
	}
	document.body.append(tools)
	function play(preset?: TransformerPreset, setup?: PresetSetup) {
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
			: (presets.find((item) => `preset:${item.id}` === selection) ?? presets[0])
		return {
			presets,
			setup: setup ?? (preset && isWorkspacePreset(preset) ? presetSetup(preset) : undefined),
			preset
		}
	}
	function render() {
		updateReset(
			Boolean(
				search.value ||
				category.value ||
				transformer.value ||
				selectedTags.size ||
				Object.values(audienceFilters).some((values) => values.size)
			)
		)
		const current = selected()
		const { presets } = current
		let { preset, setup } = current
		const categories = [...new Set(presets.map((item) => item.category))]
		const values = [
			...new Set(categories.map((value) => value.replace(/^Activities · /, ""))),
			...((!createChain || startup) && library.setups.length ? ["Setups"] : [])
		]
		category.populate(values.map((value) => ({ name: value, value })))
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
			types.map((type) => ({
				name: TRANSFORMER_DEFINITIONS[type]?.name ?? type,
				value: type
			}))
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
		const filtered = rankDiscoveryPresets(
			candidates.filter(
				(item) =>
					matchesTags(item) &&
					(item.saved ? matchesSavedFilters : matchesAudienceFilters)(
						item.audience,
						audienceFilters
					)
			),
			query,
			devices
		)
		const setups = setupCandidates.filter(
			(item) =>
				matchesTags(item) &&
				matchesSavedFilters(presetAudienceFor(item as SavedSetup), audienceFilters)
		)
		if (query) {
			setups.sort((a, b) => discoveryRank(query, b.name) - discoveryRank(query, a.name))
		}
		if ((!preset || !filtered.includes(preset)) && (!setup || !setups.includes(setup))) {
			preset = filtered[0]
			setup = preset
				? isWorkspacePreset(preset)
					? presetSetup(preset)
					: undefined
				: setups[0]
			selection = preset ? `preset:${preset.id}` : setup ? `setup:${setup.id}` : ""
		}
		const availableTags = [
			...new Map([...tags.values()].flat().map((tag) => [tag.id, tag])).values()
		]
		tagSummary.textContent = selectedTags.size
			? `Tags · ${[...selectedTags].map((id) => availableTags.find((tag) => tag.id === id)?.label ?? id).join(", ")}`
			: "Filter by tags"
		tagGroups.replaceChildren()
		for (const group of ["Inputs", "Sounds", "Guitar", "Styles", "Tags"]) {
			const groupTags = availableTags
				.filter((tag) => tag.group === group)
				.sort((a, b) => a.label.localeCompare(b.label))
			if (!groupTags.length) {
				continue
			}
			const fieldset = element("fieldset")
			fieldset.append(element("legend", "", group))
			for (const tag of groupTags) {
				const count = [...candidates, ...setupCandidates].filter(
					(item) =>
						tags.get(item)!.some((value) => value.id === tag.id) &&
						matchesTags(item, tag.id)
				).length
				const choice = gadgetCheckbox(`${tag.label} (${count})`, selectedTags.has(tag.id))
				const chip = choice.host
				chip.classList.add("preset-tag")
				choice.control.dataset.tag = tag.id
				choice.control.setAttribute("aria-pressed", String(selectedTags.has(tag.id)))
				choice.control.setAttribute("aria-disabled", String(busy))
				choice.control.addEventListener(EVENT_CHECKED_CHANGE, (event) => {
					if (busy) {
						return
					}
					if ((event as CustomEvent<{ value: boolean }>).detail?.value) {
						selectedTags.add(tag.id)
					} else {
						selectedTags.delete(tag.id)
					}
					render()
					tagGroups
						.querySelector<HTMLElement>(`[data-tag="${CSS.escape(tag.id)}"]`)
						?.focus({ preventScroll: true })
				})
				fieldset.append(chip)
			}
			tagGroups.append(fieldset)
		}
		resultCount.textContent = `${filtered.length} presets · ${setups.length} setups`
		nav.replaceChildren()
		const choose = (id: string) => {
			selection = id
			editor = null
			message = ""
			render()
			nav.querySelector<HTMLButtonElement>(`[data-preset-id="${CSS.escape(id)}"]`)?.focus({
				preventScroll: true
			})
			if (window.matchMedia("(max-width: 640px)").matches) {
				const motion = document.documentElement.dataset.reducedMotion
				const reduceMotion =
					motion === "reduce" ||
					(motion !== "allow" &&
						window.matchMedia("(prefers-reduced-motion: reduce)").matches)
				preview.scrollIntoView?.({
					block: "start",
					behavior: reduceMotion ? "instant" : "smooth"
				})
			}
		}
		const usage = readPresetUsage()
		const card = (item: DiscoveryPreset, id: string, active: boolean) => {
			const node = element("article", "preset-card")
			const inspect = button("", () => choose(id), "preset-card-inspect")
			inspect.dataset.presetId = id
			inspect.disabled = busy
			inspect.setAttribute("aria-current", active ? "true" : "false")
			inspect.setAttribute("aria-label", `Explore ${item.name}`)
			inspect.append(
				createPresetArtwork({ preset: item }),
				element("span", "preset-card-title", item.name)
			)
			const starred = usage.favourites.includes(usageKey(item))
			const favourite = button(
				starred ? "★" : "☆",
				() => toggleFavouritePreset(usageKey(item)),
				"preset-favourite"
			)
			favourite.setAttribute("aria-label", `Favourite ${item.name}`)
			favourite.setAttribute("aria-pressed", String(starred))
			favourite.disabled = busy
			const action = button(
				id.startsWith("setup:") || isWorkspacePreset(item) ? "Play" : "Apply",
				() => {
					selection = id
					const chosen = selected()
					void play(chosen.preset, chosen.setup)
				},
				"preset-card-play primary"
			)
			action.setAttribute("aria-label", `${action.textContent} ${item.name}`)
			action.disabled =
				busy ||
				!!storageError ||
				((id.startsWith("setup:") || isWorkspacePreset(item)) && !manager && !onChooseSetup)
			const actions = element("div", "preset-card-actions")
			actions.append(favourite, action)
			node.append(
				inspect,
				element("p", "preset-card-blurb", item.audience?.blurb || item.description),
				createAudienceBadges(item.audience),
				actions
			)
			return node
		}
		const addSection = (title: string, items: DiscoveryPreset[], parent: HTMLElement = nav) => {
			const section = element("section", "preset-shelf")
			section.append(element("h3", "", title))
			const grid = element("div", "preset-card-grid")
			const visible =
				parent === nav && !filtering && !expandedShelves.has(title)
					? items.slice(0, 8)
					: items
			for (const item of visible) {
				const isSetup = item.saved === "setup"
				grid.append(
					card(
						item,
						`${isSetup ? "setup" : "preset"}:${item.id}`,
						(isSetup ? setup?.id : preset?.id) === item.id
					)
				)
			}
			section.append(grid)
			if (visible.length < items.length) {
				section.append(
					button(
						`Show all ${items.length}`,
						() => {
							expandedShelves.add(title)
							render()
						},
						"preset-show-all"
					)
				)
			}
			parent.append(section)
		}
		const filtering = Boolean(
			query ||
			category.value ||
			transformer.value ||
			selectedTags.size ||
			Object.values(audienceFilters).some((values) => values.size)
		)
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
		if (filtering) {
			if (filtered.length) {
				addSection("Search results", filtered)
			}
		} else {
			const mine = newestFirst([...filtered.filter((item) => item.saved), ...setupCards])
			for (const shelf of buildPresetShelves(filtered, usage, devices, mine)) {
				if (shelf.id !== "all") {
					addSection(shelf.title, shelf.presets)
					continue
				}
				const all = element("details", "preset-all")
				all.append(element("summary", "", `All presets · ${shelf.presets.length}`))
				const populateAll = () => {
					if (all.children.length > 1) {
						return
					}
					all.append(element("h3", "", "Everything"))
					for (const name of categories) {
						addSection(
							name,
							shelf.presets.filter((item) => item.category === name),
							all
						)
					}
				}
				all.open = allOpen
				if (allOpen) {
					populateAll()
				}
				all.addEventListener(EVENT_TOGGLE, () => {
					allOpen = all.open
					if (allOpen) {
						populateAll()
					}
				})
				nav.append(all)
			}
		}
		if (setups.length) {
			const section = element("section")
			section.append(element("h3", "", "Setups · multiple chains"))
			for (const item of setupCards) {
				section.append(card(item, `setup:${item.id}`, setup?.id === item.id))
			}
			nav.append(section)
		}
		if (!filtered.length && !setups.length) {
			nav.append(
				element(
					"p",
					"preset-no-results",
					"No matching presets. Try a different search or filter."
				)
			)
		}
		preview.replaceChildren()
		if (editor) {
			const editing = editor
			const form = element("form", "preset-editor")
			const label = element(
				"label",
				"",
				`Edit ${editing.kind === "presets" ? "preset" : "setup"} JSON`
			)
			const { host: textHost, control: text } = gadgetTextarea("Edit JSON", 20)
			text.required = true
			text.spellcheck = false
			text.value = editing.json
			text.oninput = () => {
				editing.json = text.value
			}
			label.append(textHost)
			const save = element("button", "", "Save changes")
			save.type = "submit"
			form.append(
				label,
				element(
					"p",
					"",
					"Change the name, description, category, use case or transformer settings. IDs remain stable when editing."
				),
				save,
				button("Cancel edit", () => {
					editor = null
					render()
					preview.querySelector<HTMLElement>("summary, button, a")?.focus()
				})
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
			preview.append(form)
			text.focus()
		} else {
			if (preset) {
				const article = createPresetDetails(preset)
				const playButton = button(
					isWorkspacePreset(preset) ? "Play" : "Apply",
					() => void play(preset, setup),
					"preset-preview-play primary"
				)
				playButton.disabled =
					busy || !!storageError || (!!setup && !manager && !onChooseSetup)
				article.querySelector(".preset-steps")?.before(playButton)
				preview.append(article)
			}
			if (setup && !preset) {
				const article = element("article", "preset-details")
				article.append(
					createPresetArtwork({
						preset: { ...setup, steps: setup.chains.flatMap((chain) => chain.steps) }
					}),
					element("span", "preset-category", "Workspace setup"),
					element("h3", "", setup.name),
					element(
						"p",
						"",
						setup.description ||
							"A snapshot of chains, device settings and shared routing."
					),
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
				preview.append(article)
			}
			if (preset && completePresets([]).some((item) => item.id === preset.id)) {
				const link = element("a", "preset-library-note", "Open this preset by URL")
				link.href = `${import.meta.env.BASE_URL}${builtinPresetRoute(preset)}/`
				preview.append(link)
			}
			if (!preset && !setup) {
				preview.append(
					element(
						"p",
						"",
						"Your library is empty. Create a preset or import a JSON file to get started."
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
				const details = element("details", "preset-item-tools")
				details.append(element("summary", "", `Manage this ${setup ? "setup" : "preset"}`))
				const actions = element("div", "preset-item-actions")
				actions.append(
					button("Save selected to file", () =>
						run(() => downloadLibrary(exportLibrary(preset?.id, setup?.id), item.name))
					),
					button("Edit JSON", () => {
						editor = { kind, id: item.id, json: JSON.stringify(item, null, 2) }
						render()
					})
				)
				if (preset) {
					actions.append(
						button("Duplicate preset", () => {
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
						})
					)
				}
				actions.append(
					button(`Delete ${setup ? "setup" : "preset"}`, () =>
						run(() => {
							const before = exportLibrary(
								kind === "presets" ? item.id : undefined,
								kind === "setups" ? item.id : undefined
							)
							deleteLibraryItem(kind, item.id)
							undo = before
							selection = ""
							editor = null
							message = "Deleted from your library. You can undo this change."
						})
					)
				)
				for (const node of actions.querySelectorAll("button")) {
					node.disabled = busy || !!storageError
				}
				details.append(actions)
				preview.append(details)
			}
		}
		const nextStatus = storageError || message
		status.hidden = !nextStatus
		status.setAttribute("role", storageError ? "alert" : "status")
		status.setAttribute("aria-live", storageError ? "assertive" : "polite")
		status.textContent = nextStatus
		libraryStatus.hidden = !nextStatus
		libraryStatus.setAttribute("role", storageError ? "alert" : "status")
		libraryStatus.setAttribute("aria-live", storageError ? "assertive" : "polite")
		libraryStatus.textContent = nextStatus
		undoButton.hidden = !undo
		for (const node of toolActions.querySelectorAll("button")) {
			node.disabled = busy || !!storageError
		}
		for (const node of toolbar.querySelectorAll<HTMLButtonElement>(":scope > button")) {
			node.disabled = busy
		}
		footer.hidden = !!editor || (!preset && !setup)
		applyText.textContent = startup
			? ((preset ?? setup)?.name ?? "")
			: setup
				? "Replaces every chain and its routing."
				: createChain
					? "Creates a new chain with this preset."
					: "Replaces transformers on this chain. Your input and instrument stay connected."
		apply.disabled = busy || !!storageError || (!!setup && !manager && !onChooseSetup)
		apply.textContent = busy
			? startup
				? "Starting…"
				: "Applying…"
			: startup
				? "Start preset"
				: setup
					? `Replace workspace with ${setup.name}`
					: createChain
						? `Create ${preset?.name} chain`
						: `Apply ${preset?.name}`
		setButtonBusy(apply, busy)
	}
	const refresh = () => {
		try {
			library = readLibrary()
			storageError = ""
		} catch (error) {
			storageError = error instanceof Error ? error.message : "Preset storage is unavailable"
		}
		render()
	}
	const onExternalRefresh = () => {
		if (lazy && dialog && !dialog.open) {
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
		destroy() {
			destroyed = true
			window.removeEventListener(EVENT_PRESET_LIBRARY_UPDATED, onExternalRefresh)
			window.removeEventListener(EVENT_STORAGE, onExternalRefresh)
			window.removeEventListener(EVENT_PRESET_USAGE_CHANGED, onExternalRefresh)
			window.removeEventListener(EVENT_GAMEPAD_CONNECTED, updateDevices)
			window.removeEventListener(EVENT_GAMEPAD_DISCONNECTED, updateDevices)
			navigator.mediaDevices?.removeEventListener(EVENT_DEVICE_CHANGE, updateDevices)
			tools.remove()
			dialog?.remove()
			host.remove()
		}
	}
}