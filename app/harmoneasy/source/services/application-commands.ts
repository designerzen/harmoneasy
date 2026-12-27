import {
	EMPTY_SCHEMA,
	getProtocolRegistry,
	ProtocolError,
	TOPIC_COMMANDS_CHANGED,
	TOPIC_PROPERTIES_CHANGED,
	TOPIC_PROPERTIES_LIST_CHANGED,
	TOPIC_TRANSPORT_CHANGED,
	type Json
} from "audiobus/io/protocol-registry"
import { parsePresetPage, type PresetPage } from "./preset-page"

export interface ApplicationCommandHost {
	getTransport(): { bpm: number; running: boolean; clockSource: string }
	canSetTempo(): boolean
	setTempo(bpm: number): void
	transport(action: "start" | "stop"): Promise<void>
	panic(): void
	presets(): Promise<ApplicationPreset[]>
	loadPreset(id: string): Promise<void>
	getWorkspace?(): Json
	applySetup?(page: PresetPage): Promise<void>
	buildUrl?(options: Record<string, string | string[]>, source?: string): string
}

export interface ApplicationPreset {
	id: string
	name: string
	category: string
	description: string
	/** Whether the preset has an audioBus Protocol Input, so remote control continues after loading. */
	remote: boolean
}

/** Both the palette and remote inputs invoke these application service handlers. */
export function registerApplicationCommands(
	host: ApplicationCommandHost,
	registry = getProtocolRegistry()
) {
	const publish = () => registry.publish(TOPIC_TRANSPORT_CHANGED, host.getTransport())
	const unregister = [
		registry.register({
			id: "transport.get",
			title: "Read transport state",
			description: "Read tempo in BPM, playback state and clock source",
			inputSchema: EMPTY_SCHEMA,
			execute: () => host.getTransport()
		}),
		registry.register({
			id: "transport.setTempo",
			title: "Set application tempo",
			description: "Set internal clock tempo in beats per minute (10–303)",
			inputSchema: {
				type: "object",
				properties: { bpm: { type: "number", minimum: 10, maximum: 303 } },
				required: ["bpm"],
				additionalProperties: false
			},
			available: () => host.canSetTempo(),
			execute: ({ bpm }) => {
				host.setTempo(bpm as number)
				publish()
				return host.getTransport()
			}
		}),
		...(["start", "stop"] as const).map((action) =>
			registry.register({
				id: `transport.${action}`,
				title:
					action === "start" ? "Start application playback" : "Stop application playback",
				description: `${action === "start" ? "Start" : "Stop"} the application transport`,
				inputSchema: EMPTY_SCHEMA,
				available: () =>
					!["shared", "midi", "dvs"].includes(host.getTransport().clockSource),
				execute: async () => {
					await host.transport(action)
					publish()
					return host.getTransport()
				}
			})
		),
		registry.register({
			id: "app.panic",
			title: "Silence all application notes",
			description: "Release playing notes across all chains",
			inputSchema: EMPTY_SCHEMA,
			execute: () => {
				host.panic()
				return null
			}
		}),
		registry.register({
			id: "presets.list",
			title: "List presets",
			description:
				"Published presets that presets.load applies, optionally filtered by a search",
			inputSchema: {
				type: "object",
				properties: { query: { type: "string", description: "Name, category or text" } },
				additionalProperties: false
			},
			execute: async ({ query }) => {
				const words = String(query ?? "")
					.toLowerCase()
					.split(/\s+/)
					.filter(Boolean)
				return (await host.presets())
					.filter((preset) => {
						const text = Object.values(preset).join(" ").toLowerCase()
						return words.every((word) => text.includes(word))
					})
					.map((preset) => ({ ...preset }))
			}
		}),
		registry.register({
			id: "presets.load",
			title: "Load a preset",
			description:
				"Replace the workspace with a published preset from presets.list. Connections close while it loads; reconnect afterwards",
			inputSchema: {
				type: "object",
				properties: { id: { type: "string", description: "Preset ID from presets.list" } },
				required: ["id"],
				additionalProperties: false
			},
			execute: async ({ id }) => {
				const preset = (await host.presets()).find((item) => item.id === id)
				if (!preset) {
					throw new ProtocolError("invalid_params", `Unknown preset: ${id}`)
				}
				// Reply first: replacing the workspace replaces the Input this request arrived on.
				setTimeout(() => {
					host.loadPreset(preset.id).catch((error) =>
						console.error("Failed to load preset remotely:", error)
					)
				}, 0)
				return { ...preset }
			}
		})
	]
	const workspaceCommands: string[] = []
	if (host.getWorkspace) {
		workspaceCommands.push("workspace.get")
		unregister.push(
			registry.register({
				id: "workspace.get",
				title: "Read workspace setup",
				description:
					"Read the current workspace as a Harmoneasy preset v1 object (chains, devices, routing, clock and MIDI controls)",
				inputSchema: EMPTY_SCHEMA,
				execute: () => host.getWorkspace!()
			})
		)
	}
	if (host.applySetup) {
		workspaceCommands.push("workspace.applySetup")
		unregister.push(
			registry.register({
				id: "workspace.applySetup",
				title: "Apply workspace setup",
				description:
					"Validate and replace the running workspace with a harmoneasy-preset v1 JSON string. Connections close while it loads; reconnect afterwards",
				inputSchema: {
					type: "object",
					properties: {
						setup: {
							type: "string",
							description: "JSON string matching the harmoneasy-preset v1 format"
						}
					},
					required: ["setup"],
					additionalProperties: false
				},
				execute: ({ setup }) => {
					let page: PresetPage
					try {
						page = parsePresetPage(setup as string)
					} catch (error) {
						throw new ProtocolError(
							"invalid_params",
							error instanceof Error ? error.message : "Invalid Harmoneasy preset"
						)
					}
					const devices = Array.isArray(page.workspace.devices)
						? page.workspace.devices
						: []
					const chains = Array.isArray(page.workspace.chains) ? page.workspace.chains : []
					const remote = devices.some(
						(device: { direction?: string; definition?: { type?: string } }) =>
							device.direction === "input" && device.definition?.type === "protocol"
					)
					// Reply first: replacing the workspace replaces the Input this request arrived on.
					setTimeout(() => {
						host.applySetup!(page).catch((error) =>
							console.error("Failed to apply workspace setup remotely:", error)
						)
					}, 0)
					return {
						name: page.name,
						chains: chains.length,
						devices: devices.length,
						remote
					}
				}
			})
		)
	}
	if (host.buildUrl) {
		workspaceCommands.push("workspace.buildUrl")
		unregister.push(
			registry.register({
				id: "workspace.buildUrl",
				title: "Build preset URL",
				description:
					"Build and validate a shareable parts/v1 URL from a JSON object of parameters and an optional local preset route",
				inputSchema: {
					type: "object",
					properties: {
						options: {
							type: "string",
							description:
								"JSON object mapping parts/v1 keys to string values or string arrays"
						},
						source: {
							type: "string",
							description:
								"Optional local preset or play route to extend (e.g. presets/songs/ode-to-joy)"
						}
					},
					required: ["options"],
					additionalProperties: false
				},
				execute: ({ options, source }) => {
					let parsed: unknown
					try {
						parsed = JSON.parse(options as string)
					} catch (error) {
						throw new ProtocolError(
							"invalid_params",
							error instanceof Error ? error.message : "Invalid options JSON"
						)
					}
					if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
						throw new ProtocolError(
							"invalid_params",
							"options must be a JSON object mapping parameter names to string or string[] values"
						)
					}
					const normalized: Record<string, string | string[]> = {}
					for (const [key, value] of Object.entries(parsed)) {
						if (typeof value === "string") {
							normalized[key] = value
						} else if (
							Array.isArray(value) &&
							value.every((item) => typeof item === "string")
						) {
							normalized[key] = value
						} else {
							throw new ProtocolError(
								"invalid_params",
								`Option ${key} must be a string or an array of strings`
							)
						}
					}
					try {
						const url = host.buildUrl!(
							normalized,
							typeof source === "string" ? source : ""
						)
						return { url }
					} catch (error) {
						throw new ProtocolError(
							"invalid_params",
							error instanceof Error ? error.message : "Invalid parts URL"
						)
					}
				}
			})
		)
	}
	if (workspaceCommands.length > 0) {
		unregister.push(
			registry.registerBundle({
				id: "org.audiobus.workspace",
				version: 1,
				commands: workspaceCommands,
				properties: []
			})
		)
	}
	unregister.push(
		// Subscribers receive current transport state with the subscription, then changes.
		registry.retain(TOPIC_TRANSPORT_CHANGED, () => host.getTransport()),
		registry.registerProperty({
			id: "transport.tempo",
			title: "Tempo",
			description: "Internal clock tempo",
			unit: "BPM",
			schema: { type: "number", minimum: 10, maximum: 303 },
			get: () => host.getTransport().bpm,
			set: async (value) => {
				await registry.call("transport.setTempo", { bpm: value })
			},
			writable: () => host.canSetTempo()
		}),
		registry.registerProperty({
			id: "transport.running",
			title: "Playback running",
			description: "Whether the transport is playing",
			schema: { type: "boolean" },
			get: () => host.getTransport().running
		}),
		registry.registerProperty({
			id: "transport.clockSource",
			title: "Clock source",
			description: "The active transport clock source",
			schema: { type: "string" },
			get: () => host.getTransport().clockSource
		}),
		registry.registerBundle({
			id: "org.audiobus.transport",
			version: 1,
			commands: [
				"transport.get",
				"transport.setTempo",
				"transport.start",
				"transport.stop",
				"app.panic"
			],
			properties: ["transport.tempo", "transport.running", "transport.clockSource"]
		})
	)
	// Include changes made by local controls, external clocks, and room peers.
	const snapshot = () => JSON.stringify([host.getTransport(), host.canSetTempo()])
	let previous = snapshot()
	let properties = host.getTransport()
	const interval = setInterval(() => {
		const current = snapshot()
		if (current === previous) {
			return
		}
		previous = current
		publish()
		registry.publish(TOPIC_COMMANDS_CHANGED, null)
		registry.publish(TOPIC_PROPERTIES_LIST_CHANGED, null)
		const currentProperties = host.getTransport()
		for (const [key, id] of [
			["bpm", "transport.tempo"],
			["running", "transport.running"],
			["clockSource", "transport.clockSource"]
		] as const) {
			if (properties[key] !== currentProperties[key]) {
				registry.publish(TOPIC_PROPERTIES_CHANGED, { id, value: currentProperties[key] })
			}
		}
		properties = currentProperties
	}, 100)
	return () => {
		clearInterval(interval)
		unregister.forEach((remove) => remove())
	}
}