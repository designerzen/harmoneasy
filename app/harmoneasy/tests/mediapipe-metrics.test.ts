import { readFileSync } from "node:fs"
import { expect, it } from "vitest"

it.each(["audiobus", "photosynth"])("%s uses a MediaPipe that sends Google no metrics", (name) => {
	const bundle = new URL(
		`../../../packages/${name}/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs`,
		import.meta.url
	)
	expect(readFileSync(bundle, "utf8")).not.toMatch(/https:\/\/[\w.-]*googleapis\.com/)
})