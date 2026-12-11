import page from "../../presets/activities/blank.json"
import { presetPageSetup, type PresetPage } from "./preset-page"

/** Starting an empty workspace needs only this preset, not the whole catalogue. */
export function createEmptySetup() {
	return presetPageSetup(page as PresetPage, "blank")
}