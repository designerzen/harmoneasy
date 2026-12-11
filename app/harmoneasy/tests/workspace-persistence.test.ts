// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { compressToBase64, decompressFromBase64 } from "lz-string"
import { createWorkspacePersistence } from "../source/services/workspace-persistence"
import {
	EVENT_CHAINS_UPDATED,
	EVENT_HARMONY_CHANGED,
	EVENT_CHAIN_ACTIVE_CHANGED,
	EVENT_PAGE_HIDE,
	EVENT_VISIBILITY_CHANGE
} from "../../../packages/audiobus/events/event-constants"

vi.mock("lz-string", async (original) => {
	const actual = await original<typeof import("lz-string")>()
	const exports = (actual as any).default ?? actual
	return { ...exports, compressToBase64: vi.fn(exports.compressToBase64) }
})

let persistence: ReturnType<typeof createWorkspacePersistence> | undefined
beforeEach(() => {
	vi.useFakeTimers()
	vi.clearAllMocks()
})
afterEach(() => {
	persistence?.destroy()
	persistence = undefined
	vi.useRealTimers()
	vi.restoreAllMocks()
})

function setup() {
	let data = { version: 2, name: "initial" }
	const manager = Object.assign(new EventTarget(), { exportWorkspaceData: vi.fn(() => data) })
	const state = {
		get: vi.fn(() => saved),
		set: vi.fn((_: string, value: unknown) => {
			saved = value
		})
	}
	let saved: unknown
	persistence = createWorkspacePersistence(manager as any, state as any)
	return {
		manager,
		state,
		change: (name: string) => {
			data = { ...data, name }
		}
	}
}

it("coalesces event bursts before exporting and preserves the workspace encoding", () => {
	const { manager, state, change } = setup()
	for (const type of [EVENT_CHAINS_UPDATED, EVENT_HARMONY_CHANGED, EVENT_CHAIN_ACTIVE_CHANGED]) {
		manager.dispatchEvent(new Event(type))
	}
	change("latest")
	expect(manager.exportWorkspaceData).not.toHaveBeenCalled()
	vi.advanceTimersByTime(150)
	expect(manager.exportWorkspaceData).toHaveBeenCalledOnce()
	expect(compressToBase64).toHaveBeenCalledOnce()
	const encoded = state.set.mock.calls[0][1] as string
	expect(JSON.parse(decompressFromBase64(encoded.slice("workspace:".length)))).toEqual({
		version: 2,
		name: "latest"
	})
})

it("skips compression and history updates for unchanged data", () => {
	const { manager, state } = setup()
	manager.dispatchEvent(new Event(EVENT_CHAINS_UPDATED))
	vi.advanceTimersByTime(150)
	manager.dispatchEvent(new Event(EVENT_HARMONY_CHANGED))
	vi.advanceTimersByTime(150)
	expect(compressToBase64).toHaveBeenCalledOnce()
	expect(state.set).toHaveBeenCalledOnce()
})

it("does not postpone saves indefinitely during continuous edits", () => {
	const { manager, state, change } = setup()
	for (let index = 0; index < 10; index++) {
		change(String(index))
		manager.dispatchEvent(new Event(EVENT_CHAINS_UPDATED))
		vi.advanceTimersByTime(50)
	}
	expect(state.set).toHaveBeenCalledTimes(3)
})

it.each([EVENT_PAGE_HIDE, EVENT_VISIBILITY_CHANGE])("flushes pending edits on %s", (type) => {
	const { manager, state } = setup()
	manager.dispatchEvent(new Event(EVENT_CHAINS_UPDATED))
	if (type === EVENT_VISIBILITY_CHANGE) {
		vi.spyOn(document, "hidden", "get").mockReturnValue(true)
		document.dispatchEvent(new Event(type))
	} else {
		window.dispatchEvent(new Event(type))
	}
	expect(state.set).toHaveBeenCalledOnce()
	vi.runAllTimers()
	expect(state.set).toHaveBeenCalledOnce()
})

it("flushes and removes subscriptions when disposed", () => {
	const { manager, state } = setup()
	manager.dispatchEvent(new Event(EVENT_CHAINS_UPDATED))
	persistence!.destroy()
	persistence = undefined
	manager.dispatchEvent(new Event(EVENT_CHAINS_UPDATED))
	vi.runAllTimers()
	expect(state.set).toHaveBeenCalledOnce()
})

it("retries a failed save without losing the pending edits", () => {
	const error = vi.spyOn(console, "error").mockImplementation(() => {})
	const { manager, state } = setup()
	state.set.mockImplementationOnce(() => {
		throw new Error("history unavailable")
	})
	manager.dispatchEvent(new Event(EVENT_CHAINS_UPDATED))
	vi.advanceTimersByTime(150)
	expect(error).toHaveBeenCalledOnce()
	window.dispatchEvent(new Event(EVENT_PAGE_HIDE))
	expect(state.set).toHaveBeenCalledTimes(2)
	expect(compressToBase64).toHaveBeenCalledOnce()
})