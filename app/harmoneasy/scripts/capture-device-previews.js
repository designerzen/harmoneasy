import { createServer } from "vite"
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

// Run with pnpm run previews:capture. Optional arguments filter by kind and id.
const root = fileURLToPath(new URL("../", import.meta.url))
const server = await createServer({
	root,
	configFile: fileURLToPath(new URL("../vite.config.web.js", import.meta.url)),
	server: { port: 2001, strictPort: true, open: false },
	plugins: [
		{
			name: "device-preview-page",
			configureServer(server) {
				server.middlewares.use("/__device-previews", (_request, response) => {
					response.setHeader("Content-Type", "text/html")
					response.end(
						'<html><body><main id="capture"></main><script type="module" src="/scripts/device-preview-page.ts"></script></body></html>'
					)
				})
			}
		}
	]
})
await server.listen()
const require = createRequire(import.meta.url)
const environment = { ...process.env }
delete environment.ELECTRON_RUN_AS_NODE
try {
	const child = spawn(
		require("electron"),
		[
			fileURLToPath(new URL("./device-preview-electron.cjs", import.meta.url)),
			...process.argv.slice(2)
		],
		{ cwd: root, env: environment, stdio: "inherit", windowsHide: true }
	)
	process.exitCode = await new Promise((resolve, reject) => {
		child.on("error", reject)
		child.on("exit", (code) => resolve(code ?? 1))
	})
} finally {
	await server.close()
}