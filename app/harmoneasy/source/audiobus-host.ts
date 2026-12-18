import { setControlRenderer } from "audiobus/io/component-ui"
import { registerOutput } from "audiobus/io/output-factory"
import { registerInstrument } from "audiobus/instruments/instrument-types"
import { createDomGui } from "control-surface/dom"
import { aquariumDefinition, aquariumOutput } from "audiobus-output-aquarium"
import { chimeraOutput } from "audiobus-output-chimera"
import { pinkTromboneOutput } from "audiobus-output-pink-trombone"
import { voiceWorkshopOutput } from "audiobus-output-voice-workshop"
import { vaporisateurInstrument } from "audiobus-output-opendaw-vaporisateur"
import { klattschOutput } from "./libs/klattsch-output"
import { lyricsOutput } from "./libs/lyrics-output"
import { registerXrDaw } from "./libs/xr-daw"

/** Supply audiobus with what it leaves to the host: a control renderer and optional engines. */
export function configureAudiobus(): void {
	setControlRenderer(createDomGui)
	registerXrDaw()
	registerOutput(pinkTromboneOutput)
	registerOutput(voiceWorkshopOutput)
	registerOutput(chimeraOutput)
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
	registerOutput(klattschOutput)
	registerOutput(lyricsOutput)
	registerInstrument(vaporisateurInstrument)
}