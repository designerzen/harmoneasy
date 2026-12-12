import { describe, expect, it } from "vitest"
import {
	matchAudience,
	missingDevices,
	PRESET_ACCESS,
	PRESET_DEVICES,
	type PresetAudience
} from "../source/services/preset-audience"

describe("preset audience device checks", () => {
	it("treats the screen as available and optional devices as optional", () => {
		expect(missingDevices(undefined)).toEqual([])
		expect(missingDevices({ requires: ["screen"], worksWith: ["midi"] })).toEqual([])
		expect(missingDevices({ requires: ["midi", "microphone"] }, ["midi"])).toEqual([
			"microphone"
		])
	})

	it("returns each missing device once, in requirement order", () => {
		expect(missingDevices({ requires: ["midi", "midi", "gamepad"] })).toEqual([
			"midi",
			"gamepad"
		])
		expect(missingDevices({ requires: ["midi", "gamepad"] }, ["midi", "gamepad"])).toEqual([])
	})
})

describe("preset audience ranking", () => {
	it("allows older presets with no metadata", () => {
		expect(matchAudience(undefined, {})).toEqual({ score: 0, missing: [] })
	})

	it("prefers an inclusive player range, matching age and access needs", () => {
		const audience: PresetAudience = {
			players: { min: 2, max: 4 },
			ages: ["child"],
			access: ["limited-reach"]
		}
		const score = (players: number, age: "child" | "adult", access: PresetAudience["access"]) =>
			matchAudience(audience, { players, age, access }).score
		// Built for a group (min > 1), so it earns extra for a group that fits.
		expect(score(2, "child", ["limited-reach"])).toBe(85)
		expect(score(4, "child", ["limited-reach"])).toBe(85)
		expect(score(1, "adult", ["blind"])).toBe(-35)
		expect(score(5, "child", [])).toBeLessThan(score(4, "child", []))
	})

	it("only penalises player counts below the minimum or far above the maximum", () => {
		const shared: PresetAudience = { players: { min: 1, max: 2 } }
		const solo: PresetAudience = { players: { min: 1, max: 1 } }
		const group: PresetAudience = { players: { min: 2, max: 8 } }
		const score = (audience: PresetAudience, players: number) =>
			matchAudience(audience, { players }).score
		expect(score(shared, 2)).toBe(30)
		expect(score(solo, 2)).toBe(0)
		expect(score(solo, 3)).toBe(0)
		expect(score(shared, 4)).toBe(0)
		expect(score(shared, 12)).toBe(-20)
		expect(score(group, 1)).toBe(-20)
		expect(score(group, 4)).toBe(40)
		expect(score(group, 4)).toBeGreaterThan(score(shared, 4))
		expect(score(shared, 1)).toBe(score(solo, 1))
	})

	it("rewards connected useful devices and featured presets", () => {
		const audience: PresetAudience = {
			requires: ["midi"],
			worksWith: ["gamepad"],
			featured: true
		}
		expect(matchAudience(audience, { devices: ["midi", "gamepad"] })).toEqual({
			score: 18,
			missing: []
		})
		expect(matchAudience({ worksWith: ["screen"] }, {}).score).toBe(5)
	})

	it("does not count repeated devices or access needs more than once", () => {
		const audience: PresetAudience = {
			requires: ["midi"],
			worksWith: ["gamepad"],
			access: ["blind"]
		}
		const query = { devices: ["midi", "gamepad"] as const, access: ["blind"] as const }
		const once = matchAudience(audience, {
			devices: [...query.devices],
			access: [...query.access]
		})
		const repeated = matchAudience(
			{ ...audience, requires: ["midi", "midi"], worksWith: ["gamepad", "gamepad"] },
			{ devices: [...query.devices], access: ["blind", "blind"] }
		)
		expect(repeated).toEqual(once)
	})

	it("favours simple presets for young children and cognitive access needs", () => {
		for (const query of [{ age: "young-child" as const }, { access: ["cognitive" as const] }]) {
			const easy = matchAudience({ difficulty: 1 }, query).score
			expect(matchAudience({ difficulty: 3 }, query).score).toBe(easy - 16)
		}
		expect(matchAudience({ difficulty: 3 }, { age: "adult" }).score).toBe(0)
	})

	it("ranks unavailable hardware below even a poor playable match", () => {
		const query = {
			players: 2,
			age: "young-child" as const,
			access: [...PRESET_ACCESS],
			devices: [...PRESET_DEVICES].filter((device) => device !== "midi")
		}
		const unavailable = matchAudience(
			{
				requires: ["midi"],
				worksWith: [...PRESET_DEVICES],
				players: { min: 1, max: 4 },
				ages: ["young-child"],
				access: [...PRESET_ACCESS],
				difficulty: 1,
				featured: true
			},
			query
		)
		const playable = matchAudience(
			{ players: { min: 1, max: 1 }, ages: ["adult"], difficulty: 3 },
			query
		)
		expect(unavailable.missing).toEqual(["midi"])
		expect(unavailable.score).toBeLessThan(playable.score)
	})
})