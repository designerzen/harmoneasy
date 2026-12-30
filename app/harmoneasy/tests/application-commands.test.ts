import { afterEach, expect, it, vi } from "vitest"
import { CommandRegistry } from "audiobus/io/protocol-registry"
import { registerApplicationCommands } from "../source/services/application-commands"

afterEach(() => vi.useRealTimers())

it("shares transport handlers, validates tempo, observes local changes and unregisters", async () => {
	vi.useFakeTimers()
	const registry = new CommandRegistry()
	let bpm = 120,
		running = false,
		internal = true
	const panic = vi.fn()
	const events: string[] = []
	registry.observe((topic) => events.push(topic))
	const remove = registerApplicationCommands(
		{
			getTransport: () => ({ bpm, running, clockSource: internal ? "internal" : "shared" }),
			canSetTempo: () => internal,
			setTempo: (value) => {
				bpm = value
			},
			transport: async (action) => {
				running = action === "start"
			},
			panic,
			presets: async () => [],
			loadPreset: async () => {}
		},
		registry
	)
	expect(await registry.call("transport.setTempo", { bpm: 130 })).toEqual({
		bpm: 130,
		running: false,
		clockSource: "internal"
	})
	await expect(registry.call("transport.setTempo", { bpm: 999 })).rejects.toMatchObject({
		code: "invalid_params"
	})
	expect(bpm).toBe(130)
	expect(
		registry.listProperties().find((property) => property.id === "transport.tempo")?.unit
	).toBe("BPM")
	expect(await registry.getProperty("transport.tempo")).toBe(130)
	await registry.setProperty("transport.tempo", 135)
	expect(bpm).toBe(135)
	expect(registry.listBundles()[0].id).toBe("org.audiobus.transport")
	await registry.call("transport.start")
	expect(running).toBe(true)
	await registry.call("transport.stop")
	expect(running).toBe(false)
	await registry.call("app.panic")
	expect(panic).toHaveBeenCalledOnce()
	expect(registry.readRetained("transport.changed")).toEqual({
		value: { bpm: 135, running: false, clockSource: "internal" }
	})
	internal = false
	await vi.advanceTimersByTimeAsync(100)
	expect(events).toContain("transport.changed")
	expect(registry.list().find((command) => command.id === "transport.setTempo")?.available).toBe(
		false
	)
	await expect(registry.call("transport.setTempo", { bpm: 120 })).rejects.toMatchObject({
		code: "unavailable"
	})
	await expect(registry.call("transport.start")).rejects.toMatchObject({ code: "unavailable" })
	await expect(registry.setProperty("transport.tempo", 140)).rejects.toMatchObject({
		code: "read_only"
	})
	remove()
	expect(registry.list()).toEqual([])
	expect(registry.listProperties()).toEqual([])
	expect(registry.listBundles()).toEqual([])
	expect(registry.readRetained("transport.changed")).toBeUndefined()
	expect(vi.getTimerCount()).toBe(0)
})

it("lists and loads published presets, replying before the workspace is replaced", async () => {
	vi.useFakeTimers()
	const registry = new CommandRegistry()
	const loadPreset = vi.fn(async () => {})
	const presets = [
		{
			id: "protocol-step-song",
			name: "audioBus Protocol — Step through a song",
			category: "audioBus Protocol",
			description: "Step through a song",
			remote: true
		},
		{ id: "ode-to-joy", name: "Ode to Joy", category: "Songs", description: "", remote: false }
	]
	const remove = registerApplicationCommands(
		{
			getTransport: () => ({ bpm: 120, running: false, clockSource: "internal" }),
			canSetTempo: () => true,
			setTempo: () => {},
			transport: async () => {},
			panic: () => {},
			presets: async () => presets,
			loadPreset
		},
		registry
	)
	expect(await registry.call("presets.list")).toEqual(presets)
	expect(await registry.call("presets.list", { query: "protocol STEP" })).toEqual([presets[0]])
	await expect(registry.call("presets.load", { id: "missing" })).rejects.toMatchObject({
		code: "invalid_params"
	})
	expect(await registry.call("presets.load", { id: "ode-to-joy" })).toEqual(presets[1])
	expect(loadPreset).not.toHaveBeenCalled()
	await vi.advanceTimersByTimeAsync(0)
	expect(loadPreset).toHaveBeenCalledWith("ode-to-joy")
	remove()
	expect(registry.list().some((command) => command.id.startsWith("presets."))).toBe(false)
})

it("reads, validates, applies workspace setups and builds parts URLs", async () => {
	vi.useFakeTimers()
	const registry = new CommandRegistry()
	const applied: any[] = []
	const snapshot = {
		format: "harmoneasy-preset",
		version: 1,
		name: "Current workspace",
		description: "Live snapshot",
		clock: { bpm: 110, swing: 0, divisions: 24, bars: 4 },
		midiControls: { enabled: true, bindings: [] },
		workspace: {
			version: 2,
			activeChainId: "main",
			devices: [
				{
					id: "remote",
					direction: "input",
					definition: {
						factory: "input",
						type: "protocol",
						options: { acceptUnpaired: true }
					}
				},
				{
					id: "synth",
					direction: "output",
					definition: { factory: "output", type: "moog" }
				}
			],
			chains: [
				{
					id: "main",
					options: { name: "Main", active: true },
					inputs: ["remote"],
					outputs: ["synth"],
					transformers: "[]"
				}
			]
		}
	}
	const remove = registerApplicationCommands(
		{
			getTransport: () => ({ bpm: 110, running: false, clockSource: "internal" }),
			canSetTempo: () => true,
			setTempo: () => {},
			transport: async () => {},
			panic: () => {},
			presets: async () => [],
			loadPreset: async () => {},
			getWorkspace: () => snapshot,
			applySetup: async (page) => {
				applied.push(page)
			},
			buildUrl: (options, source) =>
				`https://example.test/${source ? `${source}/` : ""}parts/v1/?${new URLSearchParams(
					Object.entries(options).flatMap(([k, v]) =>
						Array.isArray(v) ? v.map((item) => [k, item]) : [[k, v]]
					)
				).toString()}`
		},
		registry
	)
	expect(registry.listBundles().map((bundle) => bundle.id)).toContain("org.audiobus.workspace")
	expect(await registry.call("workspace.get")).toEqual(snapshot)
	await expect(
		registry.call("workspace.applySetup", { setup: "{bad json" })
	).rejects.toMatchObject({ code: "invalid_params" })
	await expect(
		registry.call("workspace.applySetup", { setup: JSON.stringify({ format: "wrong" }) })
	).rejects.toMatchObject({ code: "invalid_params" })
	expect(
		await registry.call("workspace.applySetup", { setup: JSON.stringify(snapshot) })
	).toEqual({
		name: "Current workspace",
		chains: 1,
		devices: 2,
		remote: true
	})
	expect(applied).toHaveLength(0)
	await vi.advanceTimersByTimeAsync(0)
	expect(applied).toHaveLength(1)
	expect(applied[0].name).toBe("Current workspace")
	expect(
		await registry.call("workspace.buildUrl", {
			options: JSON.stringify({ outputs: ["moog", "notation"], bpm: "120" }),
			source: "presets/songs/ode-to-joy"
		})
	).toEqual({
		url: "https://example.test/presets/songs/ode-to-joy/parts/v1/?outputs=moog&outputs=notation&bpm=120"
	})
	await expect(
		registry.call("workspace.buildUrl", { options: JSON.stringify({ bpm: 120 }) })
	).rejects.toMatchObject({ code: "invalid_params" })
	remove()
	expect(registry.list().some((command) => command.id.startsWith("workspace."))).toBe(false)
})