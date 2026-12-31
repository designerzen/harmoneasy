import { faustLocalPlugin } from "./scripts/faust-local.js"
import { defineConfig } from "vite"
import { xrDawFilesPlugin } from "./scripts/xr-daw-files.js"
import { crossOriginIsolationPlugin } from "audiobus/io/cross-origin-files.js"
import { opendawFilesPlugin } from "audiobus-output-opendaw-vaporisateur/vite"
import { createReadStream } from "node:fs"
import { resolve, sep } from "node:path"
import { midiDeviceFilesPlugin } from "audiobus/hardware/midi-devices/device-files.js"
import { supersonicFilesPlugin } from "audiobus/io/outputs/supersonic-files.js"
import { roomPagesPlugin } from "./scripts/room-pages.js"
import { presetPagesPlugin } from "./scripts/preset-pages.js"
import { cloudflareAssetsPlugin } from "./scripts/cloudflare-assets.js"
import { agentDocsPlugin } from "./scripts/agent-docs.js"
import { buildVersionPlugin } from "./scripts/build-version.js"
import { playerOfflinePlugin } from "./scripts/player-offline.js"

// Vite's static middleware emits an empty MIME type for .tar.gz bundles.
// Serve WCLAP archives explicitly so browser fetch does not treat them as downloads.
const webclapBundlesPlugin = {
	name: "webclap-bundles",
	configureServer(server) {
		server.middlewares.use((request, response, next) => {
			const pathname = new URL(request.url, "http://localhost").pathname
			if (!pathname.startsWith("/webclap/plugins/") || !pathname.endsWith(".tar.gz")) {
				return next()
			}
			const root = resolve(server.config.publicDir)
			const path = resolve(root, "." + decodeURIComponent(pathname))
			if (!path.startsWith(root + sep)) {
				return next()
			}
			response.setHeader("Content-Type", "application/gzip")
			const stream = createReadStream(path)
			stream.on("error", () => {
				response.statusCode = 404
				response.end("WebCLAP bundle not found")
			})
			stream.pipe(response)
		})
	}
}

const unavailableNativeAddon = "\0web-native-addon-unavailable"

// Native adapters are optional and already catch failed addon imports. Resolve
// them to a rejecting JS module in the browser, including during dev analysis.
const webNativeAddonPlugin = {
	name: "web-native-addon",
	enforce: "pre",
	resolveId(id) {
		if (/\.node(?:\?|$)/.test(id)) {
			return unavailableNativeAddon
		}
	},
	load(id) {
		if (id === unavailableNativeAddon) {
			return 'throw new Error("Native Node.js addons are unavailable in the web app"); export default null;'
		}
	}
}

/**
 * Vite config for web-only builds
 * Used by: npm run build (GitHub Actions)
 */

export default defineConfig({
	plugins: [
		faustLocalPlugin(),
		xrDawFilesPlugin(),
		buildVersionPlugin(),
		webNativeAddonPlugin,
		webclapBundlesPlugin,
		midiDeviceFilesPlugin(),
		supersonicFilesPlugin(),
		crossOriginIsolationPlugin(),
		playerOfflinePlugin(),
		opendawFilesPlugin(),
		roomPagesPlugin(),
		presetPagesPlugin(),
		agentDocsPlugin(),
		cloudflareAssetsPlugin()
	],
	worker: { format: "es" },
	// Resolve through the workspace package and bundle Nexus's CommonJS dependencies
	// (including toposort); serving the SDK unbundled breaks browser imports.
	optimizeDeps: {
		// Pre-bundling would lose the wasm file that sits beside the choir's source.
		exclude: ["choir"],
		include: ["audiotool > @audiotool/nexus", "audiotool > @audiotool/nexus/utils"]
	},
	base:
		process.env.NODE_ENV === "production" && process.env.CF_PAGES !== "1"
			? "/harmoneasy/"
			: "/",
	server: {
		port: 1999
	},
	build: {
		outDir: "dist",
		emptyOutDir: true,
		rollupOptions: {
			external: ["url", "path"],
			input: {
				main: resolve(import.meta.dirname, "index.html"),
				"stream-deck": resolve(import.meta.dirname, "stream-deck.html"),
				hardware: resolve(import.meta.dirname, "hardware.html"),
				"chain-window": resolve(import.meta.dirname, "chain-window.html"),
				"protocol-remote": resolve(import.meta.dirname, "protocol-remote.html")
			}
		}
	},
	test: {
		setupFiles: [
			"./tests/midi-profile-runtime-setup.ts",
			"./tests/audiobus-host-setup.ts",
			"./tests/dialog-gadget-setup.ts"
		],
		globals: true,
		environment: "node",
		// Audio-rendering and dev-server tests time out when every core runs a worker.
		maxWorkers: 6
	},
	resolve: {
		conditions: ["browser", "import"]
	}
})