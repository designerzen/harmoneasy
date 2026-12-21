import { readFile } from "node:fs/promises"
import { dirname, resolve, relative } from "node:path"
import { createServer } from "vite"
import { packageDocumentationAssets } from "./package-docs.js"
import { siteRootUrl } from "./social-meta.js"

const repository = resolve(import.meta.dirname, "../../..")
const audioBus = "packages/audiobus/"
const escape = (value) =>
	String(value).replace(
		/[&<>"']/g,
		(char) =>
			({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				'"': "&quot;",
				"'": "&#39;"
			})[char]
	)
const json = (value) => JSON.stringify(value, null, 2)

function loaderSource(loader, directory) {
	const module = loader
		?.toString()
		.match(/(?:import|__vite_ssr_dynamic_import__)\(["']([^"']+)["']/)?.[1]
	if (!module) {
		return undefined
	}
	if (!module.startsWith("/@fs/")) {
		return resolve(directory, module)
	}
	// Vite writes "/@fs" + absolute path: "/@fs/home/..." on POSIX, "/@fs/C:/..." on Windows.
	const path = module.slice(4)
	return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path
}

function skipStringOrComment(text, index) {
	const char = text[index]
	const next = text[index + 1]
	if (char === "/" && next === "/") {
		const end = text.indexOf("\n", index + 2)
		return end === -1 ? text.length : end + 1
	}
	if (char === "/" && next === "*") {
		const end = text.indexOf("*/", index + 2)
		return end === -1 ? text.length : end + 2
	}
	if (char === '"' || char === "'" || char === "`") {
		let i = index + 1
		while (i < text.length) {
			if (text[i] === "\\") {
				i += 2
				continue
			}
			if (text[i] === char) {
				return i + 1
			}
			i++
		}
		return text.length
	}
	return index
}

function readBalanced(text, start, open = "{", close = "}") {
	let depth = 0
	let i = start
	while (i < text.length) {
		const skipped = skipStringOrComment(text, i)
		if (skipped !== i) {
			i = skipped
			continue
		}
		if (text[i] === open) {
			depth++
		} else if (text[i] === close) {
			depth--
			if (depth === 0) {
				return i + 1
			}
		}
		i++
	}
	return text.length
}

function readStatementEnd(text, start) {
	let brace = 0
	let paren = 0
	let bracket = 0
	let i = start
	while (i < text.length) {
		const skipped = skipStringOrComment(text, i)
		if (skipped !== i) {
			i = skipped
			continue
		}
		const char = text[i]
		if (char === "{") {
			brace++
		} else if (char === "}") {
			brace--
		} else if (char === "(") {
			paren++
		} else if (char === ")") {
			paren--
		} else if (char === "[") {
			bracket++
		} else if (char === "]") {
			bracket--
		} else if (brace === 0 && paren === 0 && bracket === 0) {
			if (char === ";") {
				return i + 1
			}
			if (char === "\n") {
				const rest = text.slice(i + 1).trimStart()
				if (rest && !/^[|&?:.]/.test(rest) && !/^(?:extends|implements)\b/.test(rest)) {
					return i
				}
			}
		}
		i++
	}
	return text.length
}

function configurationContract(text) {
	const declarations = []
	const iface = /\b(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)[^{]*\{/g
	for (const match of text.matchAll(iface)) {
		if (!/config|options|settings/i.test(match[1])) {
			continue
		}
		const braceStart = match.index + match[0].length - 1
		const end = readBalanced(text, braceStart)
		declarations.push(text.slice(match.index, end).trim())
	}
	const typeAlias = /\b(?:export\s+)?type\s+([A-Za-z_$][\w$]*)(?:<[^>]*>)?\s*=/g
	for (const match of text.matchAll(typeAlias)) {
		if (!/config|options|settings/i.test(match[1])) {
			continue
		}
		const end = readStatementEnd(text, match.index + match[0].length)
		declarations.push(text.slice(match.index, end).trim())
	}
	const variable = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)(?:\s*:\s*[^=]+)?\s*=\s*\{/g
	for (const match of text.matchAll(variable)) {
		if (!/default|options|config/i.test(match[1])) {
			continue
		}
		const braceStart = match.index + match[0].length - 1
		const end = readBalanced(text, braceStart)
		const nameStart = match.index + match[0].indexOf(match[1])
		declarations.push(text.slice(nameStart, end).trim())
	}
	return declarations
}

/** Resolve switch-based factories without creating inputs, audio engines or requesting permissions. */
async function factorySources(file, constants) {
	const path = resolve(repository, file)
	const text = await readFile(path, "utf8")
	const imports = new Map()
	for (const match of text.matchAll(
		/\bimport\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']/g
	)) {
		const specifier = match[2]
		for (const item of match[1].split(",")) {
			const cleaned = item.trim().replace(/^type\s+/, "")
			if (!cleaned) {
				continue
			}
			const alias = cleaned
				.split(/\s+as\s+/)
				.at(-1)
				?.trim()
			if (alias) {
				imports.set(alias, specifier)
			}
		}
	}
	const result = new Map()
	for (const switchMatch of text.matchAll(/\bswitch\s*\([^)]*\)\s*\{/g)) {
		const blockStart = switchMatch.index + switchMatch[0].length - 1
		const blockEnd = readBalanced(text, blockStart)
		const body = text.slice(blockStart + 1, blockEnd - 1)
		const clauses = [...body.matchAll(/\bcase\s+([^:]+):/g)]
		let pending = []
		for (let i = 0; i < clauses.length; i++) {
			const clause = clauses[i]
			const key = clause[1].trim().split(".").at(-1)
			pending.push(constants[key])
			const sliceStart = clause.index + clause[0].length
			const sliceEnd = clauses[i + 1]?.index ?? body.length
			const segment = body.slice(sliceStart, sliceEnd)
			let module
			const dynamicImport = segment.match(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/)
			if (dynamicImport) {
				module = dynamicImport[1]
			}
			const constructed = segment.match(/\bnew\s+([A-Za-z_$][\w$]*)\s*\(/)
			if (constructed) {
				module = imports.get(constructed[1]) ?? module
			}
			if (module) {
				for (const id of pending.filter(Boolean)) {
					result.set(id, resolve(dirname(path), module))
				}
				pending = []
			}
		}
	}
	return result
}

export async function agentDocumentationAssets(base = "/") {
	const relativeBase = base === "./" || base === ""
	if (relativeBase) {
		base = "/"
	}
	// Use Vite's TS/module resolution in a headless loader, independent of the app's build.
	const loader = await createServer({
		root: resolve(repository, "app/harmoneasy"),
		configFile: false,
		appType: "custom",
		server: { middlewareMode: true, watch: null },
		optimizeDeps: { noDiscovery: true, include: [] },
		plugins: [
			{
				name: "agent-docs-commonjs-midi",
				transform(code, id) {
					if (id.endsWith("/midi-song.ts")) {
						return code.replace(
							'import { Midi } from "@tonejs/midi"',
							'import midiPackage from "@tonejs/midi"; const { Midi } = midiPackage'
						)
					}
				}
			}
		]
	})
	const load = (file) => loader.ssrLoadModule(resolve(repository, file).replaceAll("\\", "/"))
	try {
		const profiles = await load(audioBus + "hardware/midi-devices/device-profiles.ts")
		const profileSchema = await load(
			audioBus + "hardware/midi-devices/device-profile-schema.ts"
		)
		const profileIndex = JSON.parse(
			await readFile(resolve(repository, "packages/midi-devices/devices/index.json"), "utf8")
		)
		for (const entry of profileIndex) {
			const file = `packages/midi-devices/devices/${entry.path}/${entry.id}.json`
			profiles.MIDI_DEVICE_PROFILES[entry.id] = profileSchema.parseMidiDeviceProfile(
				entry.id,
				JSON.parse(await readFile(resolve(repository, file), "utf8")),
				(asset) => `${base}midi-devices/${entry.path}/${asset}`
			)
		}
		// Import registries after populating profiles, then apply the app's engine registrations.
		const host = await load("app/harmoneasy/source/audiobus-host.ts")
		host.configureAudiobus()
		const inputs = await load(audioBus + "io/input-definitions.ts")
		const outputs = await load(audioBus + "io/output-definitions.ts")
		const transformers = await load(audioBus + "io/transformer-definitions.ts")
		const factory = await load(audioBus + "io/transformer-factory.ts")
		const inputFactory = await load(audioBus + "io/input-factory.ts")
		const outputFactory = await load(audioBus + "io/output-factory.ts")
		const inputTypes = await load(audioBus + "io/inputs/input-types.ts")
		const outputTypes = await load(audioBus + "io/outputs/output-types.ts")
		const effects = await load(audioBus + "effects/effect-registry.ts")
		const instruments = await load(audioBus + "instruments/instrument-types.ts")
		const guidance = await load("app/harmoneasy/source/components/graph/device-card.ts")
		const uiInputs = await load(audioBus + "ui/input-components.ts")
		const aiInputs = await load(audioBus + "io/inputs/ai-model-catalogue.ts")
		const requirements = await load(audioBus + "io/device-requirements.ts")
		const sourceMaps = {
			input: await factorySources(audioBus + "io/input-factory.ts", inputTypes),
			output: await factorySources(audioBus + "io/output-factory.ts", outputTypes),
			transformer: await factorySources(
				audioBus + "io/transformer-factory.ts",
				factory.TRANSFORMER_TYPE
			)
		}
		const assets = new Map()
		const entries = []
		const sourceUrl = async (path) => {
			if (!/\.(ts|json)$/.test(path)) {
				path += ".ts"
			}
			const name = `docs/ai/source/${relative(repository, path).replaceAll("\\", "/")}.txt`
			if (!assets.has(name)) {
				assets.set(name, await readFile(path, "utf8"))
			}
			return base + name
		}
		const add = async (kind, definition, extra = {}) => {
			const { id, name, description, category, subtype } = definition
			const factories =
				kind === "input" ? inputFactory.INPUT_FACTORIES : outputFactory.OUTPUT_FACTORIES
			const provider = factories.find((item) => item.id === id)
			const guide = (kind === "input" ? guidance.INPUT_GUIDANCE : guidance.OUTPUT_GUIDANCE)[
				id
			]
			let path = sourceMaps[kind]?.get(id)
			if (kind === "transformer" && !path) {
				const legacy = { identity: "identity", Swinger: "swinger", "kill-old": "kill-old" }[
					id
				]
				if (legacy) {
					path = resolve(
						repository,
						audioBus + `io/transformers/transformer-${legacy}.ts`
					)
				}
			}
			if (kind === "input" && aiInputs.AI_MODELS[id]) {
				path = resolve(repository, audioBus + "io/inputs/input-ai-music.ts")
			}
			if (kind === "input" && uiInputs.UI_INPUT_COMPONENTS[id]) {
				path = resolve(repository, audioBus + "io/inputs/input-web-component.ts")
			}
			if (kind === "input" && profiles.MIDI_DEVICE_PROFILES[id]) {
				path = resolve(repository, audioBus + "io/inputs/input-profiled-midi-device.ts")
			}
			if (kind === "output" && id.startsWith("wam2:")) {
				path = resolve(repository, audioBus + "io/outputs/output-wam2.ts")
			}
			if (kind === "output" && id.startsWith("webclap:")) {
				path = resolve(repository, audioBus + "instruments/clap/clap-instrument.ts")
			}
			if (kind === "output" && ["pink-trombone", "voice-workshop", "chimera"].includes(id)) {
				path = resolve(repository, `packages/audiobus-output-${id}/output-${id}.ts`)
			}
			if (kind === "output" && id === "aquarium") {
				path = resolve(
					repository,
					"packages/audiobus-output-aquarium/src/output-aquarium.ts"
				)
			}
			if (kind === "effect" || (kind === "output" && definition.subtype === "effect")) {
				path = resolve(
					repository,
					audioBus + `effects/effect-${extra.effectId ?? id.replace(/^effect:/, "")}.ts`
				)
			}
			if (kind === "instrument") {
				path = loaderSource(
					definition.loader,
					resolve(repository, audioBus + "instruments")
				)
				if (!path && id === "opendaw-vaporisateur") {
					path = resolve(
						repository,
						"packages/audiobus-output-opendaw-vaporisateur/opendaw-vaporisateur.ts"
					)
				}
				if (!path) {
					throw new Error(`Missing instrument documentation source: ${id}`)
				}
			}
			path ??= resolve(repository, audioBus + `io/${kind}-definitions.ts`)
			const source = await sourceUrl(path)
			const text = assets.get(source.slice(base.length))
			const relatedSources = {}
			for (const match of text.matchAll(
				/\bimport\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g
			)) {
				const module = match[1]
				if (
					!module.startsWith(".") ||
					!/config|setting|preset|abstract|base|controls|options/i.test(module)
				) {
					continue
				}
				relatedSources[module] = await sourceUrl(resolve(dirname(path), module))
			}
			if (kind === "input" && uiInputs.UI_INPUT_COMPONENTS[id]) {
				const widget = loaderSource(
					uiInputs.UI_INPUT_COMPONENTS[id].load,
					resolve(repository, audioBus + "ui")
				)
				if (widget) {
					relatedSources.widget = await sourceUrl(widget)
				}
			}
			const optionKeys = [
				...new Set(
					[...text.matchAll(/\b(?:options|config)\??\.([A-Za-z][\w]*)/g)].map(
						(match) => match[1]
					)
				)
			].sort()
			const entry = {
				kind,
				id,
				name,
				description,
				category,
				subtype,
				factory: kind === "effect" ? "output" : kind,
				registered:
					kind === "transformer"
						? factory.TRANSFORMERS.includes(id)
						: kind === "instrument" || kind === "effect" || Boolean(provider),
				requires: provider?.requires ?? definition.requires ?? [],
				guidance: guide,
				optionKeys,
				configurationSource: source,
				configurationDeclarations: configurationContract(text, path),
				relatedSources,
				requiresExternalData: definition.requiresExternalData,
				url: `${base}docs/ai/#${kind}-${encodeURIComponent(id)}`,
				reference: `${base}docs/ai/components/${kind}/${encodeURIComponent(id).replaceAll("%", "~")}.json`,
				...extra
			}
			if (kind === "instrument" && id === "faust") {
				entry.implementationNotes =
					"Prototype: the adapter fetches module bytes but does not execute the loaded WASM; its voice uses a placeholder sine/envelope and parameter writes are stubs. See the package FAUST guide."
			}
			if (kind === "transformer" && id === "TimingHumaniser") {
				entry.implementationNotes =
					"The current source changes command.number by config.distance; it has no timing-jitter controls. Do not infer implemented timing humanisation from the display name."
			}
			if (profiles.MIDI_DEVICE_PROFILES[id] && kind === "input") {
				const profile = profileIndex.find((item) => item.id === id)
				entry.profile = await sourceUrl(
					resolve(repository, `packages/midi-devices/devices/${profile.path}/${id}.json`)
				)
			}
			entries.push(entry)
		}
		for (const definition of Object.values(inputs.INPUT_DEFINITIONS)) {
			await add("input", definition)
		}
		for (const definition of Object.values(outputs.OUTPUT_DEFINITIONS)) {
			const effect = effects.EFFECT_REGISTRY.find(
				(item) => outputTypes.effectOutputId(item.id) === definition.id
			)
			await add(
				"output",
				definition,
				effect
					? { effectId: effect.id, parameters: effect.parameters, mix: effect.mix }
					: {}
			)
		}
		for (const definition of instruments.INSTRUMENTS.values()) {
			await add("instrument", definition, { defaultOptions: definition.defaultOptions })
		}
		for (const definition of Object.values(transformers.TRANSFORMER_DEFINITIONS)) {
			let extra = {}
			if (factory.TRANSFORMERS.includes(definition.id)) {
				const instance = factory.tranformerFactory(definition.id, {
					midiControlId: "agent-docs"
				})
				try {
					const {
						midiControlId: _midiControlId,
						available: _available,
						...defaults
					} = JSON.parse(instance.exportConfig())
					extra = { defaults, controls: instance.fields }
				} finally {
					instance.destroy()
				}
			}
			await add("transformer", definition, extra)
		}
		for (const effect of effects.EFFECT_REGISTRY) {
			const { create: _create, ...definition } = effect
			await add("effect", definition, {
				outputId: outputTypes.effectOutputId(effect.id),
				parameters: effect.parameters,
				mix: effect.mix
			})
		}
		const packageDocs = await packageDocumentationAssets(repository, base)
		for (const [name, content] of packageDocs.assets) {
			assets.set(name, content)
		}
		for (const entry of entries) {
			const owner = packageDocs.packages.find((pkg) =>
				entry.configurationSource.startsWith(`${base}docs/ai/source/${pkg.folder}/`)
			)
			if (owner) {
				entry.package = owner.name
				entry.packageDocumentation = owner.readme
				entry.packageRepository = owner.repository
			}
		}
		const catalog = {
			version: 1,
			packageDirectory: `${base}docs/ai/packages/index.json`,
			requirements: Object.fromEntries(
				Object.entries(requirements.DEVICE_REQUIREMENTS).map(([id, requirement]) => [
					id,
					requirement.label
				])
			),
			entries
		}
		assets.set("docs/ai/catalog.json", json(catalog))
		assets.set(
			"docs/ai/index.json",
			json(
				entries.map(({ kind, id, name, description, reference }) => ({
					kind,
					id,
					name,
					description,
					reference
				}))
			)
		)
		for (const entry of entries) {
			assets.set(entry.reference.slice(base.length), json(entry))
		}
		let api = await readFile(resolve(repository, "docs/preset-url-api.md"), "utf8")
		for (const match of [...api.matchAll(/\]\(\.\.\/([^)#]+)(?:#[^)]*)?\)/g)]) {
			const assetName = `docs/ai/source/${match[1]}.txt`
			if (!assets.has(assetName)) {
				assets.set(assetName, await readFile(resolve(repository, match[1]), "utf8"))
			}
			api = api.replace(match[0], `](${base}${assetName})`)
		}
		assets.set("docs/ai/preset-url-api.txt", api)
		const guide = await readFile(resolve(repository, "docs/ai-agents.html"), "utf8")
		const reference = entries
			.map(
				(entry) =>
					`<article id="${escape(`${entry.kind}-${encodeURIComponent(entry.id)}`)}"><h3>${escape(entry.name)} <code>${escape(entry.id)}</code></h3><p>${escape(entry.description)}</p><pre>${escape(json(entry))}</pre><p><a href="${escape(entry.configurationSource)}">Configuration implementation (plain text)</a></p></article>`
			)
			.join("\n")
		const siteUrl = siteRootUrl()
		assets.set(
			"docs/ai/index.html",
			guide
				.replaceAll("{{BASE}}", base)
				.replaceAll("{{SITE_URL}}", siteUrl)
				.replace("{{CATALOG}}", reference)
		)
		const llms = `# Harmoneasy AI agent documentation\n\nCreate a custom music preset from an intention. All URLs below are relative to this deployment root.\n\n- [Start here](${base}docs/ai/): workflow, routing, shared-room MIDI ensemble recipe and complete component reference.\n- [Component catalog](${base}docs/ai/catalog.json): every input, output, instrument, effect and transformer; exact IDs, requirements, controls, defaults and configuration sources.\n- [Preset URL API](${base}docs/ai/preset-url-api.txt): URL parameters, full setup schema and validation.\n- [Published presets](${base}presets/index.json): routes; fetch a route's preset.json for reusable workspace data.\n- [Full plain-text reference](${base}llms-full.txt).\n\nRead configurationSource for component-specific options. Runtime resources are supplied by the app. The user must start audio and grant permissions. A room name alone does not establish a connection.\n`
		const discovery = `${llms}\n- [Compact component lookup](${base}docs/ai/index.json): find an ID, then fetch its individual reference.\n- [All package documentation](${base}docs/ai/packages/): workspace packages and Git submodules, with READMEs and source links.\n- [Package catalog JSON](${base}docs/ai/packages/index.json): installed versions, commit provenance, exports, scripts and every package document.\n`
		assets.set("llms.txt", discovery)
		const plainGuide = guide
			.replace(/<style>[\s\S]*?<\/style>/, "")
			.replace("{{CATALOG}}", "")
			.replaceAll("{{BASE}}", base)
			.replaceAll("{{SITE_URL}}", siteUrl)
			.replace(/<[^>]+>/g, "")
			.replaceAll("&gt;", ">")
			.replaceAll("&lt;", "<")
			.replaceAll("&amp;", "&")
		const packageText = packageDocs.packages
			.map(
				(pkg) => `\n\n# Package: ${pkg.name}\n${assets.get(pkg.readme.slice(base.length))}`
			)
			.join("")
		const full = `${discovery}\n${plainGuide}\n\n${api}\n\n# Complete component catalog\n${json(catalog)}\n\n# Package catalog\n${json(packageDocs.packages)}${packageText}`
		assets.set("llms-full.txt", full)
		if (relativeBase) {
			for (const [name, content] of assets) {
				// Each static document resolves links from its own directory, including file:// builds.
				if (name.startsWith("docs/ai/source/") && !name.endsWith(".md.txt")) {
					continue
				}
				const prefix = "../".repeat(name.split("/").length - 1) || "./"
				assets.set(
					name,
					content
						.replace(
							/(["'(])\/(?=(?:docs\/ai|llms(?:-full)?\.txt|presets\/|midi-devices\/))/g,
							`$1${prefix}`
						)
						.replaceAll('href="/"', `href="${prefix}"`)
				)
			}
		}
		return assets
	} finally {
		await loader.close()
	}
}

/** Publish the same crawlable docs in development and static builds, including subpath hosts. */
export function agentDocsPlugin() {
	let base
	let pending
	const assets = () =>
		(pending ??= agentDocumentationAssets(base).catch((error) => {
			pending = undefined
			throw error
		}))
	return {
		name: "harmoneasy-agent-docs",
		configResolved(config) {
			base = config.base
		},
		configureServer(server) {
			server.watcher.add(
				["packages", "docs", "readme.md", ".gitmodules"].map((path) =>
					resolve(repository, path)
				)
			)
			for (const event of ["add", "change", "unlink", "addDir", "unlinkDir"]) {
				server.watcher.on(event, () => {
					pending = undefined
				})
			}
			server.middlewares.use(async (request, response, next) => {
				const pathname = new URL(request.url, "http://localhost").pathname
				if (!pathname.startsWith(base)) {
					return next()
				}
				let name = pathname.slice(base.length)
				if (
					!["llms.txt", "llms-full.txt", "docs/ai"].includes(name) &&
					!name.startsWith("docs/ai/")
				) {
					return next()
				}
				if (["docs/ai", "docs/ai/"].includes(name)) {
					name = "docs/ai/index.html"
				}
				if (["docs/ai/packages", "docs/ai/packages/"].includes(name)) {
					name = "docs/ai/packages/index.html"
				}
				try {
					const content = (await assets()).get(name)
					if (content === undefined) {
						response.statusCode = 404
						return response.end("Documentation not found")
					}
					response.setHeader(
						"Content-Type",
						name.endsWith(".html")
							? "text/html; charset=utf-8"
							: name.endsWith(".json")
								? "application/json; charset=utf-8"
								: "text/plain; charset=utf-8"
					)
					response.end(content)
				} catch (error) {
					next(error)
				}
			})
		},
		async generateBundle() {
			for (const [fileName, source] of await assets()) {
				this.emitFile({ type: "asset", fileName, source })
			}
		}
	}
}