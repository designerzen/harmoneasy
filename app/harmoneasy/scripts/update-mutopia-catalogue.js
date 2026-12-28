import { writeFile } from "node:fs/promises"

const CACHE_URL = "https://www.mutopiaproject.org/datafiles/musiccache.dat"
const destination = new URL("../public/midi/mutopia-catalogue.json", import.meta.url)

const slugify = (value) =>
	value
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")

const cleanComposer = (raw) => raw.replace(/\s*\([^)]*\)\s*$/, "").trim() || raw.trim()

const response = await fetch(CACHE_URL)
if (!response.ok) {
	throw new Error(`Mutopia catalogue fetch failed: ${response.status}`)
}
const text = await response.text()
const offset = Number.parseInt(text.slice(0, 12), 10)
if (!Number.isFinite(offset) || offset <= 0) {
	throw new Error("Unexpected Mutopia musiccache.dat header")
}

const rawRecords = text
	.slice(offset)
	.split(/\r?\n\*{10}\r?\n/)
	.filter(Boolean)

const seenIds = new Set()
const usedSlugs = new Set()
const pieces = []

for (const raw of rawRecords) {
	const lines = raw.replace(/^\*{10}\r?\n/, "").split(/\r?\n/)
	const id = Number.parseInt(lines[0] ?? "", 10)
	if (!Number.isFinite(id) || id <= 0 || seenIds.has(id)) {
		continue
	}
	const dir = (lines[1] ?? "").replace(/^\/+|\/+$/g, "")
	const pieceDir = (lines[2] ?? "").replace(/^\/+|\/+$/g, "")
	const lyFile = (lines[3] ?? "").trim()
	const midFile = (lines[4] ?? "").trim()
	const title = (lines[12] ?? "").trim()
	const composer = cleanComposer(lines[13] ?? "")
	const opus = (lines[14] ?? "").trim()
	const instrument = (lines[16] ?? "").trim()
	const style = (lines[18] ?? "").trim()
	const license = (lines[22] ?? "").trim() || "Public Domain"

	if (!title || !dir || !pieceDir || (!lyFile && !midFile)) {
		continue
	}

	const path = `${dir}/${pieceDir}`
	let slug = slugify(`${pieceDir}-${id}`)
	if (usedSlugs.has(slug)) {
		slug = `mutopia-${id}`
	}
	seenIds.add(id)
	usedSlugs.add(slug)

	pieces.push({
		id,
		slug,
		title,
		composer: composer || "Anonymous",
		path,
		lyFile,
		midFile,
		style: style || "Classical",
		instrument,
		...(opus ? { opus } : {}),
		license
	})
}

pieces.sort((a, b) => a.title.localeCompare(b.title) || a.id - b.id)

await writeFile(
	destination,
	JSON.stringify({
		source: "https://www.mutopiaproject.org",
		repository: "https://github.com/MutopiaProject/MutopiaProject",
		updatedAt: new Date().toISOString(),
		pieces
	}) + "\n"
)

console.log(
	JSON.stringify({
		pieces: pieces.length,
		singleLy: pieces.filter((p) => /\.i?ly$/i.test(p.lyFile)).length,
		singleMid: pieces.filter((p) => /\.midi?$/i.test(p.midFile)).length
	})
)