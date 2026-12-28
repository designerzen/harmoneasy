import { afterEach, expect, it, vi } from "vitest"
import { warmUp } from "../source/services/start-warmup"

const idle = () => Promise.resolve()
afterEach(() => vi.restoreAllMocks())

it("runs one task at a time, in order", async () => {
	const log: string[] = []
	const task = (name: string) => async () => {
		log.push(`${name} begins`)
		await Promise.resolve()
		log.push(`${name} ends`)
	}
	await warmUp([task("picker"), task("graph")], () => false, idle)
	expect(log).toEqual(["picker begins", "picker ends", "graph begins", "graph ends"])
})

it("stops once the application is starting", async () => {
	let starting = false
	const graph = vi.fn(async () => {})
	await warmUp(
		[
			async () => {
				starting = true
			},
			graph
		],
		() => starting,
		idle
	)
	expect(graph).not.toHaveBeenCalled()
})

it("carries on after a failed task", async () => {
	vi.spyOn(console, "warn").mockImplementation(() => {})
	const graph = vi.fn(async () => {})
	await warmUp([() => Promise.reject(new Error("offline")), graph], () => false, idle)
	expect(graph).toHaveBeenCalledOnce()
})