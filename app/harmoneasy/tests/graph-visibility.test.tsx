// @vitest-environment happy-dom
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { ChainContext, GraphVisibilityContext } from "../source/components/graph/ChainContext"
import { AnimatedSVGEdge } from "../source/components/graph/AnimatedSVGEdge"
import { AudioSignalEdge } from "../source/components/graph/AudioSignalEdge"
import { SpeakerNode } from "../source/components/graph/nodes/SpeakerNode"
import { INPUT_EVENT, NOTE_ON } from "../../../packages/audiobus/commands/commands"

const levels = vi.hoisted(() => ({ stops: [] as ReturnType<typeof vi.fn>[] }))
vi.mock("../source/components/graph/audio-levels", () => ({
	hasAudibleOutput: () => true,
	watchOutputLevel: vi.fn(() => {
		const stop = vi.fn()
		levels.stops.push(stop)
		return stop
	})
}))
vi.mock("@xyflow/react", () => ({
	BaseEdge: () => null,
	Handle: () => null,
	Position: { Left: "left", Right: "right", Top: "top", Bottom: "bottom" },
	getSmoothStepPath: () => ["M0 0 L100 100"]
}))

it("disconnects hidden graph visuals and reconnects them when visible", async () => {
	globalThis.IS_REACT_ACT_ENVIRONMENT = true
	const request = vi.fn(() => 1),
		cancel = vi.fn()
	vi.stubGlobal("requestAnimationFrame", request)
	vi.stubGlobal("cancelAnimationFrame", cancel)
	const inputManager = new EventTarget()
	const context = { chain: { inputManager } } as any
	const output = {} as any
	const props = {
		id: "edge",
		data: { type: "input", name: "piano", output },
		sourceX: 0,
		sourceY: 0,
		targetX: 100,
		targetY: 100
	} as any
	const host = document.body.appendChild(document.createElement("div"))
	const root = createRoot(host)
	const render = (visible: boolean) =>
		act(async () =>
			root.render(
				<ChainContext.Provider value={context}>
					<GraphVisibilityContext.Provider value={visible}>
						<svg>
							<AnimatedSVGEdge {...props} />
							<AudioSignalEdge {...props} />
						</svg>
						<SpeakerNode data={{ outputs: [output] }} />
					</GraphVisibilityContext.Provider>
				</ChainContext.Provider>
			)
		)
	const send = () =>
		inputManager.dispatchEvent(
			Object.assign(new Event(INPUT_EVENT), {
				command: { from: "piano", type: NOTE_ON, velocity: 100, number: 60 }
			})
		)
	try {
		await render(false)
		send()
		expect(request).not.toHaveBeenCalled()
		expect(levels.stops).toHaveLength(0)
		await render(true)
		send()
		expect(request).toHaveBeenCalledOnce()
		expect(levels.stops).toHaveLength(2)
		await render(false)
		expect(cancel).toHaveBeenCalledWith(1)
		for (const stop of levels.stops) {
			expect(stop).toHaveBeenCalledOnce()
		}
		send()
		expect(request).toHaveBeenCalledOnce()
		await render(true)
		send()
		expect(request).toHaveBeenCalledTimes(2)
		expect(levels.stops).toHaveLength(4)
	} finally {
		await act(async () => root.unmount())
		for (const stop of levels.stops) {
			expect(stop).toHaveBeenCalledOnce()
		}
		host.remove()
		vi.unstubAllGlobals()
	}
})