import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import {
	CallToolRequestSchema,
	CallToolResultSchema,
	ListToolsRequestSchema,
	ToolSchema
} from "@modelcontextprotocol/sdk/types.js"
import { WebSocket, WebSocketServer } from "ws"
import manifest from "../package.json" with { type: "json" }

const EVENT_CONNECTION = "connection",
	EVENT_MESSAGE = "message",
	EVENT_CLOSE = "close"
const EVENT_LISTENING = "listening",
	EVENT_ERROR = "error",
	EVENT_END = "end",
	EVENT_ABORT = "abort"
const SESSION = "harmoneasy_session"
const CALL = "harmoneasy_call"
const localTools = [
	{
		name: SESSION,
		description:
			"Get the private link to pair Harmoneasy or list the connected tab's live tools. Ask the user to open the link, confirm control and start the app.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: true }
	},
	{
		// Some clients cache tools/list at startup, before the user pairs the app.
		name: CALL,
		description:
			"Run a live tool listed by harmoneasy_session when the client cannot refresh its tools.",
		inputSchema: {
			type: "object",
			properties: { name: { type: "string" }, arguments: { type: "object" } },
			required: ["name"],
			additionalProperties: false
		}
	}
]

const app = new URL(process.env.HARMONEASY_URL ?? "http://localhost:1999/")
if (!["http:", "https:"].includes(app.protocol) || app.username || app.password) {
	throw new Error("HARMONEASY_URL must be an HTTP(S) app URL without credentials")
}
const server = new Server(
	{ name: "harmoneasy", version: manifest.version },
	{ capabilities: { tools: { listChanged: true } } }
)
const token = () => randomBytes(32).toString("hex")
let secret = token()
let tab
let tools = []
let nextId = 0
const pending = new Map()
const sockets = new WebSocketServer({
	host: "127.0.0.1",
	port: 0,
	maxPayload: 8 * 1024 * 1024,
	verifyClient: ({ origin, req }) =>
		!tab &&
		origin === app.origin &&
		req.url === "/" &&
		req.headers["sec-websocket-protocol"] === `harmoneasy.${secret}`
})
await once(sockets, EVENT_LISTENING)

const result = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] })
const failure = (error) => ({ ...result({ error }), isError: true })
function session() {
	if (tab) {
		return result({ connected: true, tools })
	}
	const url = new URL(app)
	const hash = new URLSearchParams(url.hash.slice(1))
	hash.set("mcp", `${sockets.address().port}.${secret}`)
	url.hash = hash.toString()
	return result({
		connected: false,
		url: url.href,
		instructions:
			"Open this private link on this computer, approve control and start Harmoneasy. Close the tab to disconnect."
	})
}

function updateTools(next) {
	tools = next
	server.sendToolListChanged().catch((error) => console.error(error.message))
}

sockets.on(EVENT_CONNECTION, (socket) => {
	tab = socket
	secret = token()
	socket.on(EVENT_ERROR, () => socket.terminate())
	socket.on(EVENT_CLOSE, () => {
		tab = undefined
		for (const finish of pending.values()) {
			finish(failure("Harmoneasy disconnected. Call harmoneasy_session to reconnect."))
		}
		updateTools([])
	})
	socket.on(EVENT_MESSAGE, (data) => {
		try {
			const message = JSON.parse(data.toString())
			if (message.type === "tools") {
				const next = ToolSchema.array().parse(message.tools)
				if (
					next.some(
						({ name }) =>
							!name.startsWith("harmoneasy_") || name === SESSION || name === CALL
					) ||
					new Set(next.map(({ name }) => name)).size !== next.length
				) {
					throw new Error("Invalid tool names")
				}
				updateTools(next)
			} else if (message.type === "result") {
				pending.get(message.id)?.(CallToolResultSchema.parse(message.result))
			} else {
				throw new Error("Unknown message")
			}
		} catch {
			socket.close(1008, "Invalid Harmoneasy message")
		}
	})
})

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [...localTools, ...tools] }))
server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) => {
	if (params.name === SESSION) {
		return session()
	}
	const request = params.name === CALL ? params.arguments : params
	const socket = tab
	if (!socket || socket.readyState !== WebSocket.OPEN) {
		return failure("No paired tab. Call harmoneasy_session for a connection link.")
	}
	if (!tools.some((tool) => tool.name === request?.name)) {
		return failure(
			"Tool unavailable. Start Harmoneasy and check harmoneasy_session for available tools."
		)
	}
	const args = request.arguments ?? {}
	if (typeof args !== "object" || Array.isArray(args)) {
		return failure("Tool arguments must be an object.")
	}
	const id = ++nextId
	return new Promise((resolve) => {
		const cancel = () => finish(failure("Tool call cancelled."))
		const timeout = setTimeout(
			() =>
				finish(
					failure(
						"Harmoneasy did not respond within 30 seconds. Check the app before retrying."
					)
				),
			30000
		)
		function finish(response) {
			clearTimeout(timeout)
			signal.removeEventListener(EVENT_ABORT, cancel)
			pending.delete(id)
			resolve(response)
		}
		pending.set(id, finish)
		signal.addEventListener(EVENT_ABORT, cancel, { once: true })
		socket.send(JSON.stringify({ type: "call", id, name: request.name, args }))
	})
})

// The MCP client owns this process. Do not leave a listener when it closes stdin.
server.onclose = () => {
	tab?.terminate()
	sockets.close()
}
process.stdin.once(EVENT_END, () => server.close())
await server.connect(new StdioServerTransport())