// One import gives each device a Home screen and five playable mode screens.
import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { crc32, deflateRawSync } from "node:zlib"
import { build } from "esbuild"
import { Resvg } from "@resvg/resvg-js"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const app = resolve(root, "../../app/harmoneasy")
const io = resolve(root, "../audiobus/io")
const HOTKEY = "com.elgato.streamdeck.system.hotkey"
const ROUTINE = "com.elgato.streamdeck.multiactions.routine"
const ROTATE = "com.elgato.streamdeck.profile.rotate"
export const DECKS = [
	{ id: "regular", model: "20GBA9901", columns: 5, rows: 3 },
	{ id: "xl", model: "20GAT9901", columns: 8, rows: 4 }
]
export const MODES = ["pads", "drums", "chords", "notes", "samples"]
export const SCREENS = ["home", ...MODES]

export async function loadShared() {
	const directory = join(root, "node_modules", ".cache")
	mkdirSync(directory, { recursive: true })
	const entry = join(directory, "entry.ts"),
		outfile = join(directory, "shared.mjs")
	writeFileSync(
		entry,
		["stream-deck-layout", "stream-deck-render", "stream-deck-keys"]
			.map((name) => `export * from ${JSON.stringify(join(io, name).replaceAll("\\", "/"))}`)
			.join("\n")
	)
	await build({
		entryPoints: [entry],
		outfile,
		bundle: true,
		format: "esm",
		platform: "node",
		logLevel: "silent"
	})
	return import(`${pathToFileURL(outfile).href}?${Date.now()}`)
}

/** A stable identifier from a name, so rebuilding a profile does not create a second copy. */
const digest = (name) => createHash("sha1").update(`harmoneasy:${name}`).digest()

export function uuid(name) {
	const hex = digest(name).toString("hex")
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export function pageFolder(id) {
	const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTVW"
	const bits = [...Buffer.from(id.replaceAll("-", ""), "hex")]
		.map((byte) => byte.toString(2).padStart(8, "0"))
		.join("")
		.padEnd(130, "0")
	let name = ""
	for (let index = 0; index < 130; index += 5) {
		name += alphabet[parseInt(bits.slice(index, index + 5), 2)]
	}
	return `${name}Z`
}

export function hotkeyCodes(code) {
	if (/^Digit[0-9]$/.test(code)) {
		const value = 48 + Number(code.slice(5))
		return { native: value, qt: value }
	}
	if (!/^F(1[3-9]|2[0-4])$/.test(code)) {
		throw new Error(`No hidden-key code for ${code}`)
	}
	const number = Number(code.slice(1))
	// https://learn.microsoft.com/en-us/windows/win32/inputdev/virtual-key-codes
	// https://doc.qt.io/qt-6/qt.html
	return { native: 0x6f + number, qt: 0x0100002f + number }
}

export function chordHotkeys({ code, ctrlKey, altKey, shiftKey, metaKey }) {
	const { native, qt } = hotkeyCodes(code)
	const blank = {
		KeyCmd: false,
		KeyCtrl: false,
		KeyModifiers: 0,
		KeyOption: false,
		KeyShift: false,
		NativeCode: 146,
		QTKeyCode: 33554431,
		VKeyCode: -1
	}
	return [
		{
			KeyCmd: metaKey,
			KeyCtrl: ctrlKey,
			KeyModifiers:
				Number(shiftKey) + Number(ctrlKey) * 2 + Number(altKey) * 4 + Number(metaKey) * 8,
			KeyOption: altKey,
			KeyShift: shiftKey,
			NativeCode: native,
			QTKeyCode: qt,
			VKeyCode: native
		},
		blank,
		blank,
		blank
	]
}

/** A minimal, reproducible ZIP archive. */
export function zip(entries) {
	const local = [],
		central = []
	let offset = 0
	for (const { name, data } of entries) {
		const nameBytes = Buffer.from(name),
			packed = deflateRawSync(data),
			checksum = crc32(data) >>> 0,
			header = Buffer.alloc(30)
		header.writeUInt32LE(0x04034b50, 0)
		header.writeUInt16LE(20, 4)
		header.writeUInt16LE(0x0800, 6)
		header.writeUInt16LE(8, 8)
		header.writeUInt16LE(0x21, 12)
		header.writeUInt32LE(checksum, 14)
		header.writeUInt32LE(packed.length, 18)
		header.writeUInt32LE(data.length, 22)
		header.writeUInt16LE(nameBytes.length, 26)
		local.push(header, nameBytes, packed)
		const directory = Buffer.alloc(46)
		directory.writeUInt32LE(0x02014b50, 0)
		directory.writeUInt16LE(20, 4)
		directory.writeUInt16LE(20, 6)
		directory.writeUInt16LE(0x0800, 8)
		directory.writeUInt16LE(8, 10)
		directory.writeUInt16LE(0x21, 14)
		directory.writeUInt32LE(checksum, 16)
		directory.writeUInt32LE(packed.length, 20)
		directory.writeUInt32LE(data.length, 24)
		directory.writeUInt16LE(nameBytes.length, 28)
		directory.writeUInt32LE(offset, 42)
		central.push(directory, nameBytes)
		offset += header.length + nameBytes.length + packed.length
	}
	const size = central.reduce((sum, part) => sum + part.length, 0),
		end = Buffer.alloc(22)
	end.writeUInt32LE(0x06054b50, 0)
	end.writeUInt16LE(entries.length, 8)
	end.writeUInt16LE(entries.length, 10)
	end.writeUInt32LE(size, 12)
	end.writeUInt32LE(offset, 16)
	return Buffer.concat([...local, ...central, end])
}

const font = {
	loadSystemFonts: false,
	fontFiles: ["IBMPlexSansCondensed-Regular.ttf", "IBMPlexSansCondensed-SemiBold.ttf"].map(
		(name) => join(app, "public/fonts", name)
	),
	defaultFontFamily: "IBM Plex Sans Condensed"
}

/** Rasterize the exact on-screen artwork, with repository fonts for stable output. */
export function renderKey(shared, key) {
	return new Resvg(shared.keySvg(key), { font }).render().asPng()
}

/** Build native Multi Actions using the schema in real exported Stream Deck profiles. */
export function profileFiles(shared, deck) {
	const name = `HarmonEasy ${deck.id === "xl" ? "XL" : "Regular"}`
	const profile = uuid(`${name}:profile`).toUpperCase()
	const prefix = `${profile}.sdProfile`
	const pages = SCREENS.map((screen) => uuid(`${name}:${screen}`))
	const files = []
	const action = (id, type, settings, state = {}) => ({
		ActionID: uuid(id),
		Name: type === HOTKEY ? "Hotkey" : type === ROTATE ? "Switch Profile" : "Multi Action",
		UUID: type,
		LinkedTitle: false,
		Settings: settings,
		State: 0,
		States: [state]
	})
	const hotkeyAction = (id, hotkey) =>
		action(id, HOTKEY, { Coalesce: true, Hotkeys: chordHotkeys(hotkey) })
	const navigate = (id, control, screen, state) => {
		const result = action(id, ROUTINE, {}, state)
		result.Actions = [
			{
				Actions: [
					hotkeyAction(`${id}:key`, shared.deckNavigationHotkey(control)),
					action(`${id}:page`, ROTATE, {
						DeviceUUID: "",
						ProfileUUID: profile,
						PageIndex: SCREENS.indexOf(screen) + 1
					})
				].map((step) => ({ ...step, OverrideState: 0 }))
			},
			{ Actions: [] }
		]
		return result
	}
	for (const [index, screen] of SCREENS.entries()) {
		const folder = `${prefix}/Profiles/${pageFolder(pages[index])}`
		const state = {
			mode: screen === "home" ? "pads" : screen,
			root: shared.DECK_DEFAULT_ROOT,
			scale: "major",
			columns: deck.columns,
			rows: deck.rows
		}
		const layout = (screen === "home" ? shared.deckMenuLayout : shared.deckLayout)(state)
		const actions = {}
		for (const key of layout) {
			if (key.kind === "empty") {
				continue
			}
			const id = `${name}:${screen}:${key.column},${key.row}`
			const image = `Images/${pageFolder(uuid(`${id}:image`))}.png`
			files.push({ name: `${folder}/${image}`, data: renderKey(shared, key) })
			const face = { Image: image, ShowTitle: false, Title: shared.keyDescription(key) }
			let result
			if (key.control === "home" || key.control?.startsWith("mode-")) {
				const mode =
					key.control === "home"
						? "home"
						: key.control === "mode-next"
							? MODES[(MODES.indexOf(screen) + 1) % MODES.length]
							: key.control.slice(5)
				result = navigate(id, mode === "home" ? "home" : `mode-${mode}`, mode, face)
			} else if (key.control === "guide") {
				result = action(
					id,
					"com.elgato.streamdeck.system.website",
					{ path: "https://designerzen.github.io/harmoneasy/stream-deck.html" },
					face
				)
			} else if (key.control === "panic") {
				result = {
					...hotkeyAction(id, shared.deckNavigationHotkey("panic")),
					States: [face]
				}
			} else if (key.kind === "play") {
				// Reassert the page's mode before every pad: UI mode changes cannot desync the sound.
				result = action(id, ROUTINE, {}, face)
				result.Actions = [
					{
						Actions: [
							hotkeyAction(
								`${id}:mode`,
								shared.deckNavigationHotkey(`mode-${screen}`)
							),
							hotkeyAction(`${id}:play`, shared.deckPlayHotkey(key))
						].map((step) => ({ ...step, OverrideState: 0 }))
					},
					{ Actions: [] }
				]
			} else {
				result = {
					...hotkeyAction(id, shared.deckHotkey(key.column, key.row)),
					States: [face]
				}
			}
			actions[`${key.column},${key.row}`] = result
		}
		files.push({
			name: `${folder}/manifest.json`,
			data: Buffer.from(
				JSON.stringify({
					Controllers: [{ Type: "Keypad", Actions: actions }],
					Name: screen === "home" ? "Home" : shared.MODE_NAMES[screen],
					Icon: ""
				})
			)
		})
	}
	files.push({
		name: `${prefix}/manifest.json`,
		data: Buffer.from(
			JSON.stringify({
				Device: { Model: deck.model, UUID: "" },
				Name: name,
				Version: "2.0",
				Pages: { Current: pages[0], Default: pages[0], Pages: pages }
			})
		)
	})
	return files
}

export const profilePath = (deck) =>
	join(app, "public/stream-deck", `HarmonEasy-${deck.id}.streamDeckProfile`)

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
	const shared = await loadShared()
	mkdirSync(join(app, "public/stream-deck"), { recursive: true })
	for (const deck of DECKS) {
		writeFileSync(profilePath(deck), zip(profileFiles(shared, deck)))
		console.log(`${deck.id}: Home + ${MODES.length} performance screens`)
	}
}