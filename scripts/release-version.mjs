// Number a CI release: package.json supplies major.minor, the workflow run supplies the patch.
// The files are changed in the runner's checkout only; nothing is committed.
import { readFileSync, writeFileSync } from "node:fs"

const run = process.env.GITHUB_RUN_NUMBER
if (!/^\d+$/.test(run ?? "")) {
	throw new Error("GITHUB_RUN_NUMBER is required to number a release")
}
const root = new URL("../", import.meta.url)
// The app's version names the installers; the root version is the one shown inside the app.
const files = ["app/harmoneasy/package.json", "package.json"].map((path) => new URL(path, root))
const [major, minor] = JSON.parse(readFileSync(files[0], "utf8")).version.split(".")
const version = `${major}.${minor}.${run}`
for (const file of files) {
	const source = readFileSync(file, "utf8")
	writeFileSync(file, source.replace(/("version":\s*)"[^"]*"/, `$1"${version}"`))
}
console.log(`Release version ${version}`)