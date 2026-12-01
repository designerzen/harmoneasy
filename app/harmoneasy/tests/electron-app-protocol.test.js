import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it, vi } from "vitest"
import { createAppProtocolHandler } from "../electron/app-protocol.js"
import electronConfig from "../package.json"

describe("packaged application", () => {
	it("keeps renderer files outside the excluded installer output directory", () => {
		expect(electronConfig.build.files).toContain("dist-renderer/**/*")
		expect(electronConfig.build.directories.output).not.toBe("dist-renderer")
	})
	it("serves bundled assets with isolation headers and preserves their MIME types", async () => {
		const root = path.resolve("bundle", "dist-renderer")
		const net = {
			fetch: vi.fn(
				async () =>
					new Response("wasm", {
						headers: { "Content-Type": "application/wasm" }
					})
			)
		}
		const handle = createAppProtocolHandler(root, net)
		const response = await handle(
			new Request("https://harmoneasy.invalid/assets/engine.wasm?v=1")
		)
		expect(net.fetch).toHaveBeenCalledWith(
			pathToFileURL(path.join(root, "assets/engine.wasm")).href,
			{ method: "GET" }
		)
		expect(await response.text()).toBe("wasm")
		expect(response.headers.get("Content-Type")).toBe("application/wasm")
		expect(response.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin")
		expect(response.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp")
	})
	it.each([
		"https://harmoneasy.invalid/%2e%2e%2fpackage.json",
		"https://harmoneasy.invalid/%2e%2e%5cpackage.json",
		"https://harmoneasy.invalid/%00",
		"https://harmoneasy.invalid/%xx"
	])("rejects invalid paths: %s", async (url) => {
		const net = {
			fetch: vi.fn(async () => {
				throw new Error("Invalid file")
			})
		}
		const response = await createAppProtocolHandler(
			"bundle/dist-renderer",
			net
		)(new Request(url))
		expect(response.status).toBe(404)
		expect(net.fetch).not.toHaveBeenCalled()
	})
	it("forwards external HTTPS requests without recursively intercepting them", async () => {
		const net = { fetch: vi.fn(async () => new Response("external")) }
		const request = new Request("https://example.com/plugin.js")
		const response = await createAppProtocolHandler("bundle/dist-renderer", net)(request)
		expect(net.fetch).toHaveBeenCalledWith(request, { bypassCustomProtocolHandlers: true })
		expect(await response.text()).toBe("external")
	})
	it("returns 404 for absent assets", async () => {
		const net = {
			fetch: vi.fn(async () => {
				throw new Error("File not found")
			})
		}
		expect(
			(
				await createAppProtocolHandler(
					"bundle/dist-renderer",
					net
				)(new Request("https://harmoneasy.invalid/missing.js"))
			).status
		).toBe(404)
	})
})