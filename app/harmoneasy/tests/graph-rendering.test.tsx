// @vitest-environment happy-dom
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import Graph from "../source/components/graph/Graph"
import { EVENT_OUTPUTS_UPDATED } from "../../../packages/audiobus/events/event-constants"

const flow = vi.hoisted(() => ({ props: undefined as any }))
vi.mock("../source/components/graph/GraphControls", () => ({ GraphControls: () => null }))
vi.mock("../source/components/graph/SectionDividers", () => ({ SectionDividers: () => null }))
vi.mock("@xyflow/react", () => {
	const api = {
		getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
		getNodes: () => [],
		getNodesBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
		setViewport: vi.fn(),
		fitView: vi.fn(),
		screenToFlowPosition: (point: unknown) => point
	}
	return {
		ReactFlow: (props: any) => {
			flow.props = props
			return <div>{props.children}</div>
		},
		ReactFlowProvider: ({ children }: any) => children,
		useReactFlow: () => api,
		useReactFlowStoreApi: () => ({
			viewportStore: { getState: () => ({ width: 800, height: 600 }) }
		}),
		useNodesInitialized: () => false,
		Position: { Left: "left", Right: "right", Top: "top", Bottom: "bottom" },
		NodeChangeset: class {},
		EdgeChangeset: class {}
	}
})

it("retains unchanged rendered nodes and catches up after hidden structural edits", async () => {
	globalThis.IS_REACT_ACT_ENVIRONMENT = true
	const frames = new Map<number, FrameRequestCallback>()
	let frameId = 0
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.set(++frameId, callback)
		return frameId
	})
	vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
	vi.spyOn(document, "hidden", "get").mockReturnValue(false)
	const chain = Object.assign(new EventTarget(), {
		inputManager: new EventTarget(),
		outputManager: Object.assign(new EventTarget(), { isEnabled: () => true }),
		transformerManager: new EventTarget(),
		inputs: [],
		transformers: [],
		outputs: [{ uuid: "output", name: "Original", isHidden: false }],
		options: {}
	})
	const manager = {} as any
	const host = document.body.appendChild(document.createElement("div"))
	const root = createRoot(host)
	const render = (visible: boolean) =>
		act(async () =>
			root.render(
				<Graph
					chain={chain as any}
					chainId="test"
					manager={manager}
					isFront={visible}
					focusRequest={0}
				/>
			)
		)
	const flush = () =>
		act(async () => {
			const pending = [...frames.values()]
			frames.clear()
			for (const callback of pending) {
				callback(16)
			}
		})
	try {
		await render(true)
		const original = flow.props.nodes
		chain.outputs[0].name = "Renamed"
		for (let index = 0; index < 20; index++) {
			chain.outputManager.dispatchEvent(new Event(EVENT_OUTPUTS_UPDATED))
		}
		expect(frames.size).toBe(1)
		await flush()
		const renamed = flow.props.nodes
		expect(renamed.find((node: any) => node.type === "output").data.label).toBe("Renamed")
		expect(renamed[0]).toBe(original[0])
		chain.outputManager.dispatchEvent(new Event(EVENT_OUTPUTS_UPDATED))
		await flush()
		expect(flow.props.nodes).toBe(renamed)
		await render(false)
		chain.outputs[0].name = "Changed while hidden"
		chain.outputManager.dispatchEvent(new Event(EVENT_OUTPUTS_UPDATED))
		expect(frames.size).toBe(0)
		expect(flow.props.nodes).toBe(renamed)
		await render(true)
		expect(flow.props.nodes.find((node: any) => node.type === "output").data.label).toBe(
			"Changed while hidden"
		)
	} finally {
		await act(async () => root.unmount())
		host.remove()
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	}
})