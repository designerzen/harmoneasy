import { afterEach, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { packageDocumentationAssets } from "./package-docs.js"

const temporary = []
afterEach(async () => {
	await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "harmoneasy-package-docs-"))
	temporary.push(root)
	const write = async (path, text) => {
		await mkdir(dirname(join(root, path)), { recursive: true })
		await writeFile(join(root, path), text)
	}
	const git = (directory, ...args) =>
		execFileSync("git", ["-C", join(root, directory), ...args], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"]
		}).trim()
	const commit = (directory) => {
		git(directory, "init", "-q")
		git(directory, "add", ".")
		git(
			directory,
			"-c",
			"user.name=Fixture",
			"-c",
			"user.email=fixture@example.test",
			"commit",
			"-qm",
			"Fixture"
		)
		return git(directory, "rev-parse", "HEAD")
	}
	await write(
		".gitmodules",
		'[submodule "outer"]\npath = packages/outer\nurl = https://example.test/outer.git\n'
	)
	await write("packages/outer/package.json", '{"name":"outer","version":"1.0.0"}')
	await write("packages/outer/README.md", "# Outer\n")
	await write(
		"packages/outer/.gitmodules",
		'[submodule "inner"]\npath = packages/inner\nurl = https://example.test/inner.git\n'
	)
	await write(
		"packages/outer/packages/inner/README.md",
		"# Inner\n[Host](../../readme.md)\n[Source](source.ts)\n[Image](image.png)\n[Directory](examples)\n"
	)
	await write("packages/outer/packages/inner/source.ts", "export const example = true\n")
	await write("packages/outer/packages/inner/image.png", "fixture")
	await write("packages/outer/packages/inner/examples/example.ts", "export {}\n")
	const innerCommit = commit("packages/outer/packages/inner")
	commit("packages/outer")
	commit(".")
	return { root, write, innerCommit }
}

test("nested submodule links use the nearest repository boundary and commit", async () => {
	const { root, innerCommit } = await fixture()
	const { assets } = await packageDocumentationAssets(root, "/nested/")
	const readme = assets.get("docs/ai/source/packages/outer/packages/inner/README.md.txt")
	assert.ok(readme.includes("[Host](../../readme.md)"))
	assert.ok(
		readme.includes(
			"[Source](/nested/docs/ai/source/packages/outer/packages/inner/source.ts.txt)"
		)
	)
	assert.ok(readme.includes(`[Image](https://example.test/inner/blob/${innerCommit}/image.png)`))
	assert.ok(
		readme.includes(`[Directory](https://example.test/inner/tree/${innerCommit}/examples)`)
	)
	assert.equal(
		assets.get("docs/ai/source/packages/outer/packages/inner/source.ts.txt"),
		"export const example = true\n"
	)
})

test("broken links inside a nested submodule still fail validation", async () => {
	const { root, write } = await fixture()
	await write("packages/outer/packages/inner/README.md", "[Missing](missing.md)\n")
	await assert.rejects(
		packageDocumentationAssets(root, "/"),
		/Broken documentation link.*missing.md/
	)
})

test("broken links inside a top-level package still fail validation", async () => {
	const { root, write } = await fixture()
	await write("packages/outer/README.md", "[Missing](missing.md)\n")
	await assert.rejects(
		packageDocumentationAssets(root, "/"),
		/Broken documentation link.*missing.md/
	)
})