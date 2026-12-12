import { createHash } from "node:crypto"

/** Extend the existing COI worker: never register a second worker for its scope. */
export function playerOfflinePlugin() {
	return {
		name: "player-offline",
		apply: "build",
		generateBundle: {
			order: "post",
			handler(_options, bundle) {
				const worker = bundle["coi-serviceworker.js"]
				if (!worker || worker.type !== "asset")
					{throw new Error("Offline player needs the existing COI worker")}
				const source = String(worker.source)
				if (!source.includes("coepCredentialless") || !source.includes("wam-archives/"))
					{throw new Error(
						"COI worker changed: review offline integration before building"
					)}
				const shell = new Set(["index.html", "site.webmanifest"])
				const visit = (name) => {
					if (shell.has(name)) {return}
					shell.add(name)
					const chunk = bundle[name]
					if (chunk?.type === "chunk") {
						chunk.imports.forEach(visit)
						for (const css of chunk.viteMetadata?.importedCss ?? []) {shell.add(css)}
					}
				}
				for (const chunk of Object.values(bundle)) {
					if (chunk.type === "chunk" && chunk.isEntry && chunk.name === "main")
						{visit(chunk.fileName)}
				}
				const files = [...shell]
				const version = createHash("sha256")
					.update(
						files
							.map((file) =>
								String(bundle[file]?.source ?? bundle[file]?.code ?? file)
							)
							.join("\n")
					)
					.digest("hex")
					.slice(0, 12)
				worker.source =
					`(${installOffline.toString()})(${JSON.stringify(files)}, ${JSON.stringify(version)});\n` +
					source +
					`\n;(${registerOffline.toString()})(typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : '');\n`
			}
		}
	}
}

function installOffline(files, version) {
	if (typeof window !== "undefined") {return}
	const SHELL_PREFIX = "harmoneasy-shell-"
	const cacheName = SHELL_PREFIX + version
	const MAX_RUNTIME_ENTRIES = 150
	const NETWORK_TIMEOUT_MS = 4000
	const scope = self.registration.scope
	const shellUrl = new URL("index.html", scope).href
	const shellUrls = new Set(files.map((file) => new URL(file, scope).href))
	const isolated = (response) => {
		// Opaque and redirect responses cannot be rebuilt; the COI worker passes them through too.
		if (response.status === 0 || response.type === "opaqueredirect") {return response}
		const headers = new Headers(response.headers)
		headers.set("Cross-Origin-Opener-Policy", "same-origin")
		headers.set(
			"Cross-Origin-Embedder-Policy",
			coepCredentialless ? "credentialless" : "require-corp"
		)
		if (!coepCredentialless) {headers.set("Cross-Origin-Resource-Policy", "cross-origin")}
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers
		})
	}
	// Hashed build assets never change, so they are served from the cache first.
	const immutable = (relative) =>
		/^assets\/.+-[A-Za-z0-9_-]{8}\.(?:js|css|woff2?|ttf)$/.test(relative)
	const storableNavigation = (relative) =>
		relative === "" || relative === "index.html" || /^(?:presets|hardware)\//.test(relative)
	const storableFile = (relative) =>
		shellUrls.has(scope + relative) ||
		immutable(relative) ||
		/^(?:presets|hardware)\/.+\/preset\.json$/.test(relative)
	const store = async (cache, key, response) => {
		// Re-insert non-shell entries so recently used ones are trimmed last.
		if (!shellUrls.has(key)) {await cache.delete(key, { ignoreVary: true }).catch(() => {})}
		await cache.put(key, response).catch(() => {})
		const runtime = (await cache.keys()).filter((entry) => !shellUrls.has(entry.url))
		for (const entry of runtime.slice(0, Math.max(0, runtime.length - MAX_RUNTIME_ENTRIES)))
			{await cache.delete(entry).catch(() => {})}
	}
	self.addEventListener("install", (event) => {
		// A missing file must never fail the install: it would also break cross-origin isolation.
		event.waitUntil(
			caches
				.open(cacheName)
				.then((cache) =>
					Promise.allSettled(files.map((file) => cache.add(new URL(file, scope).href)))
				)
				.catch(() => {})
		)
	})
	self.addEventListener("activate", (event) => {
		// Tabs opened before this update may still need the previous shell, so keep one version.
		event.waitUntil(
			caches
				.keys()
				.then((keys) => {
					const shells = keys.filter((key) => key.startsWith(SHELL_PREFIX))
					const keep = new Set([cacheName, shells[shells.indexOf(cacheName) - 1]])
					return Promise.all(
						shells.filter((key) => !keep.has(key)).map((key) => caches.delete(key))
					)
				})
				.catch(() => {})
		)
	})
	self.addEventListener("fetch", (event) => {
		const request = event.request
		const url = new URL(request.url)
		if (request.method !== "GET" || !url.href.startsWith(scope)) {return}
		// Key by path so query-string variants of the same page share one entry.
		const key = url.origin + url.pathname
		const relative = key.slice(scope.length)
		if (relative.startsWith("wam-archives/") || relative.startsWith("coi-serviceworker.js"))
			{return}
		if (request.cache === "only-if-cached" && request.mode !== "same-origin") {return}
		const navigation = request.mode === "navigate"
		const known = navigation
			? !/\.[a-z0-9]+$/i.test(relative) || /(?:^|\/)index\.html$/.test(relative)
			: storableFile(relative)
		if (!known) {return}
		const storable = navigation ? storableNavigation(relative) : true
		// The downstream COI listener must not call respondWith a second time.
		event.stopImmediatePropagation()
		event.respondWith(
			(async () => {
				const cache = await caches.open(cacheName)
				const saved =
					(await cache.match(key, { ignoreVary: true }).catch(() => undefined)) ??
					(await caches.match(key, { ignoreVary: true }).catch(() => undefined))
				if (saved && !navigation && immutable(relative)) {return isolated(saved)}
				const network = fetch(request).then(async (response) => {
					if (storable && response.status === 200 && response.type === "basic")
						{await store(cache, key, response.clone())}
					return response
				})
				// Let a late response still reach the cache after the timeout answered.
				event.waitUntil?.(network.catch(() => {}))
				try {
					const response = saved
						? ((await Promise.race([
								network,
								new Promise((resolve) =>
									setTimeout(() => resolve(undefined), NETWORK_TIMEOUT_MS)
								)
							])) ?? saved)
						: await network
					return isolated(response)
				} catch {
					const fallback = saved ?? (navigation ? await cache.match(shellUrl) : undefined)
					return fallback
						? isolated(fallback)
						: new Response("Offline: open this resource once while connected.", {
								status: 503
							})
				}
			})()
		)
	})
}

/** The COI script owns registration; this only adds offline caching where it would also register. */
function registerOffline(src) {
	if (typeof window === "undefined" || !window.isSecureContext || !navigator.serviceWorker) {return}
	const coi = window.coi ?? {}
	if (coi.shouldDeregister?.() || coi.shouldRegister?.() === false) {return}
	// Hosts that already send COOP/COEP need no worker, unless one already controls this page.
	if (window.crossOriginIsolated === true && !navigator.serviceWorker.controller) {return}
	navigator.serviceWorker.register(src).catch(console.warn)
}