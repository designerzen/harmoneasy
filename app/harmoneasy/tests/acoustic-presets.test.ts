// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import IOChainManager from "audiobus/io/IO-chain-manager"
import { createPresetTransformers } from "../../../packages/audiobus/io/transformer-presets"
import { EFFECT_REGISTRY } from "../../../packages/audiobus/effects/effect-registry"
import { IMPULSE_RESPONSE_PRESETS } from "../../../packages/audiobus/effects/impulse-response-presets"
import { NOTE_ON, NOTE_OFF } from "../../../packages/audiobus/commands/commands"
import { createAudioCommand } from "../../../packages/audiobus/commands/audio-command-factory"
import { PUBLISHED_PRESETS } from "../source/services/preset-files"
import { presetWorkspace } from "../source/services/preset-page"
import { presetSetup } from "../source/components/graph/preset-catalogue"

const acoustic = PUBLISHED_PRESETS.filter((entry) => entry.route.startsWith("presets/acoustic/"))

const EXPECTED_OUTPUTS = [
	"bell-tree",
	"electric-piano",
	"flutes",
	"hand-percussion",
	"harp",
	"kalimba",
	"mallets",
	"piano",
	"reeds",
	"vibraphone",
	"world-strings"
]

afterEach(() => {
	vi.unstubAllGlobals()
	document.body.replaceChildren()
})

it("covers every Pajupilli physical modelling instrument with valid effects and panels", () => {
	expect(acoustic).toHaveLength(14)
	const covered = new Set<string>()
	for (const { page, preset } of acoustic) {
		expect(page.catalogue?.kind).toBe("workspace")
		expect(preset.category).toBe("Acoustic instruments")
		const setup = presetSetup(preset)
		const chain = setup.chains[0]
		expect(chain.steps.length).toBe(page.catalogue?.stepSummaries?.length ?? 0)
		for (const surface of chain.options.controlSurfaces ?? []) {
			for (const id of surface.panels ?? []) {
				expect([...chain.inputs, ...chain.outputs]).toContain(id)
			}
		}
		for (const { id, definition } of setup.devices) {
			if (id === "voice" && definition.type) {
				covered.add(definition.type)
			}
			if (definition.type === "impulse-response") {
				expect(
					IMPULSE_RESPONSE_PRESETS.some((p) => p.id === definition.options?.preset)
				).toBe(true)
			}
			if (!definition.type?.startsWith("effect:")) {
				continue
			}
			const effect = EFFECT_REGISTRY.find((e) => `effect:${e.id}` === definition.type)!
			expect(effect).toBeDefined()
			for (const [paramId, value] of Object.entries(definition.options ?? {})) {
				if (paramId === "mix") {
					expect(effect.mix).not.toBe(false)
					expect(value).toBeGreaterThanOrEqual(0)
					expect(value).toBeLessThanOrEqual(1)
					continue
				}
				const parameter = effect.parameters.find((p) => p.id === paramId)!
				expect(parameter, `${preset.name}: ${paramId}`).toBeDefined()
				if (parameter.choices) {
					expect(parameter.choices.map((c) => c.value)).toContain(value)
				} else {
					expect(value).toBeGreaterThanOrEqual(parameter.min ?? -Infinity)
					expect(value).toBeLessThanOrEqual(parameter.max ?? Infinity)
				}
			}
		}
	}
	expect([...covered].sort()).toEqual(EXPECTED_OUTPUTS)
})

it.each(acoustic)(
	"restores $route cleanly and runs its pipeline without invalid notes",
	async ({ page, preset }) => {
		vi.stubGlobal("AudioWorkletNode", class {})
		vi.stubGlobal("AudioContext", class {})
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({
				ok: true,
				arrayBuffer: async () => new ArrayBuffer(64)
			}))
		)
		const param = (value = 0) => ({
			value,
			cancelScheduledValues: vi.fn(),
			linearRampToValueAtTime: vi.fn(),
			setValueAtTime: vi.fn(),
			setTargetAtTime: vi.fn()
		})
		const node = () => ({
			gain: param(1),
			delayTime: param(0),
			frequency: param(1000),
			Q: param(1),
			type: "lowpass",
			buffer: null,
			normalize: true,
			connect: vi.fn((target?: unknown) => target),
			disconnect: vi.fn()
		})
		const context = {
			currentTime: 0,
			sampleRate: 48000,
			state: "running",
			destination: node(),
			audioWorklet: { addModule: vi.fn(async () => {}) },
			createGain: node,
			createDelay: node,
			createBiquadFilter: node,
			createConvolver: node,
			createBuffer: () => ({ getChannelData: () => new Float32Array(256) }),
			decodeAudioData: vi.fn(async () => ({
				numberOfChannels: 2,
				length: 256,
				sampleRate: 48000,
				getChannelData: () => new Float32Array(256)
			}))
		} as unknown as AudioContext
		const manager = new IOChainManager({
			timer: { now: 0, BPM: page.clock.bpm } as any,
			outputMixer: context.createGain(),
			audioContext: context,
			externalDevices: {
				ui: {
					uuid: "ui",
					name: "UI",
					isConnected: true,
					noteOn() {},
					noteOff() {},
					allNotesOff() {}
				}
			}
		})
		try {
			await manager.restoreWorkspace(presetWorkspace(page))
			expect(manager.restoreWarnings).toEqual([])
			const voice = manager.devices.find((d) => d.id === "voice")!.device as {
				options: Record<string, unknown>
			}
			const expectedOptions = page.workspace.devices.find((d: any) => d.id === "voice")
				.definition.options
			expect(voice.options).toMatchObject(expectedOptions)

			const transformers = createPresetTransformers(preset)
			const process = (input: ReturnType<typeof createAudioCommand>[], now: number) => {
				const timer = {
					BPM: page.clock.bpm,
					bpm: page.clock.bpm,
					now,
					divisions: 24
				} as any
				return transformers.reduce(
					(events, transformer) => [
						...transformer.transform(events, timer),
						...(transformer.tick?.(now, timer) ?? [])
					],
					input
				)
			}
			const events = [
				...process([createAudioCommand(NOTE_ON, 60, 1)], 1),
				...process([createAudioCommand(NOTE_OFF, 60, 1.5)], 1.5)
			]
			for (let tick = 1; tick <= 96; tick++) {
				events.push(...process([], 1.5 + tick / 24))
			}
			expect(events.some((event) => event.type === NOTE_ON)).toBe(true)
			expect(events.some((event) => event.type === NOTE_OFF)).toBe(true)
			for (const event of events.filter(
				(event) => event.type === NOTE_ON || event.type === NOTE_OFF
			)) {
				expect(Number.isFinite(event.number)).toBe(true)
				expect(event.number).toBeGreaterThanOrEqual(0)
				expect(event.number).toBeLessThanOrEqual(127)
			}
		} finally {
			manager.destroy()
		}
	}
)