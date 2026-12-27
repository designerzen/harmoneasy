// Run after rebuilding the sibling Faust checkout. Ship standard assets only,
// even if the developer has compiled additional local instruments.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { join } from "node:path"

const source = fileURLToPath(new URL("../../../../audiobus-output-faust/", import.meta.url))
const target = fileURLToPath(new URL("../public/faust/", import.meta.url))
const libs = fileURLToPath(new URL("../source/libs/", import.meta.url))
const dist = join(source, "dist")
const catalog = readFileSync(join(dist, "catalog.js"), "utf8")
const entries = JSON.parse(catalog.replace(/^export const instruments = /, "")).filter(
	(item) => !item.optional
)
const files = ["index.js", "engine.js", "voice.js", "dsp.js", "worklet.js", "wavetables.f32"]
for (const id of [...entries.map((item) => item.id), "amplifier", "cabinet", "wurli-amp"]) {
	files.push(id + ".json", id + ".wasm")
}
mkdirSync(target, { recursive: true })
for (const file of files) {
	copyFileSync(join(dist, file), join(target, file))
}
const data = JSON.stringify(entries, null, 2)
writeFileSync(join(target, "catalog.js"), "export const instruments = " + data + "\n")
writeFileSync(join(libs, "faust-catalog.json"), data)
copyFileSync(join(source, "index.d.ts"), join(libs, "faust-runtime.d.ts"))
execFileSync("tar", [
	"-czf",
	join(target, "source.tar.gz"),
	"-C",
	source,
	"vendor",
	"src",
	"scripts",
	"LICENSE",
	"THIRD_PARTY_NOTICES.md",
	"sources.json",
	"package.json",
	"pnpm-lock.yaml",
	"index.d.ts"
])