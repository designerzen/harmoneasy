// @vitest-environment happy-dom
import { expect, it, vi } from "vitest"
import { defineDevice, deviceDefinition } from "audiobus/io/device-definition"
import { EVENT_CHANGE, EVENT_CONFIGURATION_CHANGED } from "audiobus/events/event-constants"
import { configureFaustPanel } from "../source/libs/faust-outputs"
import type { OutputFaust } from "../source/libs/faust-runtime"
import preset from "../presets/sound-explorations/faust-arcturus.json"

function voice(saved: unknown) {
	const output = Object.assign(new EventTarget(), {
		polyphony: 6,
		parameters: [
			{
				type: "hslider",
				label: "cutoff",
				address: "/arcturus/cutoff",
				min: 20,
				max: 20000,
				init: 8000
			}
		],
		setParameter: vi.fn()
	})
	configureFaustPanel(output as unknown as OutputFaust, saved)
	return defineDevice(output as unknown as OutputFaust, {
		factory: "output",
		type: "faust:arcturus"
	})
}

it("restores the starter sound and persists a slider edit through the AudioBUS device definition", async () => {
	const definition = preset.workspace.devices.find((item) => item.id === "synth")!.definition
	const output = voice(definition.options!.parameters)
	expect(output.setParameter).toHaveBeenCalledWith("/arcturus/cutoff", 2400)
	const changed = vi.fn()
	output.addEventListener(EVENT_CONFIGURATION_CHANGED, changed)
	const panel = await output.createGui()
	const input = panel.querySelector<HTMLInputElement>(".device-number-model")!
	expect(input.valueAsNumber).toBe(2400)
	input.value = "4200"
	input.dispatchEvent(new Event(EVENT_CHANGE))
	expect(changed).toHaveBeenCalledOnce()
	await output.destroyGui()
	const saved = JSON.parse(JSON.stringify(deviceDefinition(output)))
	expect(saved.options).toMatchObject({ polyphony: 6, parameters: { "/arcturus/cutoff": 4200 } })
	expect(voice(saved.options.parameters).setParameter).toHaveBeenCalledWith(
		"/arcturus/cutoff",
		4200
	)
})

it("ignores removed or invalid controls and clamps saved values to the current range", () => {
	const output = voice({ "/old": 1, "/arcturus/cutoff": 99999 })
	expect(output.setParameter).toHaveBeenCalledExactlyOnceWith("/arcturus/cutoff", 20000)
	expect(voice({ "/arcturus/cutoff": "loud" }).setParameter).not.toHaveBeenCalled()
})