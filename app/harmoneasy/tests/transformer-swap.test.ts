// @vitest-environment happy-dom
import { runUI } from "./native-ui"
import { expect, it, vi } from "vitest"
import { createTransformerPicker } from "../source/components/graph/Transformers"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import IOChainManager from "../../../packages/audiobus/io/IO-chain-manager"
import { tranformerFactory } from "../../../packages/audiobus/io/transformer-factory"
import { ID_HARMONISER } from "../../../packages/audiobus/io/transformers/transformer-harmoniser"
import { ID_TRANSPOSER } from "../../../packages/audiobus/io/transformers/transformer-transposer"
import { ID_QUANTISE } from "../../../packages/audiobus/io/transformers/transformer-quantise"

it("keeps a transformer until selection and swaps it at the same position", async () => {
	const first = tranformerFactory(ID_HARMONISER),
		original = tranformerFactory(ID_TRANSPOSER),
		last = tranformerFactory(ID_QUANTISE)
	const timer = { now: 0, BPM: 120, isRunning: false } as any
	const chain = new IOChain(timer)
	chain.setTransformers([first, original, last] as any)
	const chains = new IOChainManager({ timer, outputMixer: {} as GainNode })
	chains.addChain(chain, "lead")
	const manager = chain.transformerManager
	const destroy = vi.spyOn(original, "destroy")
	const clearNoteCommands = vi.spyOn(chain, "clearNoteCommands")
	const onAdded = vi.fn()
	const host = document.body.appendChild(document.createElement("div"))
	const view = createTransformerPicker(
		{ chain, chainId: "lead", manager: chains },
		{ replacing: original as any, onAdded }
	)
	try {
		host.append(view.element)
		expect(manager.activeTransformers).toEqual([first, original, last])
		expect(destroy).not.toHaveBeenCalled()
		await runUI(async () => host.querySelector<HTMLButtonElement>(".element-choice")!.click())
		expect(manager.activeTransformers).toHaveLength(3)
		expect(manager.activeTransformers[0]).toBe(first)
		expect(manager.activeTransformers[1]).not.toBe(original)
		expect(manager.activeTransformers[2]).toBe(last)
		expect(destroy).toHaveBeenCalledOnce()
		expect(clearNoteCommands).toHaveBeenCalled()
		expect(onAdded).toHaveBeenCalledOnce()
	} finally {
		view.destroy()
		host.remove()
		chains.destroy()
	}
})