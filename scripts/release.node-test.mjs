import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, test } from "node:test"
import {
	attachDetachedSubmodule,
	bumpSemver,
	changedFiles,
	compareSemver,
	discoverSubmodulesBottomUp,
	parseArgs,
	parseGitmodulesOutput,
	parsePorcelainZ,
	parseSemver,
	replacePackageVersion,
	resolveTargetBranch
} from "./release.mjs"

const tempDirs = []

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function git(cwd, ...args) {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"]
	}).trim()
}

async function initCommitRepo(dir, files) {
	await mkdir(dir, { recursive: true })
	for (const [relPath, content] of Object.entries(files)) {
		const target = join(dir, relPath)
		await mkdir(dirname(target), { recursive: true })
		await writeFile(target, content, "utf8")
	}
	git(dir, "init", "-b", "main", "-q")
	git(dir, "config", "user.name", "Test User")
	git(dir, "config", "user.email", "test@example.com")
	git(dir, "add", ".")
	git(dir, "commit", "-m", "initial", "-q")
}

describe("parseArgs", () => {
	test("uses patch defaults when invoked with no arguments", () => {
		assert.deepEqual(parseArgs([]), {
			bump: "patch",
			message: null,
			submoduleMessage: null,
			dryRun: false,
			help: false
		})
	})

	test("accepts positional bump types and flags", () => {
		assert.deepEqual(
			parseArgs([
				"minor",
				"-m",
				"custom root msg",
				"--submodule-message",
				"sub msg",
				"--dry-run"
			]),
			{
				bump: "minor",
				message: "custom root msg",
				submoduleMessage: "sub msg",
				dryRun: true,
				help: false
			}
		)
	})

	test("accepts --bump and equals forms", () => {
		assert.deepEqual(parseArgs(["--bump=major", "--message=release major", "-h"]), {
			bump: "major",
			message: "release major",
			submoduleMessage: null,
			dryRun: false,
			help: true
		})
	})

	test("rejects unknown options and invalid or duplicate bump types", () => {
		assert.throws(() => parseArgs(["--wat"]), /Unknown option/)
		assert.throws(() => parseArgs(["prerelease"]), /Invalid argument/)
		assert.throws(() => parseArgs(["--bump", "bogus"]), /Invalid bump type/)
		assert.throws(() => parseArgs(["patch", "--bump", "minor"]), /multiple times/)
		assert.throws(() => parseArgs(["-m"]), /Missing value/)
	})
})

describe("semver helpers", () => {
	test("parses, compares, and bumps strict semver versions", () => {
		assert.deepEqual(parseSemver("1.23.45"), { major: 1, minor: 23, patch: 45 })
		assert.equal(parseSemver("1.2.3-beta.1"), null)
		assert.equal(compareSemver("0.19.2", "0.19.1") > 0, true)
		assert.equal(compareSemver("0.19.1", "0.19.1"), 0)
		assert.equal(bumpSemver("0.19.1", "patch"), "0.19.2")
		assert.equal(bumpSemver("0.19.1", "minor"), "0.20.0")
		assert.equal(bumpSemver("0.19.1", "major"), "1.0.0")
	})

	test("replacePackageVersion preserves tabs, ordering, and trailing style", () => {
		const source = '{\n\t"name": "harmoneasy",\n\t"version": "0.19.1",\n\t"scripts": {}\n}'
		const updated = replacePackageVersion(source, "0.19.2")
		assert.equal(
			updated,
			'{\n\t"name": "harmoneasy",\n\t"version": "0.19.2",\n\t"scripts": {}\n}'
		)
		assert.throws(
			() => replacePackageVersion('{"name": "no-version"}', "1.0.0"),
			/Could not find/
		)
	})
})

describe("parseGitmodulesOutput", () => {
	test("extracts submodule paths, branches, and urls in order", () => {
		const sample = [
			"submodule.packages/netronome.path packages/netronome",
			"submodule.packages/netronome.url https://github.com/designerzen/netronome.git",
			"submodule.packages/netronome.branch master",
			"submodule.packages/audiobus.path packages/audiobus",
			"submodule.packages/audiobus.url https://github.com/designerzen/audiobus.git"
		].join("\n")

		assert.deepEqual(parseGitmodulesOutput(sample), [
			{
				name: "packages/netronome",
				path: "packages/netronome",
				branch: "master",
				url: "https://github.com/designerzen/netronome.git"
			},
			{
				name: "packages/audiobus",
				path: "packages/audiobus",
				branch: null,
				url: "https://github.com/designerzen/audiobus.git"
			}
		])
	})
})

describe("discoverSubmodulesBottomUp", () => {
	test("returns nested submodules before their parent submodule", async () => {
		const sandbox = await mkdtemp(join(tmpdir(), "harmoneasy-release-test-"))
		tempDirs.push(sandbox)

		const leafBare = join(sandbox, "leaf.git")
		const parentBare = join(sandbox, "parent.git")
		const leafWork = join(sandbox, "leaf-work")
		const parentWork = join(sandbox, "parent-work")
		const superWork = join(sandbox, "super-work")

		await initCommitRepo(leafWork, { "index.js": "export const leaf = 1\n" })
		git(sandbox, "clone", "--bare", "-q", leafWork, leafBare)

		await initCommitRepo(parentWork, { "package.json": '{\n\t"name": "parent"\n}\n' })
		git(
			parentWork,
			"-c",
			"protocol.file.allow=always",
			"submodule",
			"add",
			"-q",
			"-b",
			"main",
			leafBare,
			"packages/leaf"
		)
		git(parentWork, "commit", "-m", "add leaf submodule", "-q")
		git(sandbox, "clone", "--bare", "-q", parentWork, parentBare)

		await initCommitRepo(superWork, {
			"package.json": '{\n\t"name": "super",\n\t"version": "0.1.0"\n}\n'
		})
		git(
			superWork,
			"-c",
			"protocol.file.allow=always",
			"submodule",
			"add",
			"-q",
			"-b",
			"main",
			parentBare,
			"packages/parent"
		)
		git(superWork, "commit", "-m", "add parent submodule", "-q")
		git(
			superWork,
			"-c",
			"protocol.file.allow=always",
			"submodule",
			"update",
			"--init",
			"--recursive",
			"-q"
		)

		const discovered = discoverSubmodulesBottomUp(superWork)
		assert.deepEqual(
			discovered.map((entry) => entry.displayPath),
			["packages/parent/packages/leaf", "packages/parent"]
		)
		assert.equal(discovered[0].branch, "main")
		assert.equal(discovered[1].branch, "main")
	})

	test("resolves and attaches a detached submodule onto its target branch", async () => {
		const sandbox = await mkdtemp(join(tmpdir(), "harmoneasy-release-attach-"))
		tempDirs.push(sandbox)

		const subBare = join(sandbox, "sub.git")
		const subWork = join(sandbox, "sub-work")
		const superWork = join(sandbox, "super-work")

		await initCommitRepo(subWork, { "index.js": "export const x = 1\n" })
		git(sandbox, "clone", "--bare", "-q", subWork, subBare)

		await initCommitRepo(superWork, {
			"package.json": '{\n\t"name": "super",\n\t"version": "0.1.0"\n}\n'
		})
		git(
			superWork,
			"-c",
			"protocol.file.allow=always",
			"submodule",
			"add",
			"-q",
			subBare,
			"packages/sub"
		)
		git(superWork, "commit", "-m", "add sub", "-q")

		const [sub] = discoverSubmodulesBottomUp(superWork)
		assert.equal(sub.branch, null)

		git(sub.absPath, "checkout", "--detach", "HEAD", "-q")
		assert.throws(() => git(sub.absPath, "symbolic-ref", "--quiet", "--short", "HEAD"))

		const branch = resolveTargetBranch(sub)
		assert.equal(branch, "main")

		attachDetachedSubmodule(sub, branch)
		assert.equal(git(sub.absPath, "symbolic-ref", "--quiet", "--short", "HEAD"), "main")
	})
})

describe("parsePorcelainZ", () => {
	test("keeps edits, additions and rename targets, and skips deletions", () => {
		const output = [
			" M src/edited.ts",
			"?? notes/new file.md",
			"R  src/renamed.ts",
			"src/original.ts",
			" D src/gone.ts",
			"D  src/staged-gone.ts",
			""
		].join("\0")
		assert.deepEqual(parsePorcelainZ(output), [
			"src/edited.ts",
			"notes/new file.md",
			"src/renamed.ts"
		])
	})
})

describe("changedFiles", () => {
	const names = (dir, files) =>
		files.map((file) => file.slice(dir.length + 1).replaceAll("\\", "/")).sort()

	test("lists uncommitted and unpushed files but not files already upstream", async () => {
		const sandbox = await mkdtemp(join(tmpdir(), "release-changed-"))
		tempDirs.push(sandbox)
		const work = join(sandbox, "work")
		await initCommitRepo(work, { "pushed.js": "1\n", "edited.js": "1\n", "removed.js": "1\n" })
		const bare = join(sandbox, "origin.git")
		git(sandbox, "clone", "--bare", "-q", work, bare)
		git(work, "remote", "add", "origin", bare)
		git(work, "fetch", "-q", "origin")

		await writeFile(join(work, "committed.js"), "1\n", "utf8")
		git(work, "add", ".")
		git(work, "commit", "-m", "unpushed", "-q")
		await writeFile(join(work, "edited.js"), "2\n", "utf8")
		await mkdir(join(work, "fresh"), { recursive: true })
		await writeFile(join(work, "fresh", "untracked.js"), "1\n", "utf8")
		git(work, "rm", "-q", "removed.js")

		assert.deepEqual(names(work, changedFiles(work, "origin/main")), [
			"committed.js",
			"edited.js",
			"fresh/untracked.js"
		])
		assert.deepEqual(names(work, changedFiles(work, null)), ["edited.js", "fresh/untracked.js"])
	})
})