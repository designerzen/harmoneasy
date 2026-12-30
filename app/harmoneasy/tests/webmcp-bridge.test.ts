import { expect, it, vi } from "vitest"
import {
	CommandRegistry,
	EMPTY_SCHEMA,
	TOPIC_COMMANDS_CHANGED,
	TOPIC_PROPERTIES_LIST_CHANGED
} from "audiobus/io/protocol-registry"
import {
	registerWebMcpBridge,
	webMcpToolName,
	type ModelContextLike,
	type WebMcpToolDefinition
} from "../source/services/webmcp-bridge"

it("is a clean no-op when WebMCP is unavailable", () => {
	const registry = new CommandRegistry()
	const bridge = registerWebMcpBridge(registry, null)
	expect(bridge.supported).toBe(false)
	bridge.sync()
	bridge.destroy()
})

it("uses document.modelContext and aborts only changed or removed registrations", async () => {
	const registry = new CommandRegistry()
	const registerTool = vi.fn(
		async (_tool: WebMcpToolDefinition, _options: { signal: AbortSignal }) => {}
	)
	const legacy = vi.fn()
	vi.stubGlobal("document", { modelContext: { registerTool } })
	vi.stubGlobal("navigator", { modelContext: { registerTool: legacy } })
	try {
		const bridge = registerWebMcpBridge(registry)
		expect(bridge.supported).toBe(true)
		const remove = registry.registerProperty({
			id: "transport.running",
			title: "Playback",
			description: "Whether playback is running",
			schema: { type: "boolean" },
			get: () => false
		})
		bridge.sync()
		expect(registerTool).toHaveBeenCalledTimes(2)
		const [[list, listOptions], [get, getOptions]] = registerTool.mock.calls
		expect(list.name).toBe("harmoneasy_properties_list")
		expect(get.name).toBe("harmoneasy_properties_get")
		registry.registerProperty({
			id: "transport.tempo",
			title: "Tempo",
			description: "Clock tempo",
			schema: { type: "number" },
			get: () => 120
		})
		expect(registerTool).toHaveBeenCalledTimes(3)
		expect(listOptions.signal.aborted).toBe(false)
		expect(getOptions.signal.aborted).toBe(true)
		const [updated, options] = registerTool.mock.calls[2]
		expect(updated.inputSchema).toMatchObject({
			properties: { id: { enum: ["transport.running", "transport.tempo"] } }
		})
		const result = await updated.execute({ id: "transport.tempo" })
		expect(JSON.parse(result.content[0].text)).toEqual({ id: "transport.tempo", value: 120 })
		remove()
		expect(options.signal.aborted).toBe(true)
		bridge.destroy()
		bridge.sync()
		expect(registerTool).toHaveBeenCalledTimes(4)
		expect(registerTool.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true)
		expect(legacy).not.toHaveBeenCalled()
	} finally {
		vi.unstubAllGlobals()
	}
})

it("isolates failed registrations and retries them without duplicating successful tools", async () => {
	const registry = new CommandRegistry()
	for (const id of ["a", "b", "c"]) {
		registry.register({
			id,
			title: id,
			description: id,
			inputSchema: EMPTY_SCHEMA,
			execute: () => null
		})
	}
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
	const registerTool = vi
		.fn(async (_tool: WebMcpToolDefinition) => {})
		.mockImplementationOnce(() => {
			throw new Error("Registration failed")
		})
		.mockRejectedValueOnce(new Error("Registration rejected"))
	try {
		const bridge = registerWebMcpBridge(registry, { registerTool })
		await Promise.resolve()
		expect(warn).toHaveBeenCalledTimes(2)
		bridge.sync()
		expect(registerTool.mock.calls.map(([tool]) => tool.name)).toEqual([
			"harmoneasy_a",
			"harmoneasy_b",
			"harmoneasy_c",
			"harmoneasy_a",
			"harmoneasy_b"
		])
		bridge.destroy()
	} finally {
		warn.mockRestore()
	}
})

it("mirrors available commands and properties with registerTool/unregisterTool and tracks changes", async () => {
	const registry = new CommandRegistry()
	let bpm = 120
	let canSet = true
	registry.register({
		id: "transport.get",
		title: "Read transport",
		description: "Read tempo and playback state",
		inputSchema: EMPTY_SCHEMA,
		execute: () => ({ bpm, running: false })
	})
	registry.register({
		id: "transport.setTempo",
		title: "Set tempo",
		description: "Change BPM",
		inputSchema: {
			type: "object",
			properties: { bpm: { type: "number", minimum: 10, maximum: 303 } },
			required: ["bpm"],
			additionalProperties: false
		},
		available: () => canSet,
		execute: ({ bpm: next }) => {
			bpm = next as number
			return { bpm }
		}
	})
	registry.registerProperty({
		id: "transport.tempo",
		title: "Tempo",
		description: "Clock tempo",
		unit: "BPM",
		schema: { type: "number", minimum: 10, maximum: 303 },
		get: () => bpm,
		set: (value) => {
			bpm = value as number
		},
		writable: () => canSet
	})

	const registered = new Map<string, WebMcpToolDefinition>()
	const modelContext: ModelContextLike = {
		registerTool: vi.fn((tool) => {
			registered.set(tool.name, tool)
		}),
		unregisterTool: vi.fn((name) => {
			registered.delete(name)
		})
	}
	const bridge = registerWebMcpBridge(registry, modelContext)
	expect(bridge.supported).toBe(true)
	expect([...registered.keys()].sort()).toEqual([
		"harmoneasy_properties_get",
		"harmoneasy_properties_list",
		"harmoneasy_properties_set",
		webMcpToolName("transport.get"),
		webMcpToolName("transport.setTempo")
	])
	expect(registered.get("harmoneasy_transport_get")?.annotations?.readOnlyHint).toBe(true)
	expect(
		registered.get("harmoneasy_transport_setTempo")?.annotations?.readOnlyHint
	).toBeUndefined()

	const setResult = await registered.get("harmoneasy_transport_setTempo")!.execute({ bpm: 132 })
	expect(JSON.parse(setResult.content[0].text)).toEqual({ bpm: 132 })
	expect(bpm).toBe(132)

	const propGet = await registered
		.get("harmoneasy_properties_get")!
		.execute({ id: "transport.tempo" })
	expect(JSON.parse(propGet.content[0].text)).toEqual({ id: "transport.tempo", value: 132 })

	const propSet = await registered
		.get("harmoneasy_properties_set")!
		.execute({ id: "transport.tempo", value: 140 })
	expect(JSON.parse(propSet.content[0].text)).toEqual({ id: "transport.tempo", value: 140 })
	expect(bpm).toBe(140)

	const invalid = await registered.get("harmoneasy_transport_setTempo")!.execute({ bpm: 500 })
	expect(invalid.isError).toBe(true)
	expect(JSON.parse(invalid.content[0].text)).toMatchObject({
		code: "invalid_params",
		message: expect.stringContaining("bpm")
	})
	const setter = registered.get("harmoneasy_properties_set")!

	// Making tempo read-only removes setTempo and properties_set on registry change notifications.
	canSet = false
	registry.publish(TOPIC_COMMANDS_CHANGED, null)
	registry.publish(TOPIC_PROPERTIES_LIST_CHANGED, null)
	expect(registered.has("harmoneasy_transport_setTempo")).toBe(false)
	expect(registered.has("harmoneasy_properties_set")).toBe(false)
	expect(registered.has("harmoneasy_transport_get")).toBe(true)
	const stale = await setter.execute({ id: "transport.tempo", value: 100 })
	expect(stale.isError).toBe(true)
	expect(JSON.parse(stale.content[0].text).code).toBe("read_only")
	expect(bpm).toBe(140)

	bridge.destroy()
	expect(registered.size).toBe(0)
})

it("falls back to declarative provideContext/clearContext when registerTool is absent", () => {
	const registry = new CommandRegistry()
	registry.register({
		id: "app.panic",
		title: "Panic",
		description: "Silence all notes",
		inputSchema: EMPTY_SCHEMA,
		execute: () => null
	})
	const provideContext = vi.fn()
	const clearContext = vi.fn()
	const bridge = registerWebMcpBridge(registry, { provideContext, clearContext })
	expect(bridge.supported).toBe(true)
	expect(provideContext).toHaveBeenCalledOnce()
	expect(
		provideContext.mock.calls[0][0].tools.map((tool: WebMcpToolDefinition) => tool.name)
	).toEqual(["harmoneasy_app_panic"])
	bridge.destroy()
	expect(clearContext).toHaveBeenCalledOnce()
})