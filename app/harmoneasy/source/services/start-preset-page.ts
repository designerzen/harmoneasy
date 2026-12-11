import { configurationSteps } from "audiobus/io/preset-library"
import type { PresetPage } from "./preset-page"

export function setStartPresetPage(root: HTMLElement, preset: PresetPage) {
	const host = root.querySelector<HTMLElement>(".start-presets-content")!
	const toggle = root.querySelector<HTMLButtonElement>("#show-start-presets")!
	const toggleLabel = toggle.querySelector<HTMLElement>("[data-start-presets-label]")!
	const song = preset.workspace.chains.some((chain: { transformers: string }) =>
		configurationSteps(chain.transformers).some((step) => step.type === "MIDI-File-Player")
	)
	root.setAttribute("aria-labelledby", "start-preset-name")
	root.dataset.startContext = song ? "song" : "preset"
	root.querySelector<HTMLElement>("#start-preset-label")!.textContent = song
		? "Ready to play"
		: "Ready to start"
	root.querySelector<HTMLElement>("#start-preset-context")!.hidden = false
	root.querySelector<HTMLElement>("#start-preset-name")!.textContent = preset.name
	root.querySelector<HTMLElement>("#start-preset-description")!.textContent = preset.description
	root.querySelector<HTMLElement>(".btn-continue-session span")!.textContent = song
		? "Start playing"
		: "Start this preset"
	root.querySelector<HTMLElement>("#start-wizard")!.hidden = song
	toggle.hidden = song
	for (const item of root.querySelectorAll<HTMLElement>(".start-footer > *")) {
		item.hidden = item.hasAttribute("data-start-song-back") ? !song : song
	}
	if (host.hidden) {
		toggleLabel.textContent = "Load another preset"
	}
}