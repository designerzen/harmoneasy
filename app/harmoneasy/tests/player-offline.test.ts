import { afterEach, expect, it, vi } from "vitest"
import { runInNewContext } from "node:vm"
import { playerOfflinePlugin } from "../scripts/player-offline.js"

const SCOPE = "https://example.test/app/"

function worker() {
	const bundle: Record<string, any> = {
		"coi-serviceworker.js": {
			type: "asset",
			source: "let coepCredentialless = false; /* wam-archives/ */"
		},
		"assets/main.js": {
			type: "chunk",
			isEntry: true,
			name: "main",
			fileName: "assets/main.js",
			imports: ["assets/dependency.js"],
			code: "main",
			viteMetadata: { importedCss: new Set(["assets/main.css"]) }
		},
		"assets/dependency.js": { type: "chunk", imports: [], code: "dependency" }
	}
	playerOfflinePlugin().generateBundle.handler({}, bundle)
	return bundle["coi-serviceworker.js"].source as string
}

/** Enough of the Cache API for the worker: keys keep insertion order. */
function createCaches(initial: Record<string, string[]> = {}) {
	const stores = new Map<string, Map<string, Response>>(
		Object.entries(initial).map(([name, urls]) => [
			name,
			new Map(urls.map((url) => [url, new Response(url)]))
		])
	)
	const open = async (name: string) => {
		if (!stores.has(name)) {stores.set(name, new Map())}
		const store = stores.get(name)!
		return {
			add: async (url: string) => void store.set(url, new Response(`cached ${url}`)),
			put: async (url: string, response: Response) => void store.set(url, response),
			delete: async (key: string | { url: string }) =>
				store.delete(typeof key === "string" ? key : key.url),
			match: async (url: string) => store.get(url)?.clone(),
			keys: async () => [...store.keys()].map((url) => ({ url }))
		}
	}
	return {
		stores,
		open,
		keys: async () => [...stores.keys()],
		delete: async (name: string) => stores.delete(name),
		match: async (url: string) => {
			for (const store of stores.values()) {if (store.has(url)) {return store.get(url)!.clone()}}
		}
	}
}

const basic = (body: string) =>
	Object.defineProperty(new Response(body), "type", { value: "basic" })
function run(
	overrides: Record<string, unknown> = {},
	source = worker(),
	globals: Record<string, unknown> = {}
) {
	const listeners = new Map<string, Function>()
	const caches = createCaches()
	runInNewContext(source, {
		self: {
			registration: { scope: SCOPE },
			addEventListener: (name: string, callback: Function) => listeners.set(name, callback)
		},
		caches,
		URL,
		Headers,
		Response,
		setTimeout,
		...overrides,
		...globals
	})
	return { listeners, caches }
}
async function install(listeners: Map<string, Function>) {
	let pending: Promise<unknown> = Promise.resolve()
	listeners.get("install")!({ waitUntil: (promise: Promise<unknown>) => (pending = promise) })
	await pending
}
async function fetchEvent(
	listeners: Map<string, Function>,
	url: string,
	extra: Record<string, unknown> = {}
) {
	const respondWith = vi.fn(),
		stopImmediatePropagation = vi.fn()
	listeners.get("fetch")!({
		request: { method: "GET", url, ...extra },
		respondWith,
		stopImmediatePropagation,
		waitUntil: vi.fn()
	})
	return {
		respondWith,
		stopImmediatePropagation,
		response: respondWith.mock.calls[0]
			? ((await respondWith.mock.calls[0][0]) as Response)
			: undefined
	}
}
afterEach(() => vi.useRealTimers())

it("precaches the entry shell and dependencies in the existing worker", async () => {
	const { listeners, caches } = run()
	await install(listeners)
	const [cache] = [...caches.stores.values()]
	expect([...cache.keys()]).toEqual(
		expect.arrayContaining([
			`${SCOPE}index.html`,
			`${SCOPE}assets/main.js`,
			`${SCOPE}assets/dependency.js`,
			`${SCOPE}assets/main.css`
		])
	)
})
it("never rejects the install when a file is missing or the cache cannot open", async () => {
	const partial = run({
		caches: {
			open: async () => ({
				add: async (url: string) => {
					if (url.endsWith("dependency.js")) {throw new TypeError("404")}
				}
			})
		}
	})
	await expect(install(partial.listeners)).resolves.toBeUndefined()
	const failing = run({
		caches: {
			open: async () => {
				throw new Error("quota")
			}
		}
	})
	await expect(install(failing.listeners)).resolves.toBeUndefined()
})
it("leaves WAM archives to their handler and adds COI headers to offline navigation", async () => {
	const { listeners } = run({
		fetch: async () => {
			throw new Error("offline")
		}
	})
	await install(listeners)
	const wam = await fetchEvent(listeners, `${SCOPE}wam-archives/test.js`)
	expect(wam.respondWith).not.toHaveBeenCalled()
	// Any preset navigation falls back to the precached shell.
	const shell = await fetchEvent(listeners, `${SCOPE}presets/activities/first-notes/?player=1`, {
		mode: "navigate"
	})
	expect(await shell.response!.text()).toBe(`cached ${SCOPE}index.html`)
	expect(shell.response!.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin")
	expect(shell.response!.headers.get("Cross-Origin-Embedder-Policy")).toBe("require-corp")
	expect(shell.stopImmediatePropagation).toHaveBeenCalledOnce()
})
it("keys navigations by path and stores only shell and preset pages", async () => {
	const { listeners, caches } = run({ fetch: async () => basic("page") })
	for (const query of ["?player=1", "?player=1&lock=1", "?utm_source=a"])
		{await fetchEvent(listeners, `${SCOPE}presets/activities/first-notes/${query}`, {
			mode: "navigate"
		})}
	await fetchEvent(listeners, `${SCOPE}rooms/secret/?room=1`, { mode: "navigate" })
	const [cache] = [...caches.stores.values()]
	expect([...cache.keys()]).toEqual([`${SCOPE}presets/activities/first-notes/`])
})
it("does not cache arbitrary images or wasm, but keeps hashed assets and preset JSON", async () => {
	const { listeners, caches } = run({ fetch: async () => basic("data") })
	for (const path of [
		"images/photo.webp",
		"assets/engine-AbCdEf12.wasm",
		"assets/main-AbCdEf12.js",
		"presets/activities/first-notes/preset.json"
	])
		{await fetchEvent(listeners, `${SCOPE}${path}`, { destination: "script" })}
	const [cache] = [...caches.stores.values()]
	expect([...cache.keys()].sort()).toEqual([
		`${SCOPE}assets/main-AbCdEf12.js`,
		`${SCOPE}presets/activities/first-notes/preset.json`
	])
})
it("trims the runtime cache to its cap without evicting the shell", async () => {
	const { listeners, caches } = run({ fetch: async () => basic("p") })
	await install(listeners)
	for (let index = 0; index < 160; index++)
		{await fetchEvent(listeners, `${SCOPE}presets/set/song-${index}/preset.json`)}
	const keys = [...[...caches.stores.values()][0].keys()]
	expect(keys).toContain(`${SCOPE}index.html`)
	expect(keys.filter((key) => key.includes("/presets/")).length).toBe(150)
	expect(keys).not.toContain(`${SCOPE}presets/set/song-0/preset.json`)
	expect(keys).toContain(`${SCOPE}presets/set/song-159/preset.json`)
})
it("answers from the cache after the network timeout", async () => {
	vi.useFakeTimers()
	const { listeners, caches } = run({ fetch: () => new Promise<Response>(() => {}) })
	// A cache from another version still serves, so older tabs keep working.
	await (
		await caches.open("harmoneasy-shell-other")
	).put(`${SCOPE}presets/a/`, new Response("saved page"))
	let settled = false
	const pending = fetchEvent(listeners, `${SCOPE}presets/a/?x=1`, { mode: "navigate" }).then(
		(result) => ((settled = true), result)
	)
	await vi.advanceTimersByTimeAsync(3900)
	expect(settled).toBe(false)
	await vi.advanceTimersByTimeAsync(200)
	expect(await (await pending).response!.text()).toBe("saved page")
})
it("keeps the previous shell cache for older tabs and deletes the rest", async () => {
	const source = worker()
	const version = /"([0-9a-f]{12})"\)/.exec(source)![1]
	const caches = createCaches({
		"harmoneasy-shell-oldest": [],
		"harmoneasy-shell-previous": [],
		[`harmoneasy-shell-${version}`]: [],
		"harmoneasy-wam-archives-v1": []
	})
	const { listeners } = run({ caches }, source)
	let pending: Promise<unknown> = Promise.resolve()
	listeners.get("activate")!({ waitUntil: (promise: Promise<unknown>) => (pending = promise) })
	await pending
	expect([...caches.stores.keys()].sort()).toEqual(
		[
			`harmoneasy-shell-${version}`,
			"harmoneasy-shell-previous",
			"harmoneasy-wam-archives-v1"
		].sort()
	)
})
it("registers only where the COI script would, and honours its opt-outs", () => {
	const register = vi.fn(() => Promise.resolve())
	const load = (window: Record<string, unknown>, controller?: unknown) =>
		runInNewContext(worker(), {
			window: { isSecureContext: true, ...window },
			navigator: { serviceWorker: { register, controller } },
			document: { currentScript: { src: "https://example.test/coi-serviceworker.js" } },
			console
		})
	load({ crossOriginIsolated: false })
	expect(register).toHaveBeenCalledTimes(1)
	load({ crossOriginIsolated: true })
	expect(register).toHaveBeenCalledTimes(1)
	load({ crossOriginIsolated: true }, {})
	expect(register).toHaveBeenCalledTimes(2)
	load({ crossOriginIsolated: false, coi: { shouldDeregister: () => true } })
	load({ crossOriginIsolated: false, coi: { shouldRegister: () => false } })
	expect(register).toHaveBeenCalledTimes(2)
})
it("fails the build if the COI worker contract changes", () => {
	expect(() => playerOfflinePlugin().generateBundle.handler({}, {})).toThrow(
		"existing COI worker"
	)
})
it("installs the PWA into the editor, not the locked player", async () => {
	const { readFile } = await import("node:fs/promises")
	const manifest = JSON.parse(
		await readFile(new URL("../public/site.webmanifest", import.meta.url), "utf8")
	)
	expect(manifest.start_url).toBe("./")
})