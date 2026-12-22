// Run after packaging: node tests/electron-packaged-smoke.js dist-electron/win-unpacked/Harmoneasy.exe
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import os from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import {
	EVENT_CONTROLLER_CHANGE,
	EVENT_ERROR,
	EVENT_MESSAGE,
	EVENT_OPEN
} from "audiobus/events/event-constants.ts"
import { APP_URL } from "../electron/app-protocol.js"

export const EVENT_DATA = "data"
export const EVENT_EXIT = "exit"
const executable = process.argv[2]
assert.ok(executable, "Pass the packaged executable, rather than testing the source tree")
const builderRequire = createRequire(createRequire(import.meta.url).resolve("electron-builder"))
const libraryRequire = createRequire(builderRequire.resolve("app-builder-lib"))
const asar = libraryRequire("@electron/asar")
const archive = path.join(path.dirname(path.resolve(executable)), "resources", "app.asar")
for (const file of [
	"package.json",
	"electron/electron-main.js",
	"electron/app-protocol.js",
	"dist-renderer/index.html",
	"dist-renderer/supersonic/wasm/clockwork-scsynth.wasm",
	"dist-renderer/supersonic/workers/clockwork_audio_worklet.js"
]) {
	// ASAR 3.x traverses directories using the host platform's path separator.
	const archivePath = path.normalize(file)
	const data = asar.extractFile(archive, archivePath)
	const info = asar.statFile(archive, archivePath)
	assert.equal(
		createHash("sha256").update(data).digest("hex"),
		info.integrity.hash,
		`Corrupt archive entry: ${file}`
	)
}
JSON.parse(asar.extractFile(archive, "package.json").toString())
const directory = await mkdtemp(path.join(os.tmpdir(), "harmoneasy-package-smoke-"))
const portServer = createServer()
await new Promise((resolve) => portServer.listen(0, "127.0.0.1", resolve))
const port = portServer.address().port
await new Promise((resolve) => portServer.close(resolve))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
env.PORTABLE_EXECUTABLE_FILE = path.resolve(executable)
const child = spawn(
	path.resolve(executable),
	[
		`--remote-debugging-port=${port}`,
		`--user-data-dir=${directory}`,
		"--autoplay-policy=no-user-gesture-required"
	],
	{ env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }
)
let output = ""
let exited = false
child.stdout.on(EVENT_DATA, (data) => {
	output += data
})
child.stderr.on(EVENT_DATA, (data) => {
	output += data
})
const exit = new Promise((resolve) => {
	child.once(EVENT_EXIT, (code, signal) => {
		output += `\nPackaged process exited: code=${code}, signal=${signal}\n`
		exited = true
		resolve()
	})
	child.once(EVENT_ERROR, (error) => {
		output += error
		exited = true
		resolve()
	})
})
let socket
const errors = []
const pending = new Map()
let nextId = 0
const timeout = setTimeout(() => {
	console.error("Packaged startup timed out", output, errors)
	child.kill()
	process.exit(1)
}, 90000)

try {
	let target
	const deadline = Date.now() + 45000
	while (!target && Date.now() < deadline && !exited) {
		try {
			const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
			target = targets.find((entry) => entry.type === "page" && entry.url === APP_URL)
		} catch {
			// Wait for the packaged main process to start its debugging endpoint.
		}
		if (!target) {
			await delay(100)
		}
	}
	assert.ok(target, `Packaged app did not load ${APP_URL}\n${output}`)
	socket = new WebSocket(target.webSocketDebuggerUrl)
	socket.addEventListener(EVENT_MESSAGE, (event) => {
		const message = JSON.parse(event.data)
		if (message.method === "Runtime.exceptionThrown") {
			errors.push(message.params.exceptionDetails)
		}
		if (message.id) {
			const request = pending.get(message.id)
			pending.delete(message.id)
			if (message.error) {
				request.reject(new Error(JSON.stringify(message.error)))
			} else {
				request.resolve(message.result)
			}
		}
	})
	await new Promise((resolve, reject) => {
		socket.addEventListener(EVENT_OPEN, resolve, { once: true })
		socket.addEventListener(EVENT_ERROR, reject, { once: true })
	})
	const send = (method, params = {}) =>
		new Promise((resolve, reject) => {
			const id = ++nextId
			pending.set(id, { resolve, reject })
			socket.send(JSON.stringify({ id, method, params }))
		})
	await send("Runtime.enable")
	const evaluation = await send("Runtime.evaluate", {
		awaitPromise: true,
		returnByValue: true,
		userGesture: true,
		expression: `(async () => {
			const deadline = Date.now() + 30000;
			while (!document.querySelector('#start-dialog ui-dialog-content[data-open]')) {
				if (Date.now() > deadline) throw new Error('Application entry module did not initialise');
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			if (!window.electronAPI) throw new Error('Packaged preload did not initialise');
			const version = await fetch('./version.json').then(r => r.json());
			const wasm = await fetch('./supersonic/wasm/clockwork-scsynth.wasm');
			if (!wasm.ok) throw new Error('SuperSonic WASM fetch failed: ' + wasm.status + ' ' + wasm.url);
			await WebAssembly.compileStreaming(wasm);
			const missing = await fetch('./does-not-exist.js');
			await navigator.serviceWorker.register('./coi-serviceworker.js');
			await navigator.serviceWorker.ready;
			if (!navigator.serviceWorker.controller) {
				await new Promise(resolve => navigator.serviceWorker.addEventListener('${EVENT_CONTROLLER_CHANGE}', resolve, { once: true }));
			}
			const cache = await caches.open('harmoneasy-wam-archives-v1');
			await cache.put(new URL('./wam-archives/smoke/plugin.js', location.href).href,
				new Response('export const smoke = 42', { headers: { 'Content-Type': 'text/javascript' } }));
			const plugin = await import('./wam-archives/smoke/plugin.js');
			const context = new AudioContext();
			const worklet = URL.createObjectURL(new Blob([
				'class Smoke extends AudioWorkletProcessor { process() { return true } }; registerProcessor("smoke", Smoke);'
			], { type: 'text/javascript' }));
			await context.audioWorklet.addModule(worklet);
			URL.revokeObjectURL(worklet);
			await context.close();
			document.querySelector('button[value="empty"]').click();
			const startupDeadline = Date.now() + 30000;
			while (document.querySelector('#start-dialog ui-dialog-content[data-open]')) {
				const error = document.querySelector('#start-error');
				if (!error.hidden) throw new Error(error.textContent);
				if (Date.now() > startupDeadline) throw new Error('Empty workspace did not start');
				await new Promise(resolve => setTimeout(resolve, 100));
			}
			return { isolated: crossOriginIsolated, secure: isSecureContext,
				sharedMemory: typeof SharedArrayBuffer, version, missing: missing.status, plugin: plugin.smoke };
		})()`
	})
	assert.equal(
		evaluation.exceptionDetails,
		undefined,
		JSON.stringify(evaluation.exceptionDetails)
	)
	const result = evaluation.result.value
	assert.equal(result.isolated, true)
	assert.equal(result.secure, true)
	assert.equal(result.sharedMemory, "function")
	assert.equal(result.missing, 404)
	assert.equal(result.plugin, 42)
	assert.ok(result.version)
	assert.deepEqual(errors, [])
	console.log(
		"Packaged executable startup, preload, asset fetch, isolation, WAM cache and AudioWorklet passed"
	)
} catch (error) {
	console.error(error, output, errors)
	process.exitCode = 1
} finally {
	clearTimeout(timeout)
	socket?.close()
	child.kill()
	await exit
	assert.equal(path.dirname(directory), path.resolve(os.tmpdir()))
	assert.ok(path.basename(directory).startsWith("harmoneasy-package-smoke-"))
	await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}