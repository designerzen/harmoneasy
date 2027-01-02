import { registerFaustOutputs } from "./libs/faust-outputs"
import { setControlRenderer } from "audiobus/io/component-ui"
import { registerOutput } from "audiobus/io/output-factory"
import { registerInstrument } from "audiobus/instruments/instrument-types"
import { createDomGui } from "control-surface/dom"
import { aquariumDefinition, aquariumOutput } from "audiobus-output-aquarium"
import { chimeraOutput } from "audiobus-output-chimera"
import { choirOutput } from "audiobus-output-choir"
import { ferrofluidDefinition, ferrofluidOutput } from "audiobus-output-ferro"
import { pinkTromboneOutput } from "audiobus-output-pink-trombone"
import { voiceWorkshopOutput } from "audiobus-output-voice-workshop"
import { openDAWInstruments, type OpenDAWVaporisateur } from "audiobus-output-opendaw-vaporisateur"
import { klattschOutput } from "./libs/klattsch-output"
import { lyricsOutput } from "./libs/lyrics-output"
import { registerXrDaw } from "./libs/xr-daw"

async function samplerPanel(device: OpenDAWVaporisateur) {
	const { devicePanel, gadgetFile } = await import("audiobus/io/device-controls")
	const panel = devicePanel()
	const font = device.key === "Soundfont"
	const status = document.createElement("span")
	status.role = "status"
	const label = () =>
		device.fileName ? device.fileName + " (this session only)" : "Starter patch"
	status.textContent = label()
	let request = 0
	const picker = gadgetFile(
		font ? "Load SoundFont" : "Load sample",
		font ? ".sf2,.sf3" : "audio/*",
		async ([file]) => {
			const current = ++request
			status.textContent = "Loading " + file.name
			try {
				await device.loadFile(file)
				if (current === request) {
					status.textContent = label()
				}
			} catch {
				if (current === request) {
					status.textContent =
						"Could not load " + file.name + ". Still playing " + label()
				}
			}
		}
	)
	panel.append(picker.host, status)
	return panel
}

/** Supply audiobus with what it leaves to the host: a control renderer and optional engines. */
export function configureAudiobus(): void {
	setControlRenderer(createDomGui)
	registerXrDaw()
	registerFaustOutputs()
	registerOutput(pinkTromboneOutput)
	registerOutput(voiceWorkshopOutput)
	registerOutput(chimeraOutput)
	registerOutput(choirOutput)
	registerOutput({
		...aquariumOutput,
		// The package declares its definition read-only; the registry wants mutable lists.
		definition: {
			...aquariumDefinition,
			attribution: {
				...aquariumDefinition.attribution,
				licenseUrls: [...aquariumDefinition.attribution.licenseUrls]
			}
		}
	})
	registerOutput({
		...ferrofluidOutput,
		definition: {
			...ferrofluidDefinition,
			attribution: {
				...ferrofluidDefinition.attribution,
				licenseUrls: [...ferrofluidDefinition.attribution.licenseUrls]
			}
		}
	})
	registerOutput(klattschOutput)
	registerOutput(lyricsOutput)
	for (const instrument of openDAWInstruments) {
		registerInstrument({
			...instrument,
			async create(context, options) {
				const device = await instrument.create(context, options)
				if (instrument.category === "sampling") {
					Object.assign(device, { createGui: () => samplerPanel(device) })
				}
				return device
			},
			requires: ["audioWorklet", "webAssembly", "workers", "sharedMemory"]
		})
	}
}