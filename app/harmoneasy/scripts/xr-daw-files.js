import { cp, readFile } from "node:fs/promises"
import { spawn } from "node:child_process"
import { resolve, sep, extname } from "node:path"
import { fileURLToPath } from "node:url"

const web = fileURLToPath(new URL("../../../packages/xr-daw/apps/web/", import.meta.url))
const distribution = resolve(web, "dist")

// Keep the upstream distribution intact: its workers, UI and asset-base module
// resolve relative to xr-daw.js, including beneath a deployed application base.
export function xrDawFilesPlugin() {
	let config
	let building
	const build = () =>
		(building ??= new Promise((resolveBuild, reject) => {
			const child = spawn("pnpm --filter @xr-daw/web run build", {
				cwd: web,
				shell: true,
				stdio: "inherit",
				windowsHide: true
			})
			child.on("error", reject)
			child.on("exit", (code) =>
				code === 0 ? resolveBuild() : reject(new Error(`XR DAW build failed (${code})`))
			)
		}))
	return {
		name: "xr-daw-files",
		configResolved(value) {
			config = value
		},
		async buildStart() {
			if (config.mode !== "test") {
				await build()
			}
		},
		async configureServer(server) {
			if (config.mode === "test") {
				return
			}
			await build()
			const prefix = `${config.base === "./" ? "/" : config.base}xr-daw/`
			server.middlewares.use(async (request, response, next) => {
				let pathname
				try {
					pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname)
				} catch {
					return next()
				}
				if (!pathname.startsWith(prefix)) {
					return next()
				}
				const file = resolve(distribution, pathname.slice(prefix.length))
				if (!file.startsWith(distribution + sep)) {
					response.statusCode = 403
					response.end()
					return
				}
				try {
					const bytes = await readFile(file)
					const mime = {
						".js": "text/javascript",
						".css": "text/css",
						".json": "application/json",
						".wasm": "application/wasm",
						".svg": "image/svg+xml",
						".uikitml": "text/plain"
					}
					response.setHeader(
						"Content-Type",
						mime[extname(file)] ?? "application/octet-stream"
					)
					response.end(bytes)
				} catch (error) {
					if (error.code !== "ENOENT" && error.code !== "EISDIR") {
						return next(error)
					}
					response.statusCode = 404
					response.end("XR DAW asset not found")
				}
			})
		},
		async writeBundle() {
			await cp(distribution, resolve(config.root, config.build.outDir, "xr-daw"), {
				recursive: true
			})
		}
	}
}