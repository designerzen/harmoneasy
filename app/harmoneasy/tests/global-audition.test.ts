import { describe, expect, it, vi } from "vitest"
import IOChain from "../../../packages/audiobus/io/IO-chain"
import IOChainManager, { globalTransformerId } from "../../../packages/audiobus/io/IO-chain-manager"
import AbstractInput from "../../../packages/audiobus/io/inputs/abstract-input"
import { defineDevice, deviceId } from "../../../packages/audiobus/io/device-definition"
import { tranformerFactory } from "../../../packages/audiobus/io/transformer-factory"
import { ID_TRANSPOSER } from "../../../packages/audiobus/io/transformers/transformer-transposer"
import type { Transformer } from "../../../packages/audiobus/io/transformers/abstract-transformer"

class Input extends AbstractInput {
	destroy = vi.fn()
}
const output = (name = "sink") =>
	defineDevice(
		{
			uuid: name,
			name,
			description: "",
			isHidden: false,
			isConnected: true,
			noteOn: vi.fn(),
			noteOff: vi.fn(),
			allNotesOff: vi.fn(),
			disconnect: vi.fn(),
			destroy: vi.fn()
		},
		{ factory: "output", type: name }
	)
const input = () => defineDevice(new Input(), { factory: "input", type: "test" })

function setup() {
	const timer = {
		now: 0,
		BPM: 120,
		position: 0,
		isRunning: true,
		toggle: vi.fn(),
		start: vi.fn(),
		stop: vi.fn(),
		resetTimer: vi.fn()
	} as any
	const manager = new IOChainManager({ timer, outputMixer: {} as GainNode })
	const chain = () => {
		const created = new IOChain(timer)
		created.setTransformers([])
		return created
	}
	const first = chain()
	const second = chain()
	manager.addChain(first, "first")
	manager.addChain(second, "second")
	return { timer, manager, first, second, chain }
}
const transposer = () => tranformerFactory(ID_TRANSPOSER) as Transformer<any>

describe("global devices", () => {
	it("attaches a global output to every chain, including chains added later", () => {
		const { manager, first, second, chain } = setup()
		const sink = output()
		manager.addDevice(first, sink, "output", { global: true })
		expect(first.outputs).toContain(sink)
		expect(second.outputs).toContain(sink)
		expect(manager.isGlobalDevice(sink)).toBe(true)
		const third = chain()
		manager.addChain(third)
		expect(third.outputs).toContain(sink)
	})

	it("removes a global device from every chain and keeps local devices local", () => {
		const { manager, first, second } = setup()
		const global = input()
		const local = input()
		manager.addDevice(first, global, "input", { global: true })
		manager.addDevice(first, local, "input")
		expect(second.inputs).not.toContain(local)
		manager.removeDevice(second, global, "input")
		expect(first.inputs).not.toContain(global)
		expect(second.inputs).not.toContain(global)
		expect(manager.isGlobalDevice(global)).toBe(false)
	})

	it("turns global off by keeping the device only in the chosen chain", () => {
		const { manager, first, second } = setup()
		const sink = output()
		manager.addDevice(first, sink, "output")
		manager.setDeviceGlobal(first, sink, "output", true)
		expect(second.outputs).toContain(sink)
		manager.setDeviceGlobal(second, sink, "output", false)
		expect(second.outputs).toContain(sink)
		expect(first.outputs).not.toContain(sink)
		expect(manager.isGlobalDevice(sink)).toBe(false)
	})

	it("swaps a global device in every chain", () => {
		const { manager, first, second } = setup()
		const before = output("before")
		const after = output("after")
		manager.addDevice(first, before, "output", { global: true })
		manager.replaceDevice(second, before, after, "output")
		expect(first.outputs).toEqual([after])
		expect(second.outputs).toEqual([after])
		expect(manager.isGlobalDevice(after)).toBe(true)
	})

	it("saves and restores the global flag", async () => {
		const { manager, first, timer } = setup()
		const sink = output()
		manager.addDevice(first, sink, "output", { global: true })
		const data = manager.exportWorkspaceData()
		expect(data.globalDevices).toEqual([deviceId(sink)])
		const restored = new IOChainManager({
			timer,
			outputMixer: {} as GainNode,
			externalDevices: { sink }
		})
		await restored.restoreWorkspace(manager.exportWorkspace())
		const device = restored.chains[0].outputs[0]
		expect(restored.isGlobalDevice(device)).toBe(true)
		expect(restored.chains.every((chain) => chain.outputs.includes(device))).toBe(true)
	})
})

describe("global transformers", () => {
	it("gives every chain its own copy and keeps their settings in step", () => {
		const { manager, first, second, chain } = setup()
		const original = transposer()
		manager.addTransformer(first, original, { global: true })
		const [copy] = second.transformerManager.getTransformers()
		expect(copy).not.toBe(original)
		expect(globalTransformerId(copy)).toBe(globalTransformerId(original))
		expect(copy.midiControlId).not.toBe(original.midiControlId)
		original.setControlValue("distance", 7)
		expect(copy.options.distance).toBe(7)
		// Enabling stays per chain, like a device's on/off switch.
		copy.setControlValue("enabled", 0)
		expect(original.options.enabled).not.toBe(0)
		const third = chain()
		manager.addChain(third)
		expect(third.transformerManager.getTransformers()[0].options.distance).toBe(7)
	})

	it("removes and swaps every copy together", () => {
		const { manager, first, second } = setup()
		manager.addTransformer(first, transposer(), { global: true })
		const [copy] = second.transformerManager.getTransformers()
		const next = tranformerFactory("identity") as Transformer<any>
		manager.replaceTransformer(second, copy, next)
		expect(second.transformerManager.getTransformers()).toEqual([next])
		const [firstCopy] = first.transformerManager.getTransformers()
		expect(firstCopy.type).toBe(next.type)
		expect(globalTransformerId(firstCopy)).toBe(globalTransformerId(next))
		manager.removeTransformer(first, firstCopy)
		expect(first.transformerManager.getTransformers()).toEqual([])
		expect(second.transformerManager.getTransformers()).toEqual([])
	})

	it("turns global off by removing the other chains' copies", () => {
		const { manager, first, second } = setup()
		const local = transposer()
		manager.addTransformer(first, local)
		manager.setTransformerGlobal(first, local, true)
		expect(second.transformerManager.getTransformers()).toHaveLength(1)
		manager.setTransformerGlobal(first, local, false)
		expect(second.transformerManager.getTransformers()).toHaveLength(0)
		expect(first.transformerManager.getTransformers()).toEqual([local])
		expect(manager.isGlobalTransformer(local)).toBe(false)
	})
})

describe("auditions", () => {
	it("plays a copy of the chain with the candidate while muting the chain itself", () => {
		const { manager, first } = setup()
		const keys = input()
		const sink = output()
		manager.addDevice(first, keys, "input")
		manager.addDevice(first, sink, "output")
		const candidate = output("candidate")
		const audition = manager.beginAudition("first", (copy) => copy.addOutput(candidate))
		expect(manager.auditionChain).toBe(audition)
		expect(audition.inputs).toEqual([keys])
		expect(audition.outputs).toEqual([sink, candidate])
		expect(first.isActive).toBe(false)
		expect(first.isSuspended).toBe(true)
		// Muting is not a saved change.
		expect(first.options.active).not.toBe(false)
		expect(first.outputs).not.toContain(candidate)
		manager.endAudition()
		expect(manager.auditionChain).toBeNull()
		expect(audition.isDestroyed).toBe(true)
		expect(first.isActive).toBe(true)
		expect(sink.destroy).not.toHaveBeenCalled()
	})

	it("ends the audition when its chain is removed", () => {
		const { manager } = setup()
		manager.beginAudition("second", () => {})
		manager.removeChain("second")
		expect(manager.auditionChain).toBeNull()
	})

	it("discards a candidate that was never added, but never a device in use", async () => {
		const { manager, first } = setup()
		const unused = output("unused")
		const used = output("used")
		manager.addDevice(first, used, "output")
		manager.discardDevice(unused)
		manager.discardDevice(used)
		await new Promise((resolve) => setTimeout(resolve, 15))
		expect(unused.destroy).toHaveBeenCalled()
		expect(used.destroy).not.toHaveBeenCalled()
	})
})

describe("review regressions", () => {
	it("releases held notes in chains a global input leaves", () => {
		const { manager, first, second } = setup()
		const keys = input()
		manager.addDevice(first, keys, "input", { global: true })
		const released = vi.spyOn(second, "clearNoteCommands")
		manager.setDeviceGlobal(first, keys, "input", false)
		expect(released).toHaveBeenCalled()
		expect(second.inputs).not.toContain(keys)
	})

	it("keeps a device the audition still plays until the audition ends", async () => {
		const { manager, first } = setup()
		const sink = output()
		manager.addDevice(first, sink, "output")
		manager.beginAudition("first", () => {})
		manager.removeDevice(first, sink, "output")
		await new Promise((resolve) => setTimeout(resolve, 15))
		expect(sink.destroy).not.toHaveBeenCalled()
		manager.endAudition()
		await vi.waitFor(() => expect(sink.destroy).toHaveBeenCalled())
	})
})