import path from "node:path"
import { pathToFileURL } from "node:url"

export const APP_URL = "https://harmoneasy.invalid/"

// Give packaged pages a stable, secure origin for fetch, workers and audio engines.
export function createAppProtocolHandler(directory, net) {
	const root = path.resolve(directory)
	return async (request) => {
		const url = new URL(request.url)
		// HTTPS is required by Cache API (custom schemes are rejected by cache.put).
		// Forward other hosts without re-entering this protocol handler.
		if (url.origin !== new URL(APP_URL).origin) {
			return net.fetch(request, { bypassCustomProtocolHandlers: true })
		}
		if (!["GET", "HEAD"].includes(request.method)) {
			return new Response(null, { status: 404 })
		}
		try {
			const pathname = decodeURIComponent(url.pathname)
			if (pathname.includes("\0") || pathname.includes("\\")) {
				return new Response(null, { status: 404 })
			}
			const file = path.resolve(
				root,
				`.${pathname}${pathname.endsWith("/") ? "index.html" : ""}`
			)
			const relative = path.relative(root, file)
			if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
				return new Response(null, { status: 404 })
			}
			const response = await net.fetch(pathToFileURL(file).href, { method: request.method })
			const headers = new Headers(response.headers)
			headers.set("Cross-Origin-Opener-Policy", "same-origin")
			headers.set("Cross-Origin-Embedder-Policy", "require-corp")
			return new Response(response.body, {
				status: response.status,
				statusText: response.statusText,
				headers
			})
		} catch {
			return new Response(null, { status: 404 })
		}
	}
}