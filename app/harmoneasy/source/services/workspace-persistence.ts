import { compressToBase64 } from "lz-string"
import {
	EVENT_CHAINS_UPDATED,
	EVENT_CHAIN_ACTIVE_CHANGED,
	EVENT_HARMONY_CHANGED,
	EVENT_HARMONY_SETTINGS_CHANGED,
	EVENT_PAGE_HIDE,
	EVENT_VISIBILITY_CHANGE
} from "audiobus/events/event-constants"
import type IOChainManager from "audiobus/io/IO-chain-manager"
import type State from "../libs/state"

/** Coalesce event bursts before exporting; unchanged data never reaches compression or history. */
export function createWorkspacePersistence(
	manager: Pick<
		IOChainManager,
		"exportWorkspaceData" | "addEventListener" | "removeEventListener"
	>,
	state: Pick<State, "get" | "set">,
	root: Window = window
) {
	let timer: ReturnType<typeof setTimeout> | undefined
	let pending = false
	let previous: string | undefined
	let encoded: string | undefined
	const flush = () => {
		clearTimeout(timer)
		timer = undefined
		if (!pending) {
			return
		}
		try {
			const serialized = JSON.stringify(manager.exportWorkspaceData())
			if (serialized !== previous) {
				encoded = "workspace:" + compressToBase64(serialized)
				previous = serialized
			}
			if (state.get("io") !== encoded) {
				state.set("io", encoded)
			}
			pending = false
		} catch (error) {
			console.error("Failed to save IO chain configuration:", error)
		}
	}
	const schedule = () => {
		pending = true
		// A bounded window also persists during a continuous stream of edits.
		timer ??= setTimeout(flush, 150)
	}
	const visibility = () => {
		if (root.document.hidden) {
			flush()
		}
	}
	const events = [
		EVENT_CHAINS_UPDATED,
		EVENT_CHAIN_ACTIVE_CHANGED,
		EVENT_HARMONY_CHANGED,
		EVENT_HARMONY_SETTINGS_CHANGED
	]
	for (const event of events) {
		manager.addEventListener(event, schedule)
	}
	root.addEventListener(EVENT_PAGE_HIDE, flush)
	root.document.addEventListener(EVENT_VISIBILITY_CHANGE, visibility)
	return {
		flush,
		destroy() {
			flush()
			for (const event of events) {
				manager.removeEventListener(event, schedule)
			}
			root.removeEventListener(EVENT_PAGE_HIDE, flush)
			root.document.removeEventListener(EVENT_VISIBILITY_CHANGE, visibility)
		}
	}
}