import { INPUT_EVENT } from "audiobus/events/event-constants"
import type { IAudioCommand } from "audiobus/commands/audio-command-interface"
import { gadgetSelect } from "audiobus/io/device-controls"
import { announceLive } from "../../libs/dialog-utils"
import { element, button } from "./dom"

/** How often the composer is advanced while it plays, in milliseconds */
const TICK = 25
/** Remembered across trials so a chosen style carries on to the next device */
let lastGenre = "pop"

const genreName = (genre: string) =>
	genre === "dnb"
		? "Drum and bass"
		: genre.charAt(0).toUpperCase() + genre.slice(1).replaceAll("-", " ")

/**
 * Procedural music from the Composer input, to hear a trial with something
 * fuller than single notes. It keeps its own clock, so it plays whether or not
 * the transport is running, and hands each note to `play`.
 */
export function createAuditionComposer({
	name,
	bpm,
	play
}: {
	/** What is being tried, for labels */
	name: string
	bpm: () => number
	play: (command: IAudioCommand) => void
}) {
	const host = element("div", "audition-composer")
	host.setAttribute("role", "group")
	host.setAttribute("aria-label", "Composer")
	const toggle = button(
		"Play composer",
		() => void (composer ? stop() : start()),
		"audition-compose"
	)
	toggle.setAttribute("aria-pressed", "false")
	toggle.title = `Play procedural music through ${name}`
	host.append(toggle)

	let composer: any
	let loop: ReturnType<typeof setInterval> | undefined
	let starting: Promise<void> | undefined
	let destroyed = false
	const modules = Promise.all([
		import("audiobus/io/inputs/input-composer"),
		import("audiobus-input-composer")
	])

	const pressed = (on: boolean) => {
		toggle.textContent = on ? "Stop composer" : "Play composer"
		toggle.setAttribute("aria-pressed", String(on))
	}
	async function start() {
		if (starting || destroyed) {
			return
		}
		starting = (async () => {
			try {
				const [{ default: InputComposer }] = await modules
				if (destroyed) {
					return
				}
				const next = new InputComposer({
					getBpm: bpm,
					composer: { genre: lastGenre }
				})
				next.addEventListener(INPUT_EVENT, (event: Event) => {
					const command = (event as Event & { command?: IAudioCommand }).command
					if (command) {
						play(command)
					}
				})
				composer = next
				next.startClock()
				next.updateTime(performance.now() / 1000)
				loop = setInterval(() => next.updateTime(performance.now() / 1000), TICK)
				pressed(true)
			} catch (error) {
				announceLive(`Could not start the composer: ${String(error)}`, "assertive")
			}
		})()
		await starting
		starting = undefined
	}
	function stop() {
		clearInterval(loop)
		loop = undefined
		const current = composer
		composer = undefined
		// Stopping releases every held note through `play` before the composer goes.
		current?.stopClock()
		current?.destroy()
		pressed(false)
	}

	void modules
		.then(([, { GENRES }]) => {
			if (destroyed) {
				return
			}
			const genre = gadgetSelect(
				"Style",
				GENRES.map((value: string) => ({ name: genreName(value), value })),
				lastGenre,
				(value) => {
					lastGenre = value
					if (composer) {
						// A new style starts a fresh piece.
						stop()
						void start()
					}
				}
			)
			genre.host.classList.add("audition-genre")
			host.append(genre.host)
		})
		.catch((error) => console.debug("Composer styles unavailable", error))

	return {
		element: host,
		/** Resolves once the composer modules have loaded (or failed to) */
		ready: () => modules.then(() => starting).catch(() => {}),
		start,
		stop,
		destroy() {
			destroyed = true
			stop()
		}
	}
}