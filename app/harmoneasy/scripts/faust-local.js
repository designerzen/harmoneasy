import { existsSync, readFileSync, createReadStream } from "node:fs"
import { fileURLToPath } from "node:url"
import { join } from "node:path"

// A neighbouring build:all checkout supplies additional personal-use instruments.
// Never emit these assets or their registrations into web or Electron distributions.
export function faustLocalPlugin() {
	const folder = fileURLToPath(
		new URL("../../../../audiobus-output-faust/dist/", import.meta.url)
	)
	const catalog = join(folder, "catalog.js")
	const files = new Set()
	return {
		name: "faust-local-instruments",
		apply: "serve",
		config() {
			if (!existsSync(catalog)) {
				return
			}
			const source = readFileSync(catalog, "utf8")
			const entries = JSON.parse(source.replace(/^export const instruments = /, ""))
			const local = entries.filter((entry) => entry.optional)
			if (!local.length) {
				return
			}
			for (const entry of local) {
				files.add(entry.id + ".json")
				files.add(entry.id + ".wasm")
			}
			files.add("catalog.js")
			return { define: { __FAUST_LOCAL__: JSON.stringify(local) } }
		},
		configureServer(server) {
			server.middlewares.use((request, response, next) => {
				const path = new URL(request.url, "http://localhost").pathname
				const file = path.slice("/faust/".length)
				if (!path.startsWith("/faust/") || !files.has(file)) {
					return next()
				}
				const mime = file.endsWith(".wasm")
					? "application/wasm"
					: file.endsWith(".js")
						? "text/javascript"
						: "application/json"
				response.setHeader("Content-Type", mime)
				response.setHeader("Cache-Control", "no-store")
				createReadStream(join(folder, file)).on("error", next).pipe(response)
			})
		}
	}
}