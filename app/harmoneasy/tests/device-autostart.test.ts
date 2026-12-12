import { afterEach, describe, expect, it, vi } from "vitest"
import { createRequire } from "node:module"
const { decompressFromBase64 } = createRequire(
	new URL("../../../packages/audiobus/package.json", import.meta.url)
)("lz-string")
import IOChain from "../../../packages/audiobus/io/IO-chain"
import IOChainManager from "../../../packages/audiobus/io/IO-chain-manager"
import AbstractInput from "../../../packages/audiobus/io/inputs/abstract-input"
import { defineDevice, deviceId } from "../../../packages/audiobus/io/device-definition"
import { autoStartDevice } from "../../../packages/audiobus/io/device-autostart"
import { EVENT_DEVICES_AWAITING_PERMISSION } from "../../../packages/audiobus/events/event-constants"

class ProbeInput extends AbstractInput {
	connect = vi.fn(async () => {
		this.setAsConnected()
	})
	disconnect = vi.fn(async () => {
		this.setAsDisconnected()
	})
	destroy = vi.fn()
}
const probeOutput = () => {
	const device = {
		uuid: "probe-output",
		name: "Probe output",
		description: "",
		isHidden: false,
		isConnected: false,
		noteOn: vi.fn(),
		noteOff: vi.fn(),
		allNotesOff: vi.fn(),
		connect: vi.fn(async () => {
			device.isConnected = true
		}),
		disconnect: vi.fn(async () => {
			device.isConnected = false
		})
	}
	return device
}

// Device keys double as device types, which is how permissions and gestures are chosen.
// `populate: false` builds the manager and devices only, for restoring a saved workspace into.
function rig({ populate = true, ...options }: Record<string, any> = {}) {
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
	const devices = {
		keys: new ProbeInput(),
		"microphone-formant": new ProbeInput(),
		"camera-gestures": new ProbeInput(),
		"ble-midi": new ProbeInput(),
		sink: probeOutput()
	}
	const manager = new IOChainManager({
		timer,
		outputMixer: {} as GainNode,
		externalDevices: devices,
		...options
	})
	const chain = new IOChain(timer)
	if (populate) {
		chain.setTransformers([])
		chain.addInputs([
			devices.keys,
			devices["microphone-formant"],
			devices["camera-gestures"],
			devices["ble-midi"]
		])
		chain.addOutput(devices.sink as any)
		manager.addChain(chain)
	}
	return { manager, chain, devices, timer }
}
const permissions = (states: Record<string, string>) =>
	vi.stubGlobal("navigator", {
		permissions: {
			query: vi.fn(async ({ name }: { name: string }) => ({ state: states[name] }))
		}
	})
const decode = (saved: string) => JSON.parse(decompressFromBase64(saved.slice("workspace:".length)))
const encode = (data: unknown) => {
	const { compressToBase64 } = createRequire(
		new URL("../../../packages/audiobus/package.json", import.meta.url)
	)("lz-string")
	return "workspace:" + compressToBase64(JSON.stringify(data))
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

describe("device auto-start", () => {
	it("starts restored devices, including outputs, but not ones needing a gesture or permission", async () => {
		permissions({ microphone: "prompt", camera: "prompt" })
		const source = rig({ autoStart: false })
		const saved = source.manager.exportWorkspace()
		const target = rig({ populate: false })
		await target.manager.restoreWorkspace(saved)
		await target.manager.whenDevicesStarted()
		expect(target.devices.keys.isConnected).toBe(true)
		expect(target.devices.sink.connect).toHaveBeenCalled()
		expect(target.devices["ble-midi"].connect).not.toHaveBeenCalled()
		expect(target.devices["microphone-formant"].connect).not.toHaveBeenCalled()
		expect(target.devices["camera-gestures"].connect).not.toHaveBeenCalled()
	})

	it("starts devices as they are added to a chain, once", async () => {
		const { manager, chain } = rig()
		const late = defineDevice(new ProbeInput(), { factory: "input", type: "probe" })
		manager.addDevice(chain, late, "input")
		await manager.whenDevicesStarted()
		expect(late.connect).toHaveBeenCalledOnce()
		// A later Stop is left alone when the chain next changes.
		await late.disconnect()
		chain.dispatchEvent(new Event("configurationChanged"))
		await manager.whenDevicesStarted()
		expect(late.connect).toHaveBeenCalledOnce()
		expect(decode(manager.exportWorkspace()).stoppedInputs).toContain(deviceId(late))
	})

	it("can be turned off", async () => {
		const { devices, manager } = rig({ autoStart: false })
		await manager.whenDevicesStarted()
		expect(devices.keys.connect).not.toHaveBeenCalled()
	})

	it("survives a device that fails to start and does not remember it as stopped", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const source = rig({ autoStart: false })
		const saved = source.manager.exportWorkspace()
		const target = rig({ populate: false })
		target.devices.keys.connect.mockRejectedValueOnce(new Error("no socket"))
		await expect(target.manager.restoreWorkspace(saved)).resolves.toBeUndefined()
		await target.manager.whenDevicesStarted()
		expect(target.devices.keys.isConnected).toBe(false)
		expect(target.devices.sink.isConnected).toBe(true)
		expect(warn).toHaveBeenCalled()
		const data = decode(target.manager.exportWorkspace())
		expect(data.stoppedInputs).not.toContain(deviceId(target.devices.keys))
	})
})

describe("stopped devices are remembered", () => {
	it("keeps a deliberate Stop through save and restore", async () => {
		permissions({ microphone: "granted", camera: "granted" })
		const first = rig()
		await first.manager.whenDevicesStarted()
		expect(first.devices["microphone-formant"].isConnected).toBe(true)
		await first.devices.keys.disconnect()
		await first.devices.sink.disconnect()
		const saved = first.manager.exportWorkspace()
		const data = decode(saved)
		expect(data.stoppedInputs).toEqual([deviceId(first.devices.keys)])
		expect(data.stoppedOutputs).toEqual([deviceId(first.devices.sink)])

		const second = rig({ populate: false })
		await second.manager.restoreWorkspace(saved)
		await second.manager.whenDevicesStarted()
		expect(second.devices.keys.connect).not.toHaveBeenCalled()
		expect(second.devices.sink.connect).not.toHaveBeenCalled()
		expect(second.devices["microphone-formant"].isConnected).toBe(true)
		expect(decode(second.manager.exportWorkspace()).stoppedInputs).toEqual([
			deviceId(second.devices.keys)
		])
	})

	it("starts everything when restoring a workspace saved before stopped lists existed", async () => {
		const first = rig({ autoStart: false })
		const {
			stoppedInputs: _i,
			stoppedOutputs: _o,
			...legacy
		} = decode(first.manager.exportWorkspace())
		const second = rig({ populate: false })
		await second.manager.restoreWorkspace(encode(legacy))
		await second.manager.whenDevicesStarted()
		expect(second.devices.keys.isConnected).toBe(true)
		expect(second.devices.sink.isConnected).toBe(true)
	})

	it("ignores malformed stopped lists", async () => {
		const first = rig({ autoStart: false })
		const data = {
			...decode(first.manager.exportWorkspace()),
			stoppedInputs: "x",
			stoppedOutputs: [1, null]
		}
		const second = rig({ populate: false })
		await second.manager.restoreWorkspace(encode(data))
		await second.manager.whenDevicesStarted()
		expect(second.devices.keys.isConnected).toBe(true)
	})

	it("does not record a device as stopped while it is still connecting", async () => {
		const { manager, devices } = rig()
		// connect() has been called but not settled when the workspace is saved.
		expect(devices.keys.connect).toHaveBeenCalled()
		expect(decode(manager.exportWorkspace()).stoppedInputs).not.toContain(
			deviceId(devices.keys)
		)
		await manager.whenDevicesStarted()
	})
})

describe("permission gating", () => {
	it("starts microphone and camera devices only when already granted", async () => {
		permissions({ microphone: "granted", camera: "granted" })
		const { devices, manager } = rig()
		await manager.whenDevicesStarted()
		expect(devices["microphone-formant"].isConnected).toBe(true)
		expect(devices["camera-gestures"].isConnected).toBe(true)
		expect(manager.devicesAwaitingPermission()).toEqual([])
	})

	it("leaves prompt and denied devices stopped without asking, and lists them", async () => {
		permissions({ microphone: "prompt", camera: "denied" })
		const { devices, manager } = rig()
		const notified = vi.fn()
		manager.addEventListener(EVENT_DEVICES_AWAITING_PERMISSION, notified)
		await manager.whenDevicesStarted()
		expect(devices["microphone-formant"].connect).not.toHaveBeenCalled()
		expect(devices["camera-gestures"].connect).not.toHaveBeenCalled()
		expect(devices.keys.isConnected).toBe(true)
		const waiting = manager.devicesAwaitingPermission()
		expect(waiting.map((entry) => entry.device)).toEqual([
			devices["microphone-formant"],
			devices["camera-gestures"]
		])
		expect(waiting.map((entry) => entry.permissions)).toEqual([["microphone"], ["camera"]])
		expect(notified).toHaveBeenCalled()
	})

	it("treats a failing or missing permissions API as not granted", async () => {
		vi.stubGlobal("navigator", {
			permissions: {
				query: vi.fn(async () => {
					throw new TypeError("unsupported name")
				})
			}
		})
		const failing = rig()
		await failing.manager.whenDevicesStarted()
		expect(failing.devices["microphone-formant"].connect).not.toHaveBeenCalled()
		vi.stubGlobal("navigator", {})
		const missing = rig()
		await missing.manager.whenDevicesStarted()
		expect(missing.devices["camera-gestures"].connect).not.toHaveBeenCalled()
	})

	it("starts the waiting devices when asked from a click", async () => {
		permissions({ microphone: "prompt", camera: "prompt" })
		const { devices, manager } = rig()
		await manager.whenDevicesStarted()
		await manager.startDevicesAwaitingPermission("microphone")
		expect(devices["microphone-formant"].isConnected).toBe(true)
		expect(devices["camera-gestures"].isConnected).toBe(false)
		expect(manager.devicesAwaitingPermission().map((entry) => entry.device)).toEqual([
			devices["camera-gestures"]
		])
	})

	it("never calls connect for a gesture-only device, and reports why", async () => {
		const { devices } = rig({ autoStart: false })
		const outcome = await autoStartDevice(devices["ble-midi"])
		expect(outcome.result).toBe("needs-gesture")
		expect(devices["ble-midi"].connect).not.toHaveBeenCalled()
	})

	it("only starts devices that show a Start button", async () => {
		const { devices } = rig({ autoStart: false })
		const noControl = Object.assign(new ProbeInput(), { requiresConnectionControl: false })
		expect((await autoStartDevice(noControl)).result).toBe("no-control")
		expect((await autoStartDevice({ name: "plain" })).result).toBe("no-control")
		expect(noControl.connect).not.toHaveBeenCalled()
		expect((await autoStartDevice(devices.keys)).result).toBe("started")
		expect((await autoStartDevice(devices.keys)).result).toBe("already-connected")
	})

	it("leaves hot-plugged MIDI ports to their own discovery", async () => {
		const { devices } = rig({ autoStart: false })
		Object.assign(devices.keys.options, { autoManagedMidi: true })
		expect((await autoStartDevice(devices.keys)).result).toBe("no-control")
	})
})
const deferred = () => {
	let resolve!: () => void
	const promise = new Promise<void>((done) => (resolve = done))
	return { promise, resolve }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("devices that never ran are not remembered as stopped", () => {
	it("keeps a device that timed out in the picker out of the stopped lists", async () => {
		const { manager, chain } = rig()
		await manager.whenDevicesStarted()
		const slow = defineDevice(new ProbeInput(), { factory: "input", type: "probe" })
		slow.connect.mockImplementation(() => new Promise(() => {}))
		vi.spyOn(console, "warn").mockImplementation(() => {})
		// What the device picker does before handing the device over.
		const outcome = await autoStartDevice(slow, { timeoutMs: 5 })
		expect(outcome.result).toBe("failed")
		manager.addDevice(chain, slow, "input")
		await manager.whenDevicesStarted()
		expect(slow.connect).toHaveBeenCalledOnce()
		expect(decode(manager.exportWorkspace()).stoppedInputs).not.toContain(deviceId(slow))
	})

	it("keeps a device the picker failed to start out of the stopped lists", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {})
		const { manager, chain } = rig()
		await manager.whenDevicesStarted()
		const broken = defineDevice(new ProbeInput(), { factory: "input", type: "probe" })
		broken.connect.mockRejectedValue(new Error("no socket"))
		expect((await autoStartDevice(broken)).result).toBe("failed")
		manager.addDevice(chain, broken, "input")
		await manager.whenDevicesStarted()
		const data = decode(manager.exportWorkspace())
		expect(data.stoppedInputs).not.toContain(deviceId(broken))
		expect(data.stoppedOutputs).not.toContain(deviceId(broken))
	})

	it("remembers a manual Start then Stop on a device without connection events", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {})
		const { manager, chain, devices } = rig()
		const output = defineDevice(probeOutput(), { factory: "output", type: "probe-out" })
		output.connect.mockRejectedValueOnce(new Error("blocked"))
		manager.addDevice(chain, output as any, "output")
		await manager.whenDevicesStarted()
		expect(output.isConnected).toBe(false)
		expect(decode(manager.exportWorkspace()).stoppedOutputs).not.toContain(deviceId(output))
		// The person presses Start, the node reports the change, then they press Stop.
		await output.connect()
		chain.dispatchEvent(new Event("configurationChanged"))
		await output.disconnect()
		chain.dispatchEvent(new Event("configurationChanged"))
		expect(decode(manager.exportWorkspace()).stoppedOutputs).toContain(deviceId(output))
		expect(devices.sink.isConnected).toBe(true)
	})

	it("treats device motion as needing a gesture", async () => {
		const motion = defineDevice(new ProbeInput(), { factory: "input", type: "device-motion" })
		const outcome = await autoStartDevice(motion)
		expect(outcome.result).toBe("needs-gesture")
		expect(motion.connect).not.toHaveBeenCalled()
	})
})

describe("devices dropped while starting", () => {
	it("disconnects a device removed while connect() was pending", async () => {
		const { manager, chain } = rig()
		await manager.whenDevicesStarted()
		const gate = deferred()
		const late = defineDevice(new ProbeInput(), { factory: "input", type: "probe" })
		late.connect.mockImplementation(async () => {
			await gate.promise
			late.setAsConnected()
		})
		manager.addDevice(chain, late, "input")
		await tick()
		manager.removeDevice(chain, late, "input")
		await tick()
		late.disconnect.mockClear()
		gate.resolve()
		await manager.whenDevicesStarted()
		expect(late.disconnect).toHaveBeenCalled()
		expect(late.isConnected).toBe(false)
	})

	it("leaves a device that is still in a chain connected", async () => {
		const { manager, chain } = rig()
		await manager.whenDevicesStarted()
		const gate = deferred()
		const late = defineDevice(new ProbeInput(), { factory: "input", type: "probe" })
		late.connect.mockImplementation(async () => {
			await gate.promise
			late.setAsConnected()
		})
		manager.addDevice(chain, late, "input")
		await tick()
		gate.resolve()
		await manager.whenDevicesStarted()
		expect(late.isConnected).toBe(true)
		expect(late.disconnect).not.toHaveBeenCalled()
	})

	it("starts only a couple of devices at a time", async () => {
		const { manager, chain } = rig()
		await manager.whenDevicesStarted()
		const gate = deferred()
		let running = 0
		let peak = 0
		const added = Array.from({ length: 5 }, () => {
			const device = defineDevice(new ProbeInput(), { factory: "input", type: "probe" })
			device.connect.mockImplementation(async () => {
				peak = Math.max(peak, ++running)
				await gate.promise
				running--
				device.setAsConnected()
			})
			return device
		})
		added.forEach((device) => manager.addDevice(chain, device, "input"))
		await tick()
		expect(running).toBe(2)
		gate.resolve()
		await manager.whenDevicesStarted()
		expect(peak).toBe(2)
		expect(added.every((device) => device.isConnected)).toBe(true)
	})
})

describe("running state stays on this machine", () => {
	it("leaves the room export unchanged by a local Stop", async () => {
		const { manager, devices } = rig()
		await manager.whenDevicesStarted()
		const room = () => manager.exportWorkspace({ runState: false })
		const before = room()
		const full = manager.exportWorkspace()
		await devices.keys.disconnect()
		expect(room()).toBe(before)
		expect(manager.exportWorkspace()).not.toBe(full)
		expect(decode(before)).not.toHaveProperty("stoppedInputs")
	})

	it("keeps local Stops when a room workspace arrives", async () => {
		const first = rig()
		await first.manager.whenDevicesStarted()
		const shared = first.manager.exportWorkspace({ runState: false })
		const second = rig({ populate: false })
		await second.manager.restoreWorkspace(shared, { keepRunState: true })
		await second.manager.whenDevicesStarted()
		expect(second.devices.keys.isConnected).toBe(true)
		await second.devices.keys.disconnect()
		await second.manager.restoreWorkspace(shared, { keepRunState: true })
		await second.manager.whenDevicesStarted()
		expect(second.devices.keys.isConnected).toBe(false)
		expect(second.devices.sink.isConnected).toBe(true)
		expect(decode(second.manager.exportWorkspace()).stoppedInputs).toContain(
			deviceId(second.devices.keys)
		)
	})
})