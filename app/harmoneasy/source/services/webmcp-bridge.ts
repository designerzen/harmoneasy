import {
	getProtocolRegistry,
	ProtocolError,
	TOPIC_COMMANDS_CHANGED,
	TOPIC_PROPERTIES_LIST_CHANGED,
	type CommandDescriptor,
	type CommandRegistry,
	type Json
} from "audiobus/io/protocol-registry"

export interface WebMcpToolAnnotations {
	readOnlyHint?: boolean
}

export interface WebMcpToolResult {
	content: Array<{ type: "text"; text: string }>
	isError?: boolean
}

export interface WebMcpToolDefinition {
	name: string
	description: string
	inputSchema: Record<string, unknown>
	annotations?: WebMcpToolAnnotations
	execute: (args?: Record<string, unknown>) => Promise<WebMcpToolResult>
}

export interface ModelContextLike {
	registerTool?(
		tool: WebMcpToolDefinition,
		options?: { signal: AbortSignal }
	): void | Promise<void>
	unregisterTool?(name: string): void
	provideContext?(options: { tools: WebMcpToolDefinition[] }): void
	clearContext?(): void
}

export interface WebMcpBridge {
	readonly supported: boolean
	sync(): void
	destroy(): void
}

const READ_ONLY_COMMANDS = new Set([
	"transport.get",
	"presets.list",
	"ui.list",
	"workspace.get",
	"workspace.buildUrl"
])

export function webMcpToolName(commandId: string): string {
	return `harmoneasy_${commandId.replace(/[^A-Za-z0-9_-]/g, "_")}`
}

async function toolResult(run: () => Json | Promise<Json>): Promise<WebMcpToolResult> {
	try {
		const value = await run()
		return { content: [{ type: "text", text: JSON.stringify(value ?? null) }] }
	} catch (error) {
		// Browser agents cannot see messages from exceptions thrown by execute().
		if (!(error instanceof ProtocolError)) {
			throw error
		}
		const text = JSON.stringify({ code: error.code, message: error.message })
		return { isError: true, content: [{ type: "text", text }] }
	}
}

function commandTool(
	registry: CommandRegistry,
	descriptor: CommandDescriptor
): WebMcpToolDefinition {
	const readOnly = READ_ONLY_COMMANDS.has(descriptor.id)
	return {
		name: webMcpToolName(descriptor.id),
		description: descriptor.description
			? `${descriptor.title}: ${descriptor.description}`
			: descriptor.title,
		inputSchema: descriptor.inputSchema as unknown as Record<string, unknown>,
		...(readOnly ? { annotations: { readOnlyHint: true } } : {}),
		execute: (args) => toolResult(() => registry.call(descriptor.id, args ?? {}))
	}
}

function propertyTools(registry: CommandRegistry): WebMcpToolDefinition[] {
	const available = registry.listProperties().filter((property) => property.available)
	if (!available.length) {
		return []
	}
	const ids = available.map((property) => property.id)
	const writableIds = available
		.filter((property) => !property.readOnly)
		.map((property) => property.id)
	const tools: WebMcpToolDefinition[] = [
		{
			name: "harmoneasy_properties_list",
			description:
				"List available Harmoneasy runtime properties, schemas, units and writability",
			inputSchema: {
				type: "object",
				properties: {},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true },
			execute: () =>
				toolResult(
					() =>
						registry
							.listProperties()
							.filter((property) => property.available) as unknown as Json
				)
		},
		{
			name: "harmoneasy_properties_get",
			description: "Read the current value of a Harmoneasy runtime property",
			inputSchema: {
				type: "object",
				properties: {
					id: {
						type: "string",
						description: "Property ID from harmoneasy_properties_list",
						enum: ids
					}
				},
				required: ["id"],
				additionalProperties: false
			},
			annotations: { readOnlyHint: true },
			execute: (args) =>
				toolResult(async () => {
					const id = String(args?.id ?? "")
					return { id, value: await registry.getProperty(id) }
				})
		}
	]
	if (writableIds.length > 0) {
		tools.push({
			name: "harmoneasy_properties_set",
			description: "Write a new value to a writable Harmoneasy runtime property",
			inputSchema: {
				type: "object",
				properties: {
					id: {
						type: "string",
						description: "Writable property ID from harmoneasy_properties_list",
						enum: writableIds
					},
					value: {
						description: "New JSON value matching the property's schema"
					}
				},
				required: ["id", "value"],
				additionalProperties: false
			},
			execute: (args) =>
				toolResult(async () => {
					const id = String(args?.id ?? "")
					return { id, value: await registry.setProperty(id, args?.value) }
				})
		})
	}
	return tools
}

function resolveModelContext(target?: ModelContextLike | null): ModelContextLike | undefined {
	if (target !== undefined) {
		return target ?? undefined
	}
	if (typeof document !== "undefined") {
		const context = (document as Document & { modelContext?: ModelContextLike }).modelContext
		if (context) {
			return context
		}
	}
	const nav =
		typeof navigator !== "undefined"
			? (navigator as Navigator & { modelContext?: ModelContextLike })
			: undefined
	return nav?.modelContext
}

/**
 * Mirror Harmoneasy's shared CommandRegistry to the browser's WebMCP API (`document.modelContext`)
 * when available, keeping tool availability synchronized with runtime state.
 */
export function registerWebMcpBridge(
	registry = getProtocolRegistry(),
	modelContext?: ModelContextLike | null
): WebMcpBridge {
	const context = resolveModelContext(modelContext)
	const incremental = typeof context?.registerTool === "function"
	const declarative = typeof context?.provideContext === "function"
	if (!context || (!incremental && !declarative)) {
		return {
			supported: false,
			sync() {},
			destroy() {}
		}
	}
	const registered = new Map<string, { signature: string; controller: AbortController }>()
	let destroyed = false

	const unregister = (name: string) => {
		const entry = registered.get(name)
		registered.delete(name)
		if (typeof context.unregisterTool === "function") {
			try {
				context.unregisterTool(name)
			} catch {
				// Older browser previews may already have removed the tool.
			}
		} else {
			entry?.controller.abort()
		}
	}

	const register = async (tool: WebMcpToolDefinition, signature: string) => {
		const entry = { signature, controller: new AbortController() }
		// Reserve the name while the browser is still processing this registration.
		registered.set(tool.name, entry)
		try {
			await context.registerTool!(tool, { signal: entry.controller.signal })
		} catch (error) {
			if (registered.get(tool.name) === entry) {
				registered.delete(tool.name)
				console.warn(`WebMCP could not register ${tool.name}`, error)
			}
		}
	}

	const collectTools = (): WebMcpToolDefinition[] => {
		const commands = registry
			.list()
			.filter((descriptor) => descriptor.available)
			.map((descriptor) => commandTool(registry, descriptor))
		return [...commands, ...propertyTools(registry)]
	}

	const sync = () => {
		if (destroyed) {
			return
		}
		const tools = collectTools()
		if (incremental) {
			const next = new Map<string, { signature: string; tool: WebMcpToolDefinition }>()
			for (const tool of tools) {
				const signature = JSON.stringify({
					description: tool.description,
					inputSchema: tool.inputSchema,
					annotations: tool.annotations ?? null
				})
				next.set(tool.name, { signature, tool })
			}
			for (const [name, entry] of registered) {
				if (next.get(name)?.signature !== entry.signature) {
					unregister(name)
				}
			}
			for (const [name, entry] of next) {
				if (!registered.has(name)) {
					void register(entry.tool, entry.signature)
				}
			}
		} else if (declarative) {
			context.provideContext!({ tools })
		}
	}

	sync()
	const unobserve = registry.observe((topic) => {
		if (topic === TOPIC_COMMANDS_CHANGED || topic === TOPIC_PROPERTIES_LIST_CHANGED) {
			sync()
		}
	})

	return {
		supported: true,
		sync,
		destroy() {
			if (destroyed) {
				return
			}
			destroyed = true
			unobserve()
			if (incremental) {
				for (const name of registered.keys()) {
					unregister(name)
				}
			} else if (typeof context.clearContext === "function") {
				context.clearContext()
			}
		}
	}
}