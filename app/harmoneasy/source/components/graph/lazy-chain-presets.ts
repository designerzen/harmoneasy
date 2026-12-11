import type IOChainManager from "audiobus/io/IO-chain-manager"
import { EVENT_CLICK } from "audiobus/events/event-constants"

/** Keep the preset catalogue and its browser out of an ordinary workspace startup. */
export function createLazyChainPresets(manager: IOChainManager) {
	const trigger = document.createElement("button")
	trigger.type = "button"
	trigger.className = "preset-browse secondary-action"
	trigger.textContent = "New"
	trigger.setAttribute("aria-label", "Add new chain")
	let view:
		| ReturnType<(typeof import("./IOChainManagerUI"))["createIOChainManagerUI"]>
		| undefined
	let destroyed = false
	trigger.addEventListener(EVENT_CLICK, async () => {
		trigger.disabled = true
		trigger.setAttribute("aria-busy", "true")
		try {
			const { createIOChainManagerUI } = await import("./IOChainManagerUI")
			if (destroyed) {
				return
			}
			view = createIOChainManagerUI(manager, { lazy: true })
			trigger.replaceWith(view.element)
			view.element.click()
		} catch (error) {
			trigger.title = String(error)
		} finally {
			trigger.disabled = false
			trigger.removeAttribute("aria-busy")
		}
	})
	return {
		get element() {
			return view?.element ?? trigger
		},
		destroy() {
			destroyed = true
			view?.destroy()
			trigger.remove()
		}
	}
}