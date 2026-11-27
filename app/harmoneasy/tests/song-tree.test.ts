// @vitest-environment happy-dom
import { describe, expect, it, vi, afterEach } from "vitest"
import {
	TreeModel,
	TREE_SPEED,
	branchArcPoint,
	branchPathPoint,
	branchLimit,
	leafLength,
	type TreeBranch
} from "../../../packages/audiobus/io/outputs/tree-model"
import OutputSongTree from "../../../packages/audiobus/io/outputs/output-song-tree"
import {
	createTreeRenderer,
	TREE_INSTANCE_FLOATS,
	KIND_CAPSULE,
	KIND_FORK,
	KIND_LEAF,
	type TreeRenderView
} from "../../../packages/audiobus/io/outputs/tree-renderer"
import { musicalCommand } from "../../../packages/audiobus/io/event-clip"
import { NOTE_ON, NOTE_OFF } from "../../../packages/audiobus/commands/commands"

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

/** Three independent voices: sustained chords, a syncopated lead and a bass line. */
function denseSong(): TreeModel {
	const tree = new TreeModel()
	const events: Array<{ at: number; note: number; channel: number; on: boolean }> = []
	const play = (at: number, note: number, duration: number, channel: number) =>
		events.push(
			{ at, note, channel, on: true },
			{ at: at + duration, note, channel, on: false }
		)
	for (let bar = 0; bar < 24; bar++) {
		const base = [48, 45, 53, 43, 50][bar % 5]
		const at = bar * 2.2
		;[0, 4, 7, 11].forEach((interval, index) =>
			play(at, base + interval, bar % 3 ? 1.7 + index * 0.1 : 2.4, 1)
		)
		;[0, 0.12, 0.31, 0.55, 0.64, 1.02, 1.15, 1.49, 1.8].forEach((offset, index) =>
			play(
				at + offset,
				base + 12 + [0, 7, 4, 11, 14, 7, 16, 12, 9][index],
				0.25 + (index % 4) * 0.22,
				2
			)
		)
		;[0, 0.37, 1.12, 1.57].forEach((offset, index) =>
			play(at + offset, base - 12 + [0, 0, 7, 5][index], 0.6, 3)
		)
	}
	events.sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on))
	for (const event of events) {
		if (event.on) {
			tree.noteOn(event.note, 90, event.channel, event.at)
		} else {
			tree.noteOff(event.note, event.channel, event.at)
		}
	}
	return tree
}

function playChord(tree: TreeModel, notes: number[], at: number): void {
	for (const note of notes) {
		tree.noteOn(note, 90, 1, at)
	}
}

const latest = (tree: TreeModel, note: number): TreeBranch =>
	tree.branches.findLast((branch) => branch.note === note)!

describe("song tree growth", () => {
	it("arcs every branch out of its parent and into an exactly vertical stem, without corners", () => {
		const tree = denseSong()
		for (const branch of tree.branches) {
			expect(branchPathPoint(branch, 0)).toEqual(branch.origin)
			expect(branchPathPoint(branch, branch.arc + 100).x).toBe(branch.targetX)
			expect(branch.arc).toBeGreaterThan(0)
			// Leaves parent along vertical tangent and arrives vertical in its lane.
			const reach = Math.abs(branch.targetX - branch.origin.x)
			expect(Math.abs(branchArcPoint(branch, 0.01).x - branch.origin.x)).toBeLessThan(
				reach * 0.001
			)
			expect(Math.abs(branchArcPoint(branch, 0.99).x - branch.targetX)).toBeLessThan(
				reach * 0.001
			)
			let previous = branchArcPoint(branch, 0)
			let heading = Math.PI / 2
			for (let step = 1; step <= 64; step++) {
				const point = branchArcPoint(branch, step / 64)
				const next = Math.atan2(point.y - previous.y, Math.abs(point.x - previous.x))
				expect(point.y).toBeGreaterThan(previous.y)
				expect(Math.abs(next - heading)).toBeLessThan(0.2)
				previous = point
				heading = next
			}
		}
	})

	it("never grows two branches in the same place, even in dense polyphonic passages", () => {
		const branches = denseSong().branches
		for (let i = 0; i < branches.length; i++) {
			for (let j = i + 1; j < branches.length; j++) {
				const a = branches[i]
				const b = branches[j]
				if (Math.abs(a.targetX - b.targetX) >= 14) {
					continue
				}
				// The later branch only arrives in the lane above the earlier leaf.
				expect(b.origin.y + b.arc / 2).toBeGreaterThanOrEqual(
					branchLimit(a) + leafLength(a)
				)
			}
		}
	})

	it("never crosses a fork over another stem", () => {
		const branches = denseSong().branches
		for (const fork of branches) {
			let a = branchArcPoint(fork, 0)
			for (let step = 1; step <= 24; step++) {
				const b = branchArcPoint(fork, step / 24)
				for (const stem of branches) {
					if (stem === fork || stem === fork.parent || stem.side !== fork.side) {
						continue
					}
					if ((stem.targetX - a.x) * (stem.targetX - b.x) >= 0) {
						continue
					}
					const y = a.y + ((b.y - a.y) * (stem.targetX - a.x)) / (b.x - a.x)
					expect(y > stem.origin.y + stem.arc && y < branchLimit(stem)).toBe(false)
				}
				a = b
			}
		}
	})

	it("keeps vertical growth proportional to musical time without unnecessary onset spurts", () => {
		const sparse = new TreeModel()
		sparse.noteOn(60, 90, 1, 0)
		sparse.noteOff(60, 1, 10)

		const melodic = new TreeModel()
		for (let i = 0; i < 16; i++) {
			melodic.noteOn(60 + (i % 12), 90, 1, i * 0.6)
			melodic.noteOff(60 + (i % 12), 1, i * 0.6 + 0.3)
		}
		expect(sparse.heightAt(10)).toBeCloseTo(10 * TREE_SPEED)
		expect(melodic.heightAt(10)).toBeCloseTo(sparse.heightAt(10))
	})

	it("alternates single notes between the two sides of the trunk and reuses their space", () => {
		const tree = new TreeModel()
		for (let i = 0; i < 120; i++) {
			tree.noteOn(60 + (i % 5), 70, 1, i * 2)
			tree.noteOff(60 + (i % 5), 1, i * 2 + 0.001)
		}
		tree.branches.forEach((branch, index) => {
			expect(branch.parent).toBeUndefined()
			expect(branch.origin.x).toBe(0)
			expect(branch.side).toBe(index % 2 ? -1 : 1)
			expect(Math.abs(branch.targetX)).toBeLessThan(40)
			// Even the shortest note completes its arc and shows its leaf.
			expect(branchLimit(branch) - branch.origin.y).toBeCloseTo(branch.arc)
			expect(tree.tipY(branch, 300)).toBe(branchLimit(branch))
		})
	})

	it("uses onset gaps to vary spacing naturally while staying compact", () => {
		function second(gap: number): TreeBranch {
			const tree = new TreeModel()
			tree.noteOn(60, 80, 1, 0)
			tree.allNotesOff(0.02)
			tree.noteOn(60, 80, 1, gap)
			return tree.branches[1]
		}
		const rapid = second(0.08)
		const relaxed = second(0.8)
		const rest = second(100)
		expect(Math.abs(rapid.targetX)).toBeLessThan(Math.abs(relaxed.targetX))
		expect(Math.abs(relaxed.targetX)).toBeLessThan(Math.abs(rest.targetX))
		expect(Math.abs(rest.targetX) - Math.abs(rapid.targetX)).toBeLessThan(6)
		expect(second(0.8).targetX).toBe(relaxed.targetX)
		// Every note of a triad shares consistent lane spacing around its centered root.
		const tree = new TreeModel()
		playChord(tree, [60, 64, 67], 0)
		const sorted = [...tree.branches].sort((a, b) => Math.abs(a.targetX) - Math.abs(b.targetX))
		expect(Math.abs(sorted[1].targetX - sorted[0].targetX)).toBeCloseTo(
			Math.abs(sorted[2].targetX - sorted[1].targetX)
		)
	})

	it("starts on the first note, grows held notes, freezes released ones and keeps the trunk growing", () => {
		const tree = new TreeModel()
		expect(tree.started).toBeUndefined()
		expect(tree.heightAt(1)).toBe(0)
		tree.noteOn(60, 100, 1, 2)
		const branch = tree.branches[0]
		expect(tree.started).toBe(2)
		expect(branch.velocity).toBe(100)
		expect(tree.tip(branch, 3).y).toBeGreaterThan(tree.tip(branch, 2.5).y)
		tree.noteOff(60, 1, 3)
		expect(tree.tip(branch, 30)).toEqual(tree.tip(branch, 3))
		expect(tree.heightAt(30)).toBeGreaterThan(tree.heightAt(3))
		expect(tree.held.size).toBe(0)
	})

	it("centers a chord's root as the main bough and branches sub-notes symmetrically from it", () => {
		const tree = new TreeModel()
		playChord(tree, [64, 67, 72], 0)
		const root = latest(tree, 72)
		expect(root.parent).toBeUndefined()
		expect(root.origin.x).toBe(0)
		expect(root.lane).toBe(2)
		const forks = tree.branches.filter((branch) => branch !== root)
		for (const child of forks) {
			expect(child.parent).toBe(root)
			expect(child.side).toBe(root.side)
			expect(child.origin.y).toBeGreaterThan(root.origin.y)
			expect(child.origin.x).toBeCloseTo(
				branchPathPoint(root, child.origin.y - root.origin.y).x
			)
		}
		// One child branches inward (lane 1) and one branches outward (lane 3) around the centered root.
		expect(forks.map((child) => child.lane).sort((a, b) => a - b)).toEqual([1, 3])
	})

	it("interlocks overlapping chord progressions and rebalances across the trunk after a chain", () => {
		const tree = new TreeModel()
		// Overlapping progression: release the inner note before the next chord enters so it can weave inward.
		playChord(tree, [60, 64, 67], 0)
		const firstRoot = latest(tree, 60)
		tree.noteOff(64, 1, 0.8)
		playChord(tree, [65, 69, 72], 1.2)
		const secondRoot = latest(tree, 65)
		expect(tree.branches.slice(0, 3)).toContain(secondRoot.parent)
		expect(secondRoot.parent!.end).toBeUndefined()
		expect(secondRoot.side).toBe(firstRoot.side)

		// Long overlapping chain rebalances onto the opposite side of the trunk instead of growing one-sided forever.
		playChord(tree, [67, 71, 74], 2.4)
		playChord(tree, [69, 72, 76], 3.6)
		playChord(tree, [62, 65, 69], 4.8)
		const sides = new Set(tree.branches.map((branch) => branch.side))
		expect(sides.size).toBe(2)
	})

	it("never sprouts from a finished branch, and alternates sides for each new bough", () => {
		const tree = new TreeModel()
		playChord(tree, [60, 64, 67], 0)
		tree.allNotesOff(2)
		const frozen = tree.branches.map((branch) => tree.tipY(branch, 2))
		// Even a short 50ms gap after full release must not extend a finished branch.
		playChord(tree, [65, 69, 72], 2.05)
		const root = latest(tree, 65)
		expect(root.parent).toBeUndefined()
		expect(root.origin.x).toBe(0)
		expect(root.side).toBe(-tree.branches[0].side)
		expect(tree.branches.slice(0, 3).map((branch) => tree.tipY(branch, 9))).toEqual(frozen)
		tree.allNotesOff(3)
		tree.noteOn(62, 90, 1, 3.05)
		expect(tree.branches.at(-1)!.parent).toBeUndefined()
		expect(tree.branches.at(-1)!.side).toBe(-root.side)
	})

	it("grows a note from the outermost held branch when both sides of the trunk are taken", () => {
		const tree = new TreeModel()
		tree.noteOn(60, 90, 1, 0)
		tree.noteOn(62, 90, 1, 1)
		tree.noteOn(64, 90, 1, 2)
		const [right, left, fork] = tree.branches
		expect(right.side).toBe(-left.side)
		expect([right, left]).toContain(fork.parent)
		expect(Math.abs(fork.targetX)).toBeGreaterThan(Math.abs(fork.parent!.targetX))
		expect(fork.origin.y).toBeLessThanOrEqual(tree.heightAt(2))
	})

	it("keeps channel identities, treats zero velocity as release, and retains complete song history", () => {
		const tree = new TreeModel()
		tree.noteOn(60, 30, 1, 0)
		tree.noteOn(60, 127, 2, 0)
		tree.noteOn(60, 0, 1, 1)
		expect([...tree.held.keys()]).toEqual(["2:60"])
		for (let i = 1; i <= 1300; i++) {
			tree.noteOn(62, 90, 1, i)
			tree.noteOff(62, 1, i + 0.2)
		}
		expect(tree.branches.length).toBe(1302)
		expect(tree.held.has("2:60")).toBe(true)
		const fresh = new TreeModel()
		playChord(fresh, [60, 64, 67], 10)
		tree.reset()
		expect(tree.branches).toEqual([])
		expect(tree.started).toBeUndefined()
		playChord(tree, [60, 64, 67], 10)
		expect(tree.branches.map((branch) => branch.targetX)).toEqual(
			fresh.branches.map((branch) => branch.targetX)
		)
	})
})

function mockRenderer() {
	let staticData = new Float32Array()
	let staticCount = 0
	let lastBg = new Float32Array()
	let lastFg = new Float32Array()
	let lastView: TreeRenderView | undefined
	let staticSyncs = 0
	const renderer = {
		backend: "Canvas",
		destroy: vi.fn(),
		syncStatic(data: Float32Array, totalCount: number) {
			staticSyncs++
			staticCount = totalCount
			staticData = data.slice(0, totalCount * TREE_INSTANCE_FLOATS)
		},
		draw(
			view: TreeRenderView,
			bg: Float32Array,
			bgCount: number,
			fg: Float32Array,
			fgCount: number
		) {
			lastView = { ...view }
			lastBg = bg.slice(0, bgCount * TREE_INSTANCE_FLOATS)
			lastFg = fg.slice(0, fgCount * TREE_INSTANCE_FLOATS)
		}
	}
	const allInstances = () => {
		const items: number[][] = []
		for (const buf of [lastBg, staticData, lastFg]) {
			for (let i = 0; i < buf.length; i += TREE_INSTANCE_FLOATS) {
				items.push(Array.from(buf.slice(i, i + TREE_INSTANCE_FLOATS)))
			}
		}
		return items
	}
	return {
		renderer,
		allInstances,
		get view() {
			return lastView!
		},
		get staticCount() {
			return staticCount
		},
		get staticSyncs() {
			return staticSyncs
		},
		get bg() {
			return lastBg
		},
		get fg() {
			return lastFg
		}
	}
}

describe("song tree output and renderer", () => {
	it("brings any historical branch into view at a readable scale", () => {
		let now = 0
		const output = new OutputSongTree({ now: () => now })
		for (let i = 0; i < 100; i++) {
			now = i
			output.noteOn(48 + (i % 24), 100)
			now += 0.2
			output.allNotesOff()
		}
		const mock = mockRenderer()
		Object.assign(output, {
			canvas: document.createElement("canvas"),
			renderer: mock.renderer,
			scale: 0.01,
			viewMode: "fit"
		})
		for (const index of [0, 50, 99]) {
			;(output as any).focusBranch(index)
			const branch = output.model.branches[index]
			expect((output as any).selectedBranch).toBe(branch)
			expect((output as any).scale).toBeGreaterThanOrEqual(1)
			expect((output as any).cameraX).toBe(branch.targetX)
			expect((output as any).cameraY).toBe(
				(branch.origin.y + output.model.tipY(branch, now)) / 2
			)
		}
		output.destroy()
	})

	it("flashes via GPU uniform on note triggers and fades back with velocity-driven intensity and duration", async () => {
		let now = 0
		const output = new OutputSongTree({ now: () => now })
		const mock = mockRenderer()
		Object.assign(output, { canvas: document.createElement("canvas"), renderer: mock.renderer })
		output.noteOn(60, 80)
		now = 3
		output.allNotesOff()
		now = 6
		;(output as any).draw(now)
		expect(mock.view.flash).toBe(0)

		// Hard note produces a stronger, longer flash than a soft note, and survives soft retriggers.
		output.sendCommand(musicalCommand({ type: NOTE_ON, number: 67, velocity: 127, channel: 2 }))
		;(output as any).draw(now)
		const hardPeak = mock.view.flash
		expect(hardPeak).toBeGreaterThan(0.8)

		now = 6.1
		output.noteOn(69, 20)
		now = 6.5
		;(output as any).draw(now)
		expect(mock.view.flash).toBeGreaterThan(0.2)
		expect(mock.view.flash).toBeLessThan(hardPeak)

		now = 8.5
		;(output as any).draw(now)
		expect(mock.view.flash).toBe(0)

		// Releases, invalid notes, and disconnected input never trigger a flash.
		output.noteOn(60, 0)
		output.noteOn(128, 127)
		output.noteOn(60, NaN)
		output.noteOff(60)
		;(output as any).draw(now)
		expect(mock.view.flash).toBe(0)

		await output.disconnect()
		output.noteOn(60, 127)
		;(output as any).draw(now)
		expect(mock.view.flash).toBe(0)
		output.destroy()
	})

	it("bakes finalized branches into the persistent static buffer once and fits long songs cleanly", () => {
		let now = 0
		const output = new OutputSongTree({ now: () => now })
		for (let i = 0; i < 4000; i++) {
			now = i * 0.1
			output.noteOn(60 + (i % 12), 80)
			now += 0.08
			output.allNotesOff()
		}
		now += 5
		const mock = mockRenderer()
		Object.assign(output, {
			renderer: mock.renderer,
			canvas: document.createElement("canvas"),
			viewMode: "fit"
		})
		;(output as any).draw(now)
		expect(mock.staticSyncs).toBe(1)
		expect(mock.staticCount).toBeGreaterThanOrEqual(4000 * 3)
		const fitScale = mock.view.scale
		expect(fitScale).toBeLessThan(0.1)

		// Panning, zooming, or subsequent frames do NOT re-upload the static buffer.
		;(output as any).zoomBy(1.4)
		expect(mock.staticSyncs).toBe(1)
		expect((output as any).scale).toBeCloseTo(fitScale * 1.4)
		expect((output as any).viewMode).toBe("manual")

		// Focusing any historical branch highlights it dynamically without rebuilding static geometry.
		;(output as any).focusBranch(3999)
		expect(mock.staticSyncs).toBe(1)
		expect(mock.fg.length).toBeGreaterThan(0)
		output.destroy()
	})

	it("ends released notes with a leaf, sizes stems and leaves by velocity, and lets the trunk keep growing", () => {
		let now = 0
		const output = new OutputSongTree({ now: () => now })
		const mock = mockRenderer()
		Object.assign(output, { canvas: document.createElement("canvas"), renderer: mock.renderer })

		const scan = () => {
			const all = mock.allInstances()
			const forks = all.filter((item) => item[12] === KIND_FORK)
			const stems = all.filter(
				(item) => item[12] === KIND_CAPSULE && item[0] === item[2] && item[0] !== 0
			)
			const leaves = all.filter((item) => item[12] === KIND_LEAF)
			const trunk = all.find(
				(item) => item[12] === KIND_CAPSULE && item[0] === 0 && item[2] === 0
			)
			return { forks, stems, leaves, trunk }
		}

		output.noteOn(60, 30)
		output.noteOn(67, 127)
		now = 2
		;(output as any).draw(now)
		expect(scan().leaves).toHaveLength(0)
		expect(scan().stems).toHaveLength(2)

		output.allNotesOff()
		now = 3
		;(output as any).draw(now)
		const { stems, leaves, trunk } = scan()
		expect(stems).toHaveLength(2)
		expect(leaves).toHaveLength(2)
		// Velocity 127 branch has a wider stem radius (index 6) and wider leaf (index 6) than velocity 30.
		expect(stems[1][6]).toBeGreaterThan(stems[0][6])
		expect(leaves[1][6]).toBeGreaterThan(leaves[0][6])
		for (let i = 0; i < 2; i++) {
			// Each leaf sits on the tip of its stem, in the colour of its note.
			expect(leaves[i].slice(0, 2)).toEqual(stems[i].slice(2, 4))
			expect(leaves[i].slice(8, 11)).toEqual(stems[i].slice(8, 11))
		}
		const trunkEnd = trunk![3]
		const stemTops = stems.map((stem) => stem[3])
		now = 4
		;(output as any).draw(now)
		expect(scan().trunk![3]).toBeGreaterThan(trunkEnd)
		expect(scan().stems.map((stem) => stem[3])).toEqual(stemTops)
		output.destroy()
	})

	it("routes channel-aware commands and ignores input after disconnect", async () => {
		let now = 0
		const output = new OutputSongTree({ now: () => now })
		output.sendCommand(musicalCommand({ type: NOTE_ON, number: 60, velocity: 100, channel: 2 }))
		now = 1
		output.sendCommand(musicalCommand({ type: NOTE_OFF, number: 60, velocity: 0, channel: 1 }))
		expect(output.model.held.size).toBe(1)
		await output.disconnect()
		expect(output.model.branches[0].end).toBe(1)
		output.noteOn(62, 100)
		expect(output.model.branches.length).toBe(1)
		output.destroy()
	})

	it("maps scheduled transport beats to animation time rather than callback time", () => {
		const output = new OutputSongTree({ now: () => 10, audioContext: { currentTime: 2 } })
		output.onClockTick({ step: 5, bpm: 120, triggerAt: 2.2, stepDuration: 0.125 })
		expect((output as any).beatAnchor).toBeCloseTo(10.075)
		expect((output as any).beatPeriod).toBe(0.5)
		output.destroy()
	})

	it("falls back to a fresh Canvas context after GPU adapter rejection", async () => {
		vi.stubGlobal("navigator", {
			gpu: { requestAdapter: vi.fn().mockRejectedValue(new Error("Unavailable")) }
		})
		const context = { setTransform: vi.fn(), fillRect: vi.fn() }
		const canvases: any[] = []
		const result = await createTreeRenderer(() => {
			const canvas = {
				getContext: vi.fn((type: string) => (type === "2d" ? context : null)),
				width: 480,
				height: 420
			}
			canvases.push(canvas)
			return canvas as unknown as HTMLCanvasElement
		})
		expect(result.renderer.backend).toBe("Canvas")
		expect(canvases).toHaveLength(3)
		result.renderer.draw(
			{ width: 480, height: 420, cameraX: 0, cameraY: 0, scale: 1, flash: 0 },
			new Float32Array(16),
			0,
			new Float32Array(16),
			0
		)
		expect(context.fillRect).toHaveBeenCalledWith(0, 0, 480, 420)
		result.renderer.destroy()
		vi.unstubAllGlobals()
	})
})