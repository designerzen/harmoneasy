import previews from "./device-previews.json"
import { EVENT_ERROR } from "audiobus/events/event-constants"

export function appendDevicePreview(
	kind: "input" | "output" | "instrument" | "transformer",
	id: string,
	icon: HTMLElement
) {
	const images: Record<string, string> = previews
	const preview =
		images[`${kind}:${id}`] ?? (kind === "output" ? images[`instrument:${id}`] : undefined)
	if (!preview) {
		return
	}
	const image = document.createElement("img")
	image.className = "device-choice-preview"
	image.src = `${import.meta.env.BASE_URL}${preview.replace(/^\//, "")}`
	image.alt = ""
	image.loading = "lazy"
	icon.hidden = true
	image.addEventListener(
		EVENT_ERROR,
		() => {
			image.remove()
			icon.hidden = false
		},
		{ once: true }
	)
	icon.after(image)
}