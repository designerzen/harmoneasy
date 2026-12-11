import { afterEach, expect, it, vi } from "vitest"
import { getStructure } from "../source/components/graph/layout"
import {
	reconcileGraphNodes,
	reuseGraphItems,
	watchGraphStructure
} from "../source/components/graph/graph-updates"
import { configurationUpdate } from "../../../packages/audiobus/io/configuration-events"
import {
	EVENT_CONFIGURATION_CHANGED,
	EVENT_INPUTS_UPDATED,
	EVENT_OUTPUTS_UPDATED,
	EVENT_TRANSFORMERS_UPDATED
} from "../../../packages/audiobus/events/event-constants"

afterEach(() => vi.unstubAllGlobals())

it("batches structural changes, ignores parameter events and cancels pending rebuilds", () => {
	let callback: FrameRequestCallback | undefined
	const request = vi.fn((next: FrameRequestCallback) => {
		callback = next
		return 1
	})
	const cancel = vi.fn()
	vi.stubGlobal("requestAnimationFrame", request)
	vi.stubGlobal("cancelAnimationFrame", cancel)
	const chain = Object.assign(new EventTarget(), {
		inputManager: new EventTarget(),
		outputManager: new EventTarget(),
		transformerManager: new EventTarget()
	})
	const update = vi.fn()
	const stop = watchGraphStructure(chain as any, update)
	expect(update).toHaveBeenCalledOnce()
	chain.inputManager.dispatchEvent(configurationUpdate(EVENT_INPUTS_UPDATED))
	expect(request).not.toHaveBeenCalled()
	chain.inputManager.dispatchEvent(new Event(EVENT_INPUTS_UPDATED))
	chain.outputManager.dispatchEvent(new Event(EVENT_OUTPUTS_UPDATED))
	chain.transformerManager.dispatchEvent(new Event(EVENT_TRANSFORMERS_UPDATED))
	chain.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
	expect(request).toHaveBeenCalledOnce()
	callback!(16)
	expect(update).toHaveBeenCalledTimes(2)
	chain.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
	stop()
	expect(cancel).toHaveBeenCalledWith(1)
	chain.dispatchEvent(new Event(EVENT_CONFIGURATION_CHANGED))
	expect(request).toHaveBeenCalledTimes(2)
})

const setup = () =>
	({
		inputs: [],
		transformers: [],
		options: {},
		outputs: [{ name: "Synth", isHidden: false, hasAudioOutput: () => true }]
	}) as any

it("preserves node and edge identities when routing is unchanged", () => {
	const chain = setup()
	const old = getStructure(chain, true, true, "horizontal")
	const fresh = getStructure(chain, true, true, "horizontal", "chain", false)
	expect(reconcileGraphNodes(old.nodes, fresh.nodes, "horizontal")).toBe(old.nodes)
	expect(reuseGraphItems(old.edges, fresh.edges)).toBe(old.edges)
})

it("updates changed data while preserving measurements, selection and unrelated nodes", () => {
	const chain = setup()
	const old = getStructure(chain, true, true, "horizontal")
	const target = old.nodes.find((node) => node.type === "output")!
	Object.assign(target, { measured: { width: 500, height: 300 }, selected: true })
	chain.outputs[0].name = "Renamed"
	const fresh = getStructure(chain, true, true, "horizontal", "chain", false)
	const result = reconcileGraphNodes(old.nodes, fresh.nodes, "horizontal")
	const updated = result.find((node) => node.id === target.id)!
	expect(updated.data.label).toBe("Renamed")
	expect(updated.measured).toBe(target.measured)
	expect(updated.selected).toBe(true)
	expect(updated).not.toBe(target)
	expect(result[0]).toBe(old.nodes[0])
})

it("detects routing removals and reorderings rather than reusing a stale array", () => {
	const chain = setup()
	const { nodes } = getStructure(chain, true, true, "horizontal")
	expect(reuseGraphItems(nodes, [...nodes].reverse())).toEqual([...nodes].reverse())
	chain.outputs = []
	const fresh = getStructure(chain, true, true, "horizontal", "chain", false)
	const result = reconcileGraphNodes(nodes, fresh.nodes, "horizontal")
	expect(result.some((node) => node.type === "output" || node.type === "speaker")).toBe(false)
})