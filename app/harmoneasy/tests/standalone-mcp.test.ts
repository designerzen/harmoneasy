// @vitest-environment happy-dom
import { once } from "node:events"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js"
import { EVENT_ERROR } from "audiobus/events/event-constants"
import { EMPTY_SCHEMA, getProtocolRegistry } from "audiobus/io/protocol-registry"
import { afterEach, expect, it, vi } from "vitest"
import { connectStandaloneMcp } from "../source/services/standalone-mcp"

const Socket = createRequire(import.meta.url)("ws")
const origin = "http://localhost:1999"

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
	window.history.replaceState(null, "", "/")
	document.body.replaceChildren()
})

it("ignores normal navigation and requires approval before opening a loopback connection", () => {
	const confirm = vi.fn(() => false)
	vi.stubGlobal("confirm", confirm)
	const socket = vi.fn()
	vi.stubGlobal("WebSocket", socket)
	for (const hash of [
		"",
		"#mcp=example.org",
		"#mcp=1234.invalid",
		"#player=1&mcp=1234." + "a".repeat(64)
	]) {
		window.history.replaceState(null, "", "/" + hash)
		connectStandaloneMcp()
	}
	expect(confirm).not.toHaveBeenCalled()
	window.history.replaceState(null, "", "/#keep=yes&mcp=1234." + "a".repeat(64))
	connectStandaloneMcp()
	expect(window.location.hash).toBe("#keep=yes")
	expect(confirm).toHaveBeenCalledOnce()
	expect(socket).not.toHaveBeenCalled()
})

it("pairs a single tab with the stdio server and mirrors tool changes, calls and disconnection", async () => {
	const client = new Client({ name: "test", version: "1" })
	const changed = vi.fn()
	client.setNotificationHandler(ToolListChangedNotificationSchema, changed)
	const call = (name: string, args = {}) => client.callTool({ name, arguments: args })
	const names = async () => (await client.listTools()).tools.map((tool) => tool.name)
	const session = async () => JSON.parse((await call("harmoneasy_session")).content[0].text)
	const registry = getProtocolRegistry()
	let bpm = 120
	const remove = registry.register({
		id: "transport.setTempo",
		title: "Set tempo",
		description: "Set BPM",
		inputSchema: {
			type: "object",
			properties: { bpm: { type: "number", maximum: 303 } },
			required: ["bpm"],
			additionalProperties: false
		},
		execute: (args) => {
			bpm = args.bpm as number
			return { bpm }
		}
	})
	try {
		await client.connect(
			new StdioClientTransport({
				command: process.execPath,
				args: [resolve("scripts/mcp-server.mjs")],
				env: { HARMONEASY_URL: origin + "/#keep=yes" }
			})
		)
		const set = "harmoneasy_transport_setTempo"
		expect((await call(set)).isError).toBe(true)
		const url = new URL((await session()).url)
		const [port, token] = new URLSearchParams(url.hash.slice(1)).get("mcp")!.split(".")
		const rejected = async (origin: string, secret: string) => {
			const socket = new Socket(`ws://127.0.0.1:${port}/`, `harmoneasy.${secret}`, { origin })
			const [error] = await once(socket, EVENT_ERROR)
			expect(error.message).toContain("401")
		}
		await rejected("https://other.example", token)
		await rejected(origin, "bad-token")
		vi.stubGlobal(
			"WebSocket",
			class extends Socket {
				constructor(address: string, protocol: string) {
					super(address, protocol, { origin })
				}
			}
		)
		vi.stubGlobal("confirm", () => true)
		const anchor = document.createElement("span")
		anchor.id = "action-bar"
		document.body.append(anchor)
		window.history.replaceState(null, "", "/" + url.hash)
		connectStandaloneMcp()
		expect(window.location.hash).toBe("#keep=yes")
		await vi.waitFor(() => expect(changed).toHaveBeenCalled())
		expect(await names()).toContain(set)
		expect((await call(set, { bpm: 999 })).isError).toBe(true)
		expect(bpm).toBe(120)
		await call(set, { bpm: 130 })
		expect(bpm).toBe(130)
		await call("harmoneasy_call", { name: set, arguments: { bpm: 135 } })
		expect(bpm).toBe(135)
		remove()
		await vi.waitFor(async () => expect(await names()).not.toContain(set))
		const started = vi.fn()
		const stop = registry.register({
			id: "test.wait",
			title: "Wait",
			description: "Pending call",
			inputSchema: EMPTY_SCHEMA,
			execute: () =>
				new Promise<null>(() => {
					started()
				})
		})
		try {
			await vi.waitFor(async () => expect(await names()).toContain("harmoneasy_test_wait"))
			const pending = call("harmoneasy_test_wait")
			await vi.waitFor(() => expect(started).toHaveBeenCalled())
			document.querySelector<HTMLButtonElement>("ag-button button")!.click()
			expect((await pending).isError).toBe(true)
			expect(await names()).toEqual(["harmoneasy_session", "harmoneasy_call"])
			expect((await session()).url).not.toBe(url.href)
			await rejected(origin, token)
		} finally {
			stop()
		}
	} finally {
		remove()
		await client.close()
	}
}, 20000)