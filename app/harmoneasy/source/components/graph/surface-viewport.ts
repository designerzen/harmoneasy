import type IOChain from "audiobus/io/IO-chain"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import type { SurfaceState } from "control-surface/types"
import {
	EVENT_CHAINS_UPDATED,
	EVENT_CONFIGURATION_CHANGED,
	EVENT_CONTROL_SURFACE_EXPAND,
	EVENT_KEY_DOWN
} from "audiobus/events/event-constants"
import type { FocusStage, PerformanceView } from "../../services/focus-stage"
import { isConfigurationUpdate } from "audiobus/io/configuration-events"
import { element } from "./dom"
import { mountControlSurface, removeSurface } from "./control-surfaces"
import { controlComponents } from "./control-surfaces"
import { portableComponents } from "./control-surface-share"
import { playerMode, editorUrl, EVENT_PLAYER_UNLOCKED } from "../../services/player-mode"
import { createPlayerUnlock, openPlayerShare, playerButton } from "../../services/player-controls"
import { readAccessibilityPreferences } from "../../services/accessibility"
import { createDropdown } from "control-surface/dropdown"
import { OPEN_DIALOG } from "control-surface/dialog"
import { EVENT_FULLSCREEN_CHANGE, requestAppFullscreen } from "../../services/app-fullscreen"

const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
const LOCKED_NOTICE = "Locked. Hold the corner button for 3 seconds to unlock."

function collectFocusables(root: ParentNode): HTMLElement[] {
	const found: HTMLElement[] = []
	for (const node of root.querySelectorAll<HTMLElement>("*")) {
		if (node.matches(FOCUSABLE) && !node.closest("[hidden]") && node.tabIndex >= 0) {
			found.push(node)
		}
		if (node.shadowRoot) {
			found.push(...collectFocusables(node.shadowRoot))
		}
	}
	return found
}

/**
 * The one fullscreen performance view: every chain's control surfaces, and the
 * Focus Stage pads when a stage is supplied (only the main window has one).
 */
export function createSurfaceViewport(
	manager: IOChainManager,
	startExpanded = false,
	includesChain: (id: string) => boolean = () => true,
	stage?: FocusStage
) {
	type Entry = { chainId: string; chain: IOChain; surface: SurfaceState }
	let entries: Entry[] = []
	let selected: Entry | undefined
	let surfaceView: ReturnType<typeof mountControlSurface> | undefined
	let previousFocus: HTMLElement | null = null
	let overflow = ""
	let view: PerformanceView | undefined
	let resumeView: PerformanceView | undefined
	const subscriptions = new Map<IOChain, AbortController>()
	const viewport = element("div", "node-viewport-editor surface-viewport nodrag nopan nowheel")
	viewport.setAttribute("role", "dialog")
	viewport.setAttribute("aria-modal", "true")
	const panel = element("section", "node-control-surface graph-node can-remove is-fullscreen")
	const header = element("header", "surface-viewport-header")
	const views = element("div", "surface-viewport-views")
	views.setAttribute("role", "group")
	views.setAttribute("aria-label", "Performance view")
	views.hidden = !stage
	const toolbar = element("div", "surface-titlebar")
	// Inside the modal viewport, so assistive tech announces it while the page behind is inert.
	const lockNotice = element("p", "sr-only")
	lockNotice.setAttribute("role", "status")
	let lockAnnounced = false
	const content = element("div", "surface-viewport-content nodrag nopan nowheel")
	content.id = `surface-panel-${crypto.randomUUID()}`
	content.setAttribute("role", "region")
	const icon = (path: string) =>
		`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}" /></svg>`
	const viewButton = (label: string, path: string, action: () => void) => {
		const gadget = playerButton("", action)
		const control = gadget.button
		control.className = "surface-viewport-view"
		control.innerHTML = `${icon(path)}<span>${label}</span>`
		control.setAttribute("aria-controls", content.id)
		views.append(gadget.host)
		return control
	}
	const controlsButton = viewButton(
		"Controls",
		"M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6",
		() => {
			const entry =
				entries.find(
					(item) =>
						item.chain === selected?.chain && item.surface.id === selected?.surface.id
				) ?? preferred()
			if (entry) {
				select(entry)
			}
		}
	)
	const padsButton = viewButton(
		"Pads",
		"M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
		() => showPads()
	)
	const exitControl = playerButton("", () => close())
	const exit = exitControl.button
	exit.className = "surface-viewport-exit surface-viewport-icon"
	exit.innerHTML = icon("M6 6l12 12M18 6 6 18")
	exit.title = "Leave performance view (Esc)"
	exit.setAttribute("aria-label", "Exit fullscreen view")
	const menu = createDropdown("Performance options")
	const menuHost = document.createElement("ag-button")
	const menuControl = document.createElement("ui-button")
	menu.trigger.before(menuHost)
	menuControl.append(menu.trigger)
	menuHost.append(menuControl)
	const shareForPlayers = () =>
		openPlayerShare({
			location: window.location.href,
			profile: { ...readAccessibilityPreferences(document), ...stage?.getStageConfig() },
			surface: view === "controls" ? selected?.surface : undefined,
			components: selected
				? portableComponents(controlComponents(selected.chain))
				: undefined,
			locked: playerMode().locked,
			view
		})
	const share = playerButton("Share for players", () => {
		menu.close(true)
		shareForPlayers()
	})
	share.button.setAttribute("role", "menuitem")
	menu.content.append(share.host)
	// Leaving player mode is rare, so it lives in the options menu rather than on the surface.
	const openEditor = playerButton("Open editor", () => {
		menu.close(true)
		window.location.assign(editorUrl(window.location.href))
	})
	openEditor.button.setAttribute("role", "menuitem")
	menu.content.append(openEditor.host)
	const fullscreen = playerButton("", () => {
		if (document.fullscreenElement) {
			void document.exitFullscreen().catch(() => {})
		} else {
			void requestAppFullscreen(document)
		}
	})
	fullscreen.button.className = "surface-viewport-icon"
	const syncFullscreen = () => {
		const active = Boolean(document.fullscreenElement)
		const label = active ? "Exit fullscreen" : "Fullscreen"
		fullscreen.button.innerHTML = icon(
			active
				? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"
				: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
		)
		fullscreen.button.title = label
		fullscreen.button.setAttribute("aria-label", label)
		fullscreen.button.setAttribute("aria-pressed", String(active))
		fullscreen.host.hidden = !active && !document.fullscreenEnabled
	}
	syncFullscreen()
	const unlock = createPlayerUnlock()
	const resume = playerButton("Tap to play", () => {
		resume.host.remove()
		void requestAppFullscreen(document)
		show(resumeView)
	})
	resume.host.className = "player-resume"
	// Views, then the surface's own bar, then window chrome: one menu, fullscreen, close last.
	header.append(views, toolbar, unlock.element, menu.element, fullscreen.host, exitControl.host)
	panel.append(header, content, lockNotice)
	viewport.append(panel)
	const syncHeader = () => {
		const mode = playerMode()
		exit.hidden = mode.locked
		exitControl.host.hidden = mode.locked
		unlock.element.hidden = !mode.locked
		toolbar.hidden = view !== "controls" || mode.player
		// The surface toolbar brings its own menu; never show two.
		menu.element.hidden = mode.locked || !toolbar.hidden
		openEditor.host.hidden = !mode.player
		controlsButton.disabled = !entries.length
		controlsButton.title = entries.length ? "" : "This workspace has no control surfaces yet"
		controlsButton.setAttribute("aria-pressed", String(view === "controls"))
		padsButton.setAttribute("aria-pressed", String(view === "pads"))
		panel.dataset.view = view ?? ""
	}
	const leavePads = () => {
		if (view === "pads") {
			stage?.deactivate()
			stage?.element.remove()
		}
	}
	const close = (force = false) => {
		if (!view || (!force && playerMode().locked)) {
			return
		}
		leavePads()
		resumeView = view
		view = undefined
		surfaceView?.destroy()
		surfaceView = undefined
		content.replaceChildren()
		viewport.remove()
		document.body.style.overflow = overflow
		previousFocus?.focus({ preventScroll: true })
		if (!force && playerMode().player) {
			document.body.append(resume.host)
			resume.button.focus()
		}
	}
	/** Returns true when this call put the viewport on screen. */
	const openShell = () => {
		if (view) {
			return false
		}
		previousFocus =
			document.activeElement instanceof HTMLElement ? document.activeElement : null
		overflow = document.body.style.overflow
		document.body.style.overflow = "hidden"
		document.body.append(viewport)
		resume.host.remove()
		return true
	}
	/** A locked player has no Exit: focus the first control that can take it, and say why. */
	const focusOnOpen = () => {
		const mode = playerMode()
		if (!mode.locked) {
			// The current view, not Close, so the first Enter cannot dismiss the viewport.
			const current = stage ? (view === "pads" ? padsButton : controlsButton) : exit
			current.focus({ preventScroll: true })
			return
		}
		collectFocusables(viewport)[0]?.focus({ preventScroll: true })
		if (!lockAnnounced) {
			lockAnnounced = true
			queueMicrotask(() => {
				lockNotice.textContent = LOCKED_NOTICE
			})
		}
	}
	/** The focused unlock button is hidden once unlocked; move to Exit instead of <body>. */
	const unlocked = () => {
		syncHeader()
		if (!view) {
			return
		}
		exit.focus({ preventScroll: true })
		// A PIN dialog closing afterwards returns focus to the hidden button.
		requestAnimationFrame(() => {
			if (view && !viewport.contains(document.activeElement)) {
				exit.focus({ preventScroll: true })
			}
		})
	}
	const removeAction = {
		label: "Remove control surface",
		className: "device-remove",
		run: () => {
			if (selected) {
				removeSurface(selected.chain, selected.surface.id)
			}
			refresh()
		}
	}
	const preferred = () => {
		const main = (entry: Entry) => entry.surface.id === entry.chain.options.mainSurfaceId
		const active = (entry: Entry) => entry.chain === manager.activeChain
		return (
			entries.find((entry) => active(entry) && main(entry)) ??
			entries.find(active) ??
			entries.find(main) ??
			entries[0]
		)
	}
	const select = (entry: Entry) => {
		const opening = openShell()
		const changed =
			view !== "controls" ||
			selected?.chain !== entry.chain ||
			selected?.surface.id !== entry.surface.id
		leavePads()
		view = "controls"
		selected = entry
		if (changed || !surfaceView) {
			surfaceView?.destroy()
			content.replaceChildren()
			surfaceView = mountControlSurface(
				content,
				entry.chain,
				entry.surface.id,
				toolbar,
				() => [
					...(entries.length > 1
						? entries.map((item) => ({
								label: `Open ${item.surface.name}`,
								icon: "open",
								action: () => select(item)
							}))
						: []),
					{ label: "Share for players…", icon: "share", action: shareForPlayers },
					...(!playerMode().player
						? [{ ...removeAction, editOnly: true, action: removeAction.run }]
						: [])
				]
			)
		}
		viewport.setAttribute("aria-label", `${entry.surface.name} controls`)
		content.setAttribute("aria-label", entry.surface.name)
		syncHeader()
		if (opening) {
			focusOnOpen()
		}
	}
	const showPads = () => {
		if (!stage || view === "pads") {
			return
		}
		const opening = openShell()
		surfaceView?.destroy()
		surfaceView = undefined
		content.replaceChildren(stage.element)
		view = "pads"
		viewport.setAttribute("aria-label", "Focus Stage pads")
		content.setAttribute("aria-label", "Pads")
		syncHeader()
		stage.activate()
		if (opening) {
			focusOnOpen()
		}
	}
	/** Without a requested view, open the active chain's controls, or pads when it has none. */
	const show = (requested?: PerformanceView) => {
		const entry = requested === "pads" ? undefined : preferred()
		if (entry) {
			select(entry)
		} else {
			showPads()
		}
	}
	const detachStage = stage?.attach({ show, hide: close })
	function refresh() {
		const chains = manager.entries.filter(([id]) => includesChain(id))
		entries = chains.flatMap(([chainId, chain]) =>
			(chain.options.controlSurfaces ?? []).map((surface) => ({ chainId, chain, surface }))
		)
		for (const [chain, abort] of subscriptions) {
			if (!chains.some(([, current]) => current === chain)) {
				abort.abort()
				subscriptions.delete(chain)
			}
		}
		for (const [, chain] of chains) {
			if (subscriptions.has(chain)) {
				continue
			}
			const abort = new AbortController()
			subscriptions.set(chain, abort)
			chain.addEventListener(EVENT_CONFIGURATION_CHANGED, refresh, { signal: abort.signal })
			chain.addEventListener(
				EVENT_CONTROL_SURFACE_EXPAND,
				(event) => {
					refresh()
					const entry = entries.find(
						(item) =>
							item.chain === chain &&
							item.surface.id === (event as CustomEvent<string>).detail
					)
					if (entry) {
						select(entry)
					}
				},
				{ signal: abort.signal }
			)
		}
		if (view === "controls") {
			const next =
				entries.find(
					(entry) =>
						entry.chain === selected?.chain && entry.surface.id === selected?.surface.id
				) ?? entries[0]
			if (next) {
				select(next)
			} else {
				if (stage) {
					showPads()
				} else {
					close()
				}
			}
		} else if (view) {
			syncHeader()
		}
	}
	/**
	 * Dialogs of the viewport and lock UI (PIN, share) manage their own focus and keys. An
	 * unrelated open dialog elsewhere in the page must not switch the Tab trap off.
	 */
	const dialogHasFocus = (event: KeyboardEvent) =>
		event.composedPath().some((node) => node instanceof Element && node.matches(OPEN_DIALOG)) ||
		Array.from(document.querySelectorAll<HTMLElement>(OPEN_DIALOG)).some(
			(panel) => viewport.contains(panel) || panel.closest(".player-dialog")
		)
	const keydown = (event: KeyboardEvent) => {
		if (!view || dialogHasFocus(event)) {
			return
		}
		if (event.key === "Escape") {
			if (event.isComposing) {
				return
			}
			if (
				(event.target as HTMLElement)?.closest?.(
					".he-dropdown:has(.he-dropdown-panel:not([hidden]))"
				) ||
				((event.target as HTMLElement)?.closest?.("[data-keyboard-notes]") &&
					!(event.target as HTMLElement).matches(".cs-viewport"))
			) {
				return
			}
			event.preventDefault()
			event.stopPropagation()
			close()
		}
		if (event.key === "Tab") {
			const controls = collectFocusables(viewport)
			const first = controls[0],
				last = controls.at(-1)
			const active = document.activeElement
			const inside = active instanceof Node && viewport.contains(active)
			if (!inside && first) {
				event.preventDefault()
				;(event.shiftKey ? last : first)?.focus()
			} else if (event.shiftKey && active === first) {
				event.preventDefault()
				last?.focus()
			} else if (!event.shiftKey && active === last) {
				event.preventDefault()
				first?.focus()
			}
		}
	}
	const onChainsUpdated = (event?: Event) => {
		if (!isConfigurationUpdate(event)) {
			refresh()
		}
	}
	manager.addEventListener(EVENT_CHAINS_UPDATED, onChainsUpdated)
	document.addEventListener(EVENT_KEY_DOWN, keydown, true)
	document.addEventListener(EVENT_PLAYER_UNLOCKED, unlocked)
	document.addEventListener(EVENT_FULLSCREEN_CHANGE, syncFullscreen)
	refresh()
	if (startExpanded && entries.length) {
		select(
			entries.find((entry) => entry.surface.id === entry.chain.options.mainSurfaceId) ??
				entries[0]
		)
	}
	return {
		refresh,
		show,
		destroy() {
			close(true)
			resume.host.remove()
			unlock.destroy()
			menu.destroy()
			document.removeEventListener(EVENT_PLAYER_UNLOCKED, unlocked)
			document.removeEventListener(EVENT_FULLSCREEN_CHANGE, syncFullscreen)
			detachStage?.()
			manager.removeEventListener(EVENT_CHAINS_UPDATED, onChainsUpdated)
			document.removeEventListener(EVENT_KEY_DOWN, keydown, true)
			for (const abort of subscriptions.values()) {
				abort.abort()
			}
			subscriptions.clear()
		}
	}
}