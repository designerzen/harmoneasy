import {
	EVENT_CLICK,
	EVENT_CLOSE,
	EVENT_MESSAGE,
	EVENT_OPEN,
	EVENT_PAGE_HIDE
} from "audiobus/events/event-constants"
import { createActionButton } from "audiobus/io/action-button"
import { getProtocolRegistry } from "audiobus/io/protocol-registry"
import { registerWebMcpBridge, type WebMcpToolDefinition } from "./webmcp-bridge"
import { playerMode } from "./player-mode"

/** Use the same tool definitions and validation even in browsers without native WebMCP. */
function mirrorMcpTools(socket: WebSocket) {
	let live = new Map<string, WebMcpToolDefinition>()
	let previous = ""
	let scheduled = false
	const bridge = registerWebMcpBridge(getProtocolRegistry(), {
		provideContext({ tools }) {
			live = new Map(tools.map((tool) => [tool.name, tool]))
			if (scheduled) {
				return
			}
			scheduled = true
			queueMicrotask(() => {
				scheduled = false
				// JSON serialization omits the execute callbacks, which stay in the tab.
				const message = JSON.stringify({ type: "tools", tools: [...live.values()] })
				if (socket.readyState === WebSocket.OPEN && message !== previous) {
					socket.send(message)
					previous = message
				}
			})
		}
	})
	const onMessage = async (event: MessageEvent) => {
		let request
		try {
			request = JSON.parse(event.data)
		} catch {
			socket.close(4000, "Expected a JSON tool call")
			return
		}
		if (request?.type !== "call" || !Number.isSafeInteger(request.id)) {
			socket.close(4000, "Expected a tool call")
			return
		}
		const tool = live.get(request.name)
		let result
		try {
			result = await tool?.execute(request.args)
		} catch (error) {
			console.error("Harmoneasy MCP tool failed", error)
		}
		result ??= {
			isError: true,
			content: [
				{
					type: "text",
					text: tool ? "Tool execution failed." : "Tool no longer available."
				}
			]
		}
		if (socket.readyState === WebSocket.OPEN) {
			socket.send(JSON.stringify({ type: "result", id: request.id, result }))
		}
	}
	socket.addEventListener(EVENT_MESSAGE, onMessage)
	socket.addEventListener(
		EVENT_CLOSE,
		() => {
			socket.removeEventListener(EVENT_MESSAGE, onMessage)
			bridge.destroy()
		},
		{ once: true }
	)
}

/** A private pairing link is consumed once and never becomes part of a workspace bookmark. */
export function connectStandaloneMcp() {
	const url = new URL(window.location.href)
	const fragment = new URLSearchParams(url.hash.slice(1))
	const link = fragment.get("mcp")
	if (link === null) {
		return
	}
	fragment.delete("mcp")
	url.hash = fragment.toString()
	window.history.replaceState(window.history.state, "", url)
	const match = /^([1-9]\d{0,4})\.([a-f0-9]{64})$/.exec(link)
	if (!match || Number(match[1]) > 65535 || window.top !== window || playerMode().player) {
		return
	}
	if (
		!window.confirm(
			"Allow a local MCP client to read and change this workspace, operate controls and replace presets? Approve only if you requested this connection. Disconnect from the toolbar or close this tab to stop."
		)
	) {
		return
	}
	let socket: WebSocket
	try {
		socket = new WebSocket(`ws://127.0.0.1:${match[1]}/`, `harmoneasy.${match[2]}`)
	} catch {
		console.warn("The browser blocked the local Harmoneasy MCP connection.")
		return
	}
	const disconnect = () => socket.close()
	window.addEventListener(EVENT_PAGE_HIDE, disconnect)
	socket.addEventListener(
		EVENT_OPEN,
		() => {
			const { host, button } = createActionButton("Disconnect MCP")
			host.className = "mcp-disconnect"
			button.addEventListener(EVENT_CLICK, disconnect)
			document.getElementById("action-bar")?.prepend(host)
			socket.addEventListener(EVENT_CLOSE, () => host.remove(), { once: true })
			mirrorMcpTools(socket)
		},
		{ once: true }
	)
	socket.addEventListener(
		EVENT_CLOSE,
		() => {
			window.removeEventListener(EVENT_PAGE_HIDE, disconnect)
		},
		{ once: true }
	)
}