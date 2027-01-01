// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import { loadTheremid } from "../../../packages/audiobus/ui/load-theremid"

afterEach(() => {
	vi.restoreAllMocks()
})

it("points Theremid's camera tracking at the app's own MediaPipe files", async () => {
	let source: Blob | undefined
	vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
		source = blob as Blob
		return "blob:vision"
	})
	const { CAMERA_ASSETS } = await loadTheremid()
	expect(CAMERA_ASSETS.module).toBe("blob:vision")
	expect(CAMERA_ASSETS.model).toMatch(/hand-landmarker\.task$/)
	const code = await source!.text()
	expect(code).toContain("vision_wasm_internal.wasm")
	expect(CAMERA_ASSETS.model + code).not.toMatch(/jsdelivr|googleapis/)
})