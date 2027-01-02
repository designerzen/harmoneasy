// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
	COMMERCIAL_MODES,
	FerrofluidSimulation,
	SATURATION_MAGNETIZATION,
	computeStabilityThresholds,
	dispersionRelationSquared,
	ferrofluidMagnetization,
	langevin,
	langevinIntegral
} from "../source/libs/ferrofluid/ferrofluid-physics"
import { unprojectCanvasToVessel } from "../source/libs/ferrofluid/ferrofluid-renderer"
import OutputFerrofluid, {
	extractSpectrumFeatures
} from "../source/libs/ferrofluid/output-ferrofluid"
import { OUTPUT_DEFINITIONS } from "../../../packages/audiobus/io/output-definitions"
import { createOutputById } from "../../../packages/audiobus/io/output-factory"
import { OUTPUT_GUIDANCE } from "../source/components/graph/device-card"
import { elementIcon } from "../source/components/graph/element-icons"

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	document.body.replaceChildren()
})

describe("ferrofluid physics equations", () => {
	it("computes Cowley-Rosensweig thresholds and capillary-gravity-magnetic dispersion", () => {
		const base = { surfaceTension: 0.022, susceptibility: 2.2, gravity: 9.81 }
		const thresholds = computeStabilityThresholds(base)
		// Critical wavelength λc = 2π sqrt(σ / (Δρ g)) should lie in realistic mm range for aqueous ferrofluid.
		expect(thresholds.criticalWavelength).toBeGreaterThan(0.015)
		expect(thresholds.criticalWavelength).toBeLessThan(0.03)
		expect(thresholds.criticalFluxB).toBeGreaterThan(0.001)
		expect(thresholds.criticalFluxB).toBeLessThan(0.01)

		// Raising surface tension increases critical wavelength and critical magnetic field.
		const stiff = computeStabilityThresholds({ ...base, surfaceTension: 0.044 })
		expect(stiff.criticalWavelength).toBeGreaterThan(thresholds.criticalWavelength)
		expect(stiff.criticalFieldH).toBeGreaterThan(thresholds.criticalFieldH)

		// Below H_c, dispersion ω^2(k_c, H) > 0 (stable flat surface); above H_c, ω^2 < 0 (Rosensweig instability).
		const subcritical = dispersionRelationSquared(
			thresholds.criticalWavenumber,
			thresholds.criticalFieldH * 0.6,
			base
		)
		const supercritical = dispersionRelationSquared(
			thresholds.criticalWavenumber,
			thresholds.criticalFieldH * 1.6,
			base
		)
		expect(subcritical).toBeGreaterThan(0)
		expect(supercritical).toBeLessThan(0)
	})

	it("follows Langevin superparamagnetic saturation and exact integral potential", () => {
		const chi = 2.4
		// Linear regime M(H) ≈ χ H for small fields.
		const smallH = 25
		expect(ferrofluidMagnetization(smallH, chi)).toBeCloseTo(chi * smallH, 0)
		// Saturation regime approaches M_s monotonically without exceeding it.
		const hugeH = 5e5
		const mHuge = ferrofluidMagnetization(hugeH, chi)
		expect(mHuge).toBeGreaterThan(SATURATION_MAGNETIZATION * 0.95)
		expect(mHuge).toBeLessThan(SATURATION_MAGNETIZATION)

		// Verify d/dx langevinIntegral(x) == langevin(x) numerically.
		for (const x of [0.0005, 0.4, 2.5, 12]) {
			const h = 1e-4
			const deriv = (langevinIntegral(x + h) - langevinIntegral(x - h)) / (2 * h)
			expect(deriv).toBeCloseTo(langevin(x), 4)
		}
	})

	it("grows bounded Rosensweig spikes on bass energy, conserves volume, and reacts to multi-touch", () => {
		const sim = new FerrofluidSimulation(48, { mode: "vanderwaals", magneticDrive: 1.5 })
		const totalMass = () => sim.mass.reduce((acc, v) => acc + v, 0)
		const initialVolume = totalMass()

		// Drive strong bass spectrum to push H > H_c and trigger Rosensweig instability.
		const bassSpectrum = {
			bands: [0.95, 0.9, 0.4, 0.2, 0.1, 0.08, 0.05, 0.03],
			energy: 0.72,
			transient: 0.85,
			centroid: 0.18
		}
		for (let i = 0; i < 45; i++) {
			sim.step(1 / 60, bassSpectrum)
		}

		let maxSpike = 0
		for (let i = 0; i < sim.spike.length; i++) {
			expect(Number.isFinite(sim.spike[i])).toBe(true)
			expect(Number.isFinite(sim.surface[i])).toBe(true)
			if (sim.spike[i] > maxSpike) {
				maxSpike = sim.spike[i]
			}
		}
		expect(maxSpike).toBeGreaterThan(0.15)
		// Sealed glass vessel conserves ferrofluid volume within tight tolerance.
		expect(totalMass()).toBeGreaterThan(initialVolume * 0.85)
		expect(totalMass()).toBeLessThan(initialVolume * 1.15)

		// Poking injects downward center impulse and ripples into waveVel.
		const center = Math.floor(sim.size / 2) * sim.size + Math.floor(sim.size / 2)
		const beforeVel = sim.waveVel[center]
		sim.poke(0, 0, 1.2)
		expect(sim.waveVel[center]).toBeLessThan(beforeVel - 1)

		// Multi-touch Magnet Wand pulls fluid mounds toward two opposite fingers.
		const splitSim = new FerrofluidSimulation(48, {
			mode: "venom",
			idleActivity: 0,
			magneticDrive: 1.2
		})
		const silent = { bands: [0, 0, 0, 0, 0, 0, 0, 0], energy: 0, transient: 0, centroid: 0.35 }
		const fingers = [
			{
				id: 1,
				x: -0.55,
				y: 0,
				vx: 0,
				vy: 0,
				pressure: 1,
				tool: "magnet" as const,
				active: true
			},
			{
				id: 2,
				x: 0.55,
				y: 0,
				vx: 0,
				vy: 0,
				pressure: 1,
				tool: "magnet" as const,
				active: true
			}
		]
		const leftIdx =
			Math.floor(splitSim.size / 2) * splitSim.size + Math.round(splitSim.size * 0.22)
		const rightIdx =
			Math.floor(splitSim.size / 2) * splitSim.size + Math.round(splitSim.size * 0.78)
		const leftBefore = splitSim.mass[leftIdx]
		const rightBefore = splitSim.mass[rightIdx]
		for (let i = 0; i < 40; i++) {
			splitSim.step(1 / 60, silent, fingers)
		}
		expect(splitSim.mass[leftIdx]).toBeGreaterThan(leftBefore)
		expect(splitSim.mass[rightIdx]).toBeGreaterThan(rightBefore)
	})

	it("separates bass and treble FFT bins cleanly in extractSpectrumFeatures", () => {
		const bins = new Uint8Array(512)
		// Sub-bass / bass bins (~46 Hz and ~93 Hz at 48 kHz / 1024 FFT).
		bins[1] = 240
		bins[2] = 220
		const bass = extractSpectrumFeatures(bins, 48000, 0)
		expect(bass.features.bands[0]).toBeGreaterThan(0.5)
		expect(bass.features.bands[7]).toBe(0)
		expect(bass.features.centroid).toBeLessThan(0.25)
		expect(bass.features.transient).toBeGreaterThan(0.4)

		bins.fill(0)
		// High-frequency brilliance / air bins (~11 kHz).
		for (let i = 220; i <= 260; i++) {
			bins[i] = 230
		}
		const treble = extractSpectrumFeatures(bins, 48000, bass.nextBassEnergy)
		expect(treble.features.bands[7]).toBeGreaterThan(0.5)
		expect(treble.features.centroid).toBeGreaterThan(0.75)
	})

	it("unprojects 3D canvas coordinates accurately onto the vessel plane", () => {
		const center = unprojectCanvasToVessel(0.5, 0.5, 600, 600, 0.44)
		expect(Math.abs(center.x)).toBeLessThan(0.05)
		expect(Math.abs(center.y)).toBeLessThan(0.15)

		const right = unprojectCanvasToVessel(0.75, 0.5, 600, 600, 0.44)
		const left = unprojectCanvasToVessel(0.25, 0.5, 600, 600, 0.44)
		expect(right.x).toBeGreaterThan(0.2)
		expect(left.x).toBeLessThan(-0.2)

		const top = unprojectCanvasToVessel(0.5, 0.25, 600, 600, 0.44)
		const bottom = unprojectCanvasToVessel(0.5, 0.75, 600, 600, 0.44)
		expect(top.y).toBeGreaterThan(bottom.y)
	})
})

describe("OutputFerrofluid device integration", () => {
	it("registers metadata, icon, guidance, and creates via output factory", async () => {
		expect(OUTPUT_DEFINITIONS.ferrofluid).toMatchObject({
			id: "ferrofluid",
			type: "visual",
			subtype: "visualiser",
			defaultDisplay: "tab"
		})
		expect(OUTPUT_GUIDANCE.ferrofluid.requirements).toBeTruthy()
		expect(elementIcon("output", "ferrofluid")).toContain("visualizer")

		const analyser = {
			fftSize: 0,
			smoothingTimeConstant: 0,
			frequencyBinCount: 512,
			getByteFrequencyData: vi.fn(),
			disconnect: vi.fn()
		}
		const mixer = { connect: vi.fn(), disconnect: vi.fn() } as unknown as GainNode
		const audioContext = {
			sampleRate: 48000,
			createAnalyser: () => analyser
		} as unknown as AudioContext

		const output = (await createOutputById("ferrofluid", {
			mixer,
			audioContext,
			preferCanvas2D: true,
			gridSize: 40
		})) as OutputFerrofluid
		expect(output.name).toBe("Ferrofluid")
		expect(mixer.connect).toHaveBeenCalledWith(analyser)
		await output.disconnect()
		expect(analyser.disconnect).toHaveBeenCalled()
	})

	it("handles multi-touch poking, right-click magnet wand, commercial presets, and settings UI", async () => {
		const fakeCtx = {
			fillStyle: "",
			strokeStyle: "",
			lineWidth: 1,
			fillRect: vi.fn(),
			createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
			beginPath: vi.fn(),
			arc: vi.fn(),
			fill: vi.fn(),
			stroke: vi.fn(),
			save: vi.fn(),
			restore: vi.fn(),
			clip: vi.fn(),
			drawImage: vi.fn(),
			createImageData: vi.fn((w: number, h: number) => ({
				width: w,
				height: h,
				data: new Uint8ClampedArray(w * h * 4)
			})),
			putImageData: vi.fn()
		}
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((kind: string) =>
			kind === "2d" ? (fakeCtx as unknown as CanvasRenderingContext2D) : null
		)
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			}
		)

		let clock = 1
		const output = new OutputFerrofluid({
			gridSize: 40,
			preferCanvas2D: true,
			now: () => clock
		})
		const gui = await output.createGui()
		document.body.append(gui)
		const canvas = gui.querySelector<HTMLCanvasElement>(".audiobus-ferrofluid-canvas")!
		expect(canvas).toBeTruthy()
		vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
			left: 0,
			top: 0,
			width: 400,
			height: 300
		} as DOMRect)

		// Simultaneous two-finger multi-touch poke + right-click magnet wand.
		canvas.dispatchEvent(
			new PointerEvent("pointerdown", {
				pointerId: 10,
				clientX: 160,
				clientY: 150,
				button: 0,
				pointerType: "touch",
				pressure: 0.9
			})
		)
		canvas.dispatchEvent(
			new PointerEvent("pointerdown", {
				pointerId: 11,
				clientX: 250,
				clientY: 140,
				button: 0,
				pointerType: "touch",
				pressure: 0.8
			})
		)
		expect(output.activePointerCount).toBe(2)

		clock += 0.016
		canvas.dispatchEvent(
			new PointerEvent("pointermove", {
				pointerId: 10,
				clientX: 190,
				clientY: 130,
				pointerType: "touch"
			})
		)
		output.stepAndRender(1 / 60)

		canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 10, pointerType: "touch" }))
		canvas.dispatchEvent(
			new PointerEvent("pointercancel", { pointerId: 11, pointerType: "touch" })
		)
		expect(output.activePointerCount).toBe(0)

		// Keyboard shortcuts switch commercial modes & tools.
		for (const [key, expectedMode] of [
			["2", "vanderwaals"],
			["3", "ferroflow"],
			["4", "spectral-ring"],
			["1", "venom"]
		] as const) {
			canvas.dispatchEvent(new KeyboardEvent("keydown", { key }))
			expect(output.options.mode).toBe(expectedMode)
		}
		canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "m" }))
		expect(output.options.tool).toBe("magnet")
		expect(canvas.dataset.tool).toBe("magnet")

		// Settings dialog uses accessible-gadgets sliders, never hand-rolled <select>.
		expect(output.settingsMenuLabel).toBe("Ferrofluid physics…")
		const settings = output.createSettingsGui()
		expect(settings.querySelectorAll("ag-slider").length).toBeGreaterThanOrEqual(8)
		expect(settings.querySelectorAll("select").length).toBe(0)
		expect(COMMERCIAL_MODES).toHaveLength(4)

		// Recreate lifecycle cleans up cleanly.
		await output.destroyGui()
		expect(output.activePointerCount).toBe(0)
		const recreated = await output.createGui()
		expect(recreated.querySelector("canvas")).toBeTruthy()
		await output.destroyGui()
	})
})