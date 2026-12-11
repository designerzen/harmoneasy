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
	state: Pick<State, "get" | "set"> & Partial<Pick<State, "asObject" | "setPreparedWorkspace">>,
	root: Window = window
) {
	let timer: ReturnType<typeof setTimeout> | undefined
	let pending = false
	let previous: string | undefined
	let encoded: string | undefined
	let worker: Worker | undefined
	let workerFailed = false
	let revision = 0
	let inFlight:
		| { revision: number; serialized: string; snapshot: Record<string, unknown> }
		| undefined
	const save = (serialized: string) => {
		if (serialized !== previous) {
			encoded = "workspace:" + compressToBase64(serialized)
			previous = serialized
		}
		if (state.get("io") !== encoded) {
			state.set("io", encoded)
		}
		pending = false
	}
	// Synchronous fallback is reserved for lifecycle flushes and unavailable workers.
	const flush = () => {
		clearTimeout(timer)
		timer = undefined
		revision++
		if (!pending) {
			return
		}
		try {
			save(JSON.stringify(manager.exportWorkspaceData()))
		} catch (error) {
			console.error("Failed to save IO chain configuration:", error)
		}
	}
	const encode = () => {
		clearTimeout(timer)
		timer = undefined
		if (!pending || inFlight) {
			return
		}
		if (workerFailed || typeof Worker === "undefined" || !state.setPreparedWorkspace) {
			flush()
			return
		}
		try {
			worker ??= new Worker(new URL("./workspace-encoding.worker.ts", import.meta.url), {
				type: "module"
			})
			worker.onmessage = ({ data }) => {
				const job = inFlight
				inFlight = undefined
				if (!job) {
					return
				}
				if (data.error) {
					workerFailed = true
					worker?.terminate()
					flush()
					return
				}
				if (job.revision === revision) {
					try {
						if (state.setPreparedWorkspace!(data.io, data.fragment, job.snapshot)) {
							previous = job.serialized
							encoded = data.io
							pending = job.revision !== revision
						}
					} catch (error) {
						console.error("Failed to save IO chain configuration:", error)
						return
					}
				}
				if (pending && timer === undefined) {
					encode()
				}
			}
			worker.onerror = () => {
				workerFailed = true
				worker?.terminate()
				inFlight = undefined
				flush()
			}
			const serialized = JSON.stringify(manager.exportWorkspaceData())
			if (serialized === previous && state.get("io") === encoded) {
				pending = false
				return
			}
			inFlight = { revision, serialized, snapshot: structuredClone(state.asObject!) }
			worker.postMessage({ revision, serialized, state: inFlight.snapshot })
		} catch {
			workerFailed = true
			inFlight = undefined
			worker?.terminate()
			flush()
		}
	}
	const schedule = () => {
		revision++
		pending = true
		// A bounded window also persists during a continuous stream of edits.
		timer ??= setTimeout(encode, 150)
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
			worker?.terminate()
			inFlight = undefined
			for (const event of events) {
				manager.removeEventListener(event, schedule)
			}
			root.removeEventListener(EVENT_PAGE_HIDE, flush)
			root.document.removeEventListener(EVENT_VISIBILITY_CHANGE, visibility)
		}
	}
}