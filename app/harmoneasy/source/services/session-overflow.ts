/**
 * When the session bar is too narrow for one row, its secondary buttons (Mixer, Metronome) move
 * into the "More" popover rather than wrapping onto a second row. The buttons move, not copies,
 * so their ids, listeners and state stay as they are.
 */
export function createSessionOverflow(root: Document = document): () => void {
	const bar = root.getElementById("midi-transport-control")
	const inline = root.getElementById("session-secondary")
	const more = root.getElementById("session-more")
	const panel = root.getElementById("session-more-panel")
	const anchor = root.getElementById("btn-tempo-settings")
	if (!bar || !inline || !more || !panel || !anchor || typeof ResizeObserver === "undefined") {
		return () => {}
	}
	const buttons = [...inline.children]
	let width = -1
	const fit = () => {
		if (bar.clientWidth === width) {
			return
		}
		width = bar.clientWidth
		// Put everything back on the bar, then see whether the row still holds it.
		inline.append(...buttons)
		inline.hidden = false
		more.hidden = true
		const wraps = inline.getBoundingClientRect().top >= anchor.getBoundingClientRect().bottom
		if (wraps) {
			panel.append(...buttons)
			inline.hidden = true
			more.hidden = false
		}
	}
	const observer = new ResizeObserver(fit)
	observer.observe(bar)
	fit()
	return () => observer.disconnect()
}