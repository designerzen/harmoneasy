#!/usr/bin/env node

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const VALID_BUMPS = new Set(["patch", "minor", "major"])

const USAGE = `Usage: node scripts/release.mjs [patch|minor|major] [options]

Options:
  --bump <patch|minor|major>    Semver bump type for Harmoneasy (default: patch)
  -m, --message <msg>           Commit message for the root repository
  --submodule-message <msg>     Commit message for dirty submodules
  --dry-run                     Inspect state, versions, and lockfile without modifying files
  -h, --help                    Show this help message
`

/**
 * Parse CLI arguments for the release script.
 * @param {string[]} argv
 * @returns {{ bump: "patch" | "minor" | "major", message: string | null, submoduleMessage: string | null, dryRun: boolean, help: boolean }}
 */
export function parseArgs(argv) {
	let bump = "patch"
	let bumpSpecified = false
	let message = null
	let submoduleMessage = null
	let dryRun = false
	let help = false

	const readValue = (index, flag, inlineValue) => {
		if (inlineValue !== undefined) {
			if (!inlineValue) {
				throw new Error(`Missing value for ${flag}`)
			}
			return { value: inlineValue, nextIndex: index }
		}
		const next = argv[index + 1]
		if (next === undefined || next.startsWith("-")) {
			throw new Error(`Missing value for ${flag}`)
		}
		return { value: next, nextIndex: index + 1 }
	}

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === "-h" || arg === "--help") {
			help = true
			continue
		}
		if (arg === "--dry-run") {
			dryRun = true
			continue
		}
		if (arg === "--bump" || arg.startsWith("--bump=")) {
			const [flag, inlineValue] = arg.split("=", 2)
			const { value, nextIndex } = readValue(i, flag, inlineValue)
			if (!VALID_BUMPS.has(value)) {
				throw new Error(`Invalid bump type "${value}". Expected patch, minor, or major.`)
			}
			if (bumpSpecified) {
				throw new Error("Bump type specified multiple times.")
			}
			bump = value
			bumpSpecified = true
			i = nextIndex
			continue
		}
		if (arg === "-m" || arg === "--message" || arg.startsWith("--message=")) {
			const [flag, inlineValue] = arg.split("=", 2)
			const { value, nextIndex } = readValue(i, flag, inlineValue)
			message = value
			i = nextIndex
			continue
		}
		if (arg === "--submodule-message" || arg.startsWith("--submodule-message=")) {
			const [flag, inlineValue] = arg.split("=", 2)
			const { value, nextIndex } = readValue(i, flag, inlineValue)
			submoduleMessage = value
			i = nextIndex
			continue
		}
		if (arg.startsWith("-")) {
			throw new Error(`Unknown option "${arg}".`)
		}
		if (!VALID_BUMPS.has(arg)) {
			throw new Error(`Invalid argument "${arg}". Expected patch, minor, or major.`)
		}
		if (bumpSpecified) {
			throw new Error("Bump type specified multiple times.")
		}
		bump = arg
		bumpSpecified = true
	}

	return { bump, message, submoduleMessage, dryRun, help }
}

/**
 * Parse a strict major.minor.patch semver string.
 * @param {string} version
 * @returns {{ major: number, minor: number, patch: number } | null}
 */
export function parseSemver(version) {
	if (typeof version !== "string") {
		return null
	}
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())
	if (!match) {
		return null
	}
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3])
	}
}

/**
 * Compare two strict semver strings.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareSemver(a, b) {
	const parsedA = parseSemver(a)
	const parsedB = parseSemver(b)
	if (!parsedA || !parsedB) {
		throw new Error(`Cannot compare invalid semver versions: "${a}" vs "${b}"`)
	}
	if (parsedA.major !== parsedB.major) {
		return parsedA.major - parsedB.major
	}
	if (parsedA.minor !== parsedB.minor) {
		return parsedA.minor - parsedB.minor
	}
	return parsedA.patch - parsedB.patch
}

/**
 * Increment a strict semver string by patch, minor, or major.
 * @param {string} version
 * @param {"patch" | "minor" | "major"} type
 * @returns {string}
 */
export function bumpSemver(version, type = "patch") {
	const parsed = parseSemver(version)
	if (!parsed) {
		throw new Error(`Invalid semver version: "${version}"`)
	}
	if (type === "major") {
		return `${parsed.major + 1}.0.0`
	}
	if (type === "minor") {
		return `${parsed.major}.${parsed.minor + 1}.0`
	}
	if (type === "patch") {
		return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`
	}
	throw new Error(`Invalid bump type: "${type}"`)
}

/**
 * Replace the package version field while preserving original JSON formatting.
 * @param {string} jsonText
 * @param {string} nextVersion
 * @returns {string}
 */
export function replacePackageVersion(jsonText, nextVersion) {
	const pattern = /("version":\s*)"[^"]*"/
	if (!pattern.test(jsonText)) {
		throw new Error('Could not find a "version" field to update in package.json')
	}
	return jsonText.replace(pattern, `$1"${nextVersion}"`)
}

/**
 * Parse `git config --file .gitmodules --get-regexp '^submodule\..*\.(path|branch|url)$'` output.
 * @param {string} output
 * @returns {Array<{ name: string, path: string, branch: string | null, url: string | null }>}
 */
export function parseGitmodulesOutput(output) {
	const entries = new Map()
	for (const rawLine of output.split(/\r?\n/)) {
		const line = rawLine.trimEnd()
		if (!line) {
			continue
		}
		const match = /^submodule\.(.+)\.(path|branch|url)\s+(.*)$/.exec(line)
		if (!match) {
			continue
		}
		const [, name, key, value] = match
		if (!entries.has(name)) {
			entries.set(name, { name, path: null, branch: null, url: null })
		}
		entries.get(name)[key] = value.trim()
	}
	return [...entries.values()].filter((entry) => Boolean(entry.path))
}

function runGit(args, cwd, { capture = true, allowFailure = false } = {}) {
	const result = spawnSync("git", args, {
		cwd,
		encoding: "utf8",
		stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
		maxBuffer: 64 * 1024 * 1024
	})
	if (result.error) {
		throw result.error
	}
	if (result.status !== 0 && !allowFailure) {
		const details = [result.stdout, result.stderr].filter(Boolean).join("\n").trim()
		throw new Error(
			`git ${args.join(" ")} failed in ${cwd} (exit ${result.status})${details ? `:\n${details}` : ""}`
		)
	}
	return {
		status: result.status ?? 1,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? ""
	}
}

function gitStdout(args, cwd, options = {}) {
	return runGit(args, cwd, { ...options, capture: true }).stdout
}

function runNode(args, cwd) {
	const result = spawnSync(process.execPath, args, {
		cwd,
		stdio: "inherit"
	})
	if (result.error) {
		throw result.error
	}
	if (result.status !== 0) {
		throw new Error(`node ${args.join(" ")} failed in ${cwd} (exit ${result.status})`)
	}
}

function runPnpm(args, cwd, { capture = false, allowFailure = false, env = process.env } = {}) {
	const stdio = capture ? ["ignore", "pipe", "pipe"] : "inherit"
	const result =
		process.platform === "win32"
			? spawnSync(`pnpm ${args.join(" ")}`, {
					cwd,
					shell: true,
					encoding: "utf8",
					stdio,
					env,
					maxBuffer: 64 * 1024 * 1024
				})
			: spawnSync("pnpm", args, {
					cwd,
					encoding: "utf8",
					stdio,
					env,
					maxBuffer: 64 * 1024 * 1024
				})
	if (result.error) {
		throw result.error
	}
	if (result.status !== 0 && !allowFailure) {
		const details = [result.stdout, result.stderr].filter(Boolean).join("\n").trim()
		throw new Error(
			`pnpm ${args.join(" ")} failed in ${cwd} (exit ${result.status})${details ? `:\n${details}` : ""}`
		)
	}
	return {
		status: result.status ?? 1,
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? ""
	}
}

function readDirectSubmodules(repoDir, rootDir) {
	const gitmodulesPath = join(repoDir, ".gitmodules")
	if (!existsSync(gitmodulesPath)) {
		return []
	}
	const { status, stdout } = runGit(
		["config", "--file", ".gitmodules", "--get-regexp", "^submodule\\..*\\.(path|branch|url)$"],
		repoDir,
		{ allowFailure: true }
	)
	if (status !== 0 || !stdout.trim()) {
		return []
	}
	return parseGitmodulesOutput(stdout).map((entry) => {
		const absPath = resolve(repoDir, entry.path)
		return {
			parentDir: repoDir,
			relPath: entry.path,
			absPath,
			displayPath: relative(rootDir, absPath).replaceAll("\\", "/"),
			branch: entry.branch,
			url: entry.url
		}
	})
}

/**
 * Recursively discover submodules in post-order (innermost submodules before their parents).
 * @param {string} repoDir
 * @param {string} [rootDir]
 * @returns {Array<{ parentDir: string, relPath: string, absPath: string, displayPath: string, branch: string | null, url: string | null }>}
 */
export function discoverSubmodulesBottomUp(repoDir, rootDir = repoDir) {
	const discovered = []
	for (const sub of readDirectSubmodules(repoDir, rootDir)) {
		if (existsSync(join(sub.absPath, ".git"))) {
			discovered.push(...discoverSubmodulesBottomUp(sub.absPath, rootDir))
		}
		discovered.push(sub)
	}
	return discovered
}

function assertNoInProgressGitOperation(repoDir, label) {
	const gitDirRaw = gitStdout(["rev-parse", "--git-dir"], repoDir).trim()
	const gitDir = resolve(repoDir, gitDirRaw)
	const markers = [
		["MERGE_HEAD", "merge"],
		["rebase-merge", "rebase"],
		["rebase-apply", "rebase"],
		["CHERRY_PICK_HEAD", "cherry-pick"]
	]
	for (const [marker, operation] of markers) {
		if (existsSync(join(gitDir, marker))) {
			throw new Error(
				`${label} has an in-progress ${operation} (${marker}). Finish or abort it before releasing.`
			)
		}
	}
}

function hasRef(repoDir, ref) {
	return (
		runGit(["show-ref", "--verify", "--quiet", ref], repoDir, { allowFailure: true }).status ===
		0
	)
}

function isAncestor(repoDir, ancestor, descendant) {
	return (
		runGit(["merge-base", "--is-ancestor", ancestor, descendant], repoDir, {
			allowFailure: true
		}).status === 0
	)
}

function getAheadBehind(repoDir, remoteRef) {
	if (!hasRef(repoDir, `refs/remotes/${remoteRef}`)) {
		return null
	}
	const counts = gitStdout(
		["rev-list", "--left-right", "--count", `HEAD...${remoteRef}`],
		repoDir
	)
		.trim()
		.split(/\s+/)
	if (counts.length !== 2) {
		return null
	}
	return {
		ahead: Number(counts[0]),
		behind: Number(counts[1])
	}
}

export function resolveTargetBranch(sub) {
	if (sub.branch) {
		return sub.branch
	}
	const attached = gitStdout(["symbolic-ref", "--quiet", "--short", "HEAD"], sub.absPath, {
		allowFailure: true
	}).trim()
	if (attached) {
		return attached
	}
	const originHead = gitStdout(
		["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
		sub.absPath,
		{ allowFailure: true }
	).trim()
	if (originHead.startsWith("origin/")) {
		return originHead.slice("origin/".length)
	}
	if (hasRef(sub.absPath, "refs/remotes/origin/main")) {
		return "main"
	}
	if (hasRef(sub.absPath, "refs/remotes/origin/master")) {
		return "master"
	}
	throw new Error(
		`${sub.displayPath}: cannot determine target branch (not set in .gitmodules, detached HEAD, and no origin/main or origin/master).`
	)
}

export function attachDetachedSubmodule(sub, branch) {
	const headSha = gitStdout(["rev-parse", "HEAD"], sub.absPath).trim()
	const localRef = `refs/heads/${branch}`
	if (!hasRef(sub.absPath, localRef)) {
		console.log(
			`  [${sub.displayPath}] Creating branch ${branch} at detached HEAD (${headSha.slice(0, 7)})`
		)
		runGit(["checkout", "-b", branch], sub.absPath)
		return
	}

	const localSha = gitStdout(["rev-parse", localRef], sub.absPath).trim()
	if (localSha === headSha || isAncestor(sub.absPath, localRef, "HEAD")) {
		console.log(`  [${sub.displayPath}] Advancing ${branch} to HEAD (${headSha.slice(0, 7)})`)
		runGit(["checkout", "-B", branch, "HEAD"], sub.absPath)
		return
	}

	if (isAncestor(sub.absPath, "HEAD", localRef)) {
		console.log(`  [${sub.displayPath}] Checking out ${branch} (ahead of detached HEAD)`)
		const dirty = gitStdout(
			["status", "--porcelain", "--ignore-submodules=none"],
			sub.absPath
		).trim()
		if (dirty) {
			runGit(["stash", "push", "-u", "-m", "release-autostash"], sub.absPath)
			try {
				runGit(["checkout", branch], sub.absPath)
			} finally {
				runGit(["stash", "pop"], sub.absPath)
			}
		} else {
			runGit(["checkout", branch], sub.absPath)
		}
		return
	}

	throw new Error(
		`${sub.displayPath}: detached HEAD (${headSha.slice(0, 7)}) and local branch ${branch} (${localSha.slice(0, 7)}) have diverged. Reconcile manually before releasing.`
	)
}

function syncAndPullSubmodule(sub, dryRun) {
	const initialized = existsSync(join(sub.absPath, ".git"))
	if (!initialized) {
		if (dryRun) {
			console.log(
				`  [dry-run] ${sub.displayPath}: uninitialized (would run submodule update --init)`
			)
			return []
		}
		console.log(`  [${sub.displayPath}] Initializing submodule...`)
		runGit(["submodule", "update", "--init", "--", sub.relPath], sub.parentDir, {
			capture: false
		})
	}

	const nested = []
	for (const child of readDirectSubmodules(sub.absPath, sub.rootDir)) {
		nested.push(...syncAndPullSubmodule({ ...child, rootDir: sub.rootDir }, dryRun))
	}

	assertNoInProgressGitOperation(sub.absPath, sub.displayPath)
	const targetBranch = resolveTargetBranch(sub)
	const currentBranch = gitStdout(["symbolic-ref", "--quiet", "--short", "HEAD"], sub.absPath, {
		allowFailure: true
	}).trim()
	const activeBranch = currentBranch || targetBranch
	const dirtyLines = gitStdout(["status", "--porcelain", "--ignore-submodules=none"], sub.absPath)
		.trim()
		.split(/\r?\n/)
		.filter(Boolean)

	if (dryRun) {
		const headState =
			currentBranch ||
			`detached@${gitStdout(["rev-parse", "--short", "HEAD"], sub.absPath).trim()}`
		const counts = getAheadBehind(sub.absPath, `origin/${activeBranch}`)
		const syncInfo = counts
			? `ahead ${counts.ahead}, behind ${counts.behind}`
			: "no origin tracking ref"
		console.log(
			`  [dry-run] ${sub.displayPath}: ${headState} -> ${activeBranch} (${syncInfo}, ${dirtyLines.length} dirty)`
		)
		return [...nested, { ...sub, activeBranch }]
	}

	runGit(["fetch", "origin"], sub.absPath)
	if (!currentBranch) {
		attachDetachedSubmodule(sub, targetBranch)
	}
	if (hasRef(sub.absPath, `refs/remotes/origin/${activeBranch}`)) {
		runGit(["branch", "--set-upstream-to", `origin/${activeBranch}`, activeBranch], sub.absPath)
		const counts = getAheadBehind(sub.absPath, `origin/${activeBranch}`)
		if (counts && counts.behind > 0) {
			console.log(
				`  [${sub.displayPath}] Pulling ${counts.behind} commit(s) from origin/${activeBranch}...`
			)
			runGit(["pull", "--rebase", "--autostash", "origin", activeBranch], sub.absPath, {
				capture: false
			})
		}
	}

	return [...nested, { ...sub, activeBranch }]
}

/** Extensions oxlint understands; everything else is left to oxfmt alone. */
const LINT_EXTENSIONS = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i
/** Keep each tool invocation well inside the Windows command-line limit. */
const TOOL_BATCH = 100

/**
 * Parse `git status --porcelain -z` into the paths that still exist (deletions skipped).
 * @param {string} output
 * @returns {string[]}
 */
export function parsePorcelainZ(output) {
	const paths = []
	const fields = output.split("\0")
	for (let i = 0; i < fields.length; i++) {
		const field = fields[i]
		if (field.length < 4) {
			continue
		}
		const [x, y] = field
		if (x === "R" || x === "C") {
			// -z lists a rename's source path as the following field.
			i++
		}
		if (x !== "D" && y !== "D") {
			paths.push(field.slice(3))
		}
	}
	return paths
}

/**
 * Files a release would ship from one repository: uncommitted edits plus commits its
 * upstream does not have yet. Submodule pointers and deleted files are left out.
 * @param {string} repoDir
 * @param {string | null} [upstreamRef] e.g. "origin/main"
 * @returns {string[]} absolute paths
 */
export function changedFiles(repoDir, upstreamRef) {
	const files = new Set(
		parsePorcelainZ(
			gitStdout(
				["status", "--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=all"],
				repoDir
			)
		)
	)
	if (upstreamRef && hasRef(repoDir, `refs/remotes/${upstreamRef}`)) {
		const committed = gitStdout(
			["diff", "--name-only", "-z", "--diff-filter=d", `${upstreamRef}...HEAD`],
			repoDir
		)
		for (const path of committed.split("\0")) {
			if (path) {
				files.add(path)
			}
		}
	}
	return [...files]
		.map((path) => resolve(repoDir, path))
		.filter((path) => existsSync(path) && statSync(path).isFile())
}

function runTool(root, name, args, files) {
	const bin = join(root, "node_modules", name, "bin", name)
	let ok = true
	for (let i = 0; i < files.length; i += TOOL_BATCH) {
		const result = spawnSync(
			process.execPath,
			[bin, ...args, ...files.slice(i, i + TOOL_BATCH)],
			{
				cwd: root,
				stdio: "inherit"
			}
		)
		if (result.error) {
			throw result.error
		}
		ok &&= result.status === 0
	}
	return ok
}

/**
 * Format and lint only the files a release changes. Running the tools over the whole
 * workspace would rewrite every submodule that follows a different style, and fail on
 * lint debt in files nobody touched.
 * @param {string} root
 * @param {string[]} files absolute paths
 * @param {{ fix: boolean }} options
 * @returns {boolean} true when every file is formatted and free of lint errors
 */
export function checkChangedFiles(root, files, { fix }) {
	const paths = files.map((file) => relative(root, file).replaceAll("\\", "/"))
	const lintable = paths.filter((path) => LINT_EXTENSIONS.test(path))
	if (!paths.length) {
		return true
	}
	const unmatched = "--no-error-on-unmatched-pattern"
	if (fix) {
		if (lintable.length) {
			runTool(root, "oxlint", ["--fix"], lintable)
		}
		runTool(root, "oxfmt", [unmatched], paths)
	}
	const formatted = runTool(root, "oxfmt", ["--check", unmatched], paths)
	const linted = !lintable.length || runTool(root, "oxlint", [], lintable)
	return formatted && linted
}

/** Records the tree the release validated, so the pre-push hook need not rebuild it. */
function markValidatedTree(root) {
	const gitDir = gitStdout(["rev-parse", "--absolute-git-dir"], root).trim()
	const tree = gitStdout(["rev-parse", "HEAD^{tree}"], root).trim()
	writeFileSync(join(gitDir, "release-validated"), `${tree}\n`, "utf8")
}

function readPackageVersionInfo(filePath) {
	const raw = readFileSync(filePath, "utf8")
	const parsed = JSON.parse(raw)
	return { raw, parsed, version: parsed.version }
}

function logStep(title) {
	console.log(`\n==> ${title}`)
}

/**
 * Execute the full release pipeline.
 * @param {string[]} argv
 */
export async function main(argv = process.argv.slice(2)) {
	const options = parseArgs(argv)
	if (options.help) {
		process.stdout.write(USAGE)
		return
	}

	logStep("1. Preflight checks")
	const root = gitStdout(["rev-parse", "--show-toplevel"], process.cwd()).trim()
	assertNoInProgressGitOperation(root, "Root repository")
	const rootBranch = gitStdout(["symbolic-ref", "--quiet", "--short", "HEAD"], root, {
		allowFailure: true
	}).trim()
	if (!rootBranch) {
		throw new Error(
			"Root repository is in detached HEAD state. Check out a branch before releasing."
		)
	}
	if (!options.dryRun) {
		runGit(["config", "core.hooksPath", ".githooks"], root)
	}
	console.log(`  Root: ${root} (branch ${rootBranch})`)

	logStep("2. Sync & pull submodules and root repository")
	if (!options.dryRun) {
		runGit(["submodule", "sync", "--recursive"], root, { capture: false })
	}
	const submodules = []
	for (const sub of readDirectSubmodules(root, root)) {
		submodules.push(...syncAndPullSubmodule({ ...sub, rootDir: root }, options.dryRun))
	}

	if (options.dryRun) {
		const upstream = gitStdout(
			["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
			root,
			{ allowFailure: true }
		).trim()
		const counts = upstream ? getAheadBehind(root, upstream) : null
		const dirtyLines = gitStdout(["status", "--porcelain", "--ignore-submodules=none"], root)
			.trim()
			.split(/\r?\n/)
			.filter(Boolean)
		const syncInfo = counts ? `ahead ${counts.ahead}, behind ${counts.behind}` : "no upstream"
		console.log(`  [dry-run] root (${rootBranch}): ${syncInfo}, ${dirtyLines.length} dirty`)
	} else {
		runGit(["fetch", "origin"], root)
		const upstream = gitStdout(
			["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
			root,
			{ allowFailure: true }
		).trim()
		if (upstream) {
			const counts = getAheadBehind(root, upstream)
			if (counts && counts.behind > 0) {
				console.log(`  Pulling ${counts.behind} commit(s) from ${upstream}...`)
				runGit(["pull", "--rebase", "--autostash"], root, { capture: false })
			}
		}
	}

	const rootUpstream = gitStdout(
		["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
		root,
		{ allowFailure: true }
	).trim()
	const releaseFiles = [
		...submodules.flatMap((sub) => {
			const files = changedFiles(sub.absPath, `origin/${sub.activeBranch}`)
			if (files.length) {
				console.log(`  [${sub.displayPath}] ${files.length} changed file(s) to release`)
			}
			return files
		}),
		...changedFiles(root, rootUpstream || null)
	]

	const rootPkgPath = join(root, "package.json")
	const appPkgPath = join(root, "app", "harmoneasy", "package.json")
	const rootPkg = readPackageVersionInfo(rootPkgPath)
	const appPkg = readPackageVersionInfo(appPkgPath)
	const currentVersion =
		compareSemver(rootPkg.version, appPkg.version) >= 0 ? rootPkg.version : appPkg.version
	const nextVersion = bumpSemver(currentVersion, options.bump)

	if (options.dryRun) {
		logStep("3. Dry-run summary")
		console.log(
			`  Harmoneasy version: root=${rootPkg.version}, app=${appPkg.version} -> ${nextVersion} (${options.bump})`
		)
		const lockCheck = runPnpm(
			[
				"install",
				"--frozen-lockfile",
				"--lockfile-only",
				"--ignore-scripts",
				"--prefer-offline"
			],
			root,
			{ capture: true, allowFailure: true, env: { ...process.env, CI: "true" } }
		)
		console.log(
			`  Working-tree lockfile check: ${lockCheck.status === 0 ? "matches" : "needs pnpm install --ignore-scripts"}`
		)
		console.log(`  Checking format and lint of ${releaseFiles.length} changed file(s)...`)
		const clean = checkChangedFiles(root, releaseFiles, { fix: false })
		console.log(
			`  Changed files: ${clean ? "formatted and lint-free" : "need fixes (the release applies oxfmt and oxlint --fix, then fails on what remains)"}`
		)
		console.log("  Dry run complete; no files, commits, or pushes were made.")
		return
	}

	logStep(`3. Format and lint ${releaseFiles.length} changed file(s)`)
	if (!checkChangedFiles(root, releaseFiles, { fix: true })) {
		throw new Error(
			"Changed files still have format or lint errors after oxfmt and oxlint --fix (see above). Nothing was committed or pushed."
		)
	}

	logStep("4. Commit and push submodules (bottom-up)")
	const netronomeDir = resolve(root, "packages", "netronome")
	const pushedSubmodules = []
	for (const sub of submodules) {
		// Stage first: files whose only difference is line endings stage to nothing and
		// must not earn a version bump.
		runGit(["add", "-A"], sub.absPath)
		const staged =
			runGit(["diff", "--cached", "--quiet"], sub.absPath, { allowFailure: true }).status !==
			0
		if (staged) {
			if (resolve(sub.absPath) === netronomeDir) {
				console.log(`  [${sub.displayPath}] Rebuilding tracked netronome dist artifacts...`)
				runPnpm(["--filter", "netronome", "run", "build:lib"], root)
			}

			let commitMessage = options.submoduleMessage ?? "chore(release): sync release changes"
			const subPkgPath = join(sub.absPath, "package.json")
			if (existsSync(subPkgPath)) {
				const subPkg = readPackageVersionInfo(subPkgPath)
				if (parseSemver(subPkg.version)) {
					const nextSubVersion = bumpSemver(subPkg.version, "patch")
					writeFileSync(
						subPkgPath,
						replacePackageVersion(subPkg.raw, nextSubVersion),
						"utf8"
					)
					console.log(
						`  [${sub.displayPath}] Bumped version ${subPkg.version} -> ${nextSubVersion}`
					)
					if (!options.submoduleMessage) {
						commitMessage = `chore(release): v${nextSubVersion}`
					}
				}
			}

			runGit(["add", "-A"], sub.absPath)
			console.log(`  [${sub.displayPath}] Committing changes...`)
			runGit(["commit", "-m", commitMessage], sub.absPath, { capture: false })
		}

		const counts = getAheadBehind(sub.absPath, `origin/${sub.activeBranch}`)
		const remoteContains = gitStdout(["branch", "-r", "--contains", "HEAD"], sub.absPath).trim()
		if (!remoteContains || (counts && counts.ahead > 0)) {
			console.log(`  [${sub.displayPath}] Pushing to origin/${sub.activeBranch}...`)
			runGit(["push", "-u", "origin", sub.activeBranch], sub.absPath, { capture: false })
			pushedSubmodules.push(`${sub.displayPath} (${sub.activeBranch})`)
		}

		const postDirty = gitStdout(
			["status", "--porcelain", "--ignore-submodules=none"],
			sub.absPath
		).trim()
		if (postDirty) {
			throw new Error(
				`${sub.displayPath}: still has uncommitted changes after submodule release:\n${postDirty}`
			)
		}
		const postRemote = gitStdout(["branch", "-r", "--contains", "HEAD"], sub.absPath).trim()
		if (!postRemote) {
			throw new Error(
				`${sub.displayPath}: HEAD is still not reachable from any remote branch after push.`
			)
		}
	}

	logStep(`5. Bump Harmoneasy version (${currentVersion} -> ${nextVersion})`)
	writeFileSync(rootPkgPath, replacePackageVersion(rootPkg.raw, nextVersion), "utf8")
	writeFileSync(appPkgPath, replacePackageVersion(appPkg.raw, nextVersion), "utf8")

	logStep("6. Verify and update pnpm-lock.yaml if required")
	const frozenArgs = [
		"install",
		"--frozen-lockfile",
		"--lockfile-only",
		"--ignore-scripts",
		"--prefer-offline"
	]
	const lockEnv = { ...process.env, CI: "true" }
	const lockCheck = runPnpm(frozenArgs, root, { capture: true, allowFailure: true, env: lockEnv })
	if (lockCheck.status !== 0) {
		console.log("  Lockfile out of date; updating with pnpm install --ignore-scripts...")
		runPnpm(["install", "--ignore-scripts"], root)
		runPnpm(frozenArgs, root, { env: lockEnv })
	} else {
		console.log("  pnpm-lock.yaml already matches all workspace manifests.")
	}

	logStep("7. Regenerate app package and credits configs")
	runNode([join("app", "harmoneasy", "scripts", "update-packages-config.js")], root)

	logStep("8. Run pre-commit validation (format, lint, ci:check, build)")
	// The version bump and regenerated configs are new changes of the superproject.
	if (!checkChangedFiles(root, changedFiles(root, rootUpstream || null), { fix: true })) {
		throw new Error(
			"Superproject changes have format or lint errors (see above); submodules were already pushed, the superproject was not committed."
		)
	}
	for (const sub of submodules) {
		const subDirty = gitStdout(
			["status", "--porcelain", "--ignore-submodules=none"],
			sub.absPath
		).trim()
		if (subDirty) {
			throw new Error(
				`${sub.displayPath}: became dirty after submodule push; aborting before superproject commit:\n${subDirty}`
			)
		}
	}
	runPnpm(["--dir", "app/harmoneasy", "run", "ci:check"], root)
	runPnpm(["--dir", "app/harmoneasy", "run", "build"], root)

	const indexHtml = join(root, "app", "harmoneasy", "dist", "index.html")
	const versionJson = join(root, "app", "harmoneasy", "dist", "version.json")
	if (!existsSync(indexHtml) || statSync(indexHtml).size === 0) {
		throw new Error(
			"Build verification failed: app/harmoneasy/dist/index.html is missing or empty."
		)
	}
	if (!existsSync(versionJson) || statSync(versionJson).size === 0) {
		throw new Error(
			"Build verification failed: app/harmoneasy/dist/version.json is missing or empty."
		)
	}

	logStep("9. Commit superproject")
	runGit(["add", "-A"], root)
	const rootCommitMessage = options.message ?? `chore(release): v${nextVersion}`
	runGit(["commit", "-m", rootCommitMessage], root, { capture: false })

	logStep("10. Verify committed snapshot and push superproject")
	const finalDirty = gitStdout(["status", "--porcelain", "--ignore-submodules=none"], root).trim()
	if (finalDirty) {
		throw new Error(`Working tree is not clean after commit:\n${finalDirty}`)
	}
	runNode([join("scripts", "check-lockfile.mjs")], root)

	// Step 8 checked and built exactly this tree; the pre-push hook skips repeating it.
	markValidatedTree(root)
	if (rootUpstream) {
		runGit(["push"], root, { capture: false })
	} else {
		runGit(["push", "-u", "origin", rootBranch], root, { capture: false })
	}

	logStep("Release complete")
	console.log(`  Version: v${nextVersion}`)
	console.log(`  Branch:  ${rootBranch}`)
	console.log(
		`  Submodules pushed: ${pushedSubmodules.length ? pushedSubmodules.join(", ") : "none (all up to date)"}`
	)
}

function isMainModule() {
	if (!process.argv[1]) {
		return false
	}
	try {
		const selfPath = realpathSync(fileURLToPath(import.meta.url))
		const entryPath = realpathSync(process.argv[1])
		return process.platform === "win32"
			? selfPath.toLowerCase() === entryPath.toLowerCase()
			: selfPath === entryPath
	} catch {
		return false
	}
}

if (isMainModule()) {
	main().catch((error) => {
		console.error(`\n✖ Release failed: ${error.message}`)
		process.exit(1)
	})
}