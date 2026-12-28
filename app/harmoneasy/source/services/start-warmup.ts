/** Resolve when the page is idle. Safari has no requestIdleCallback, so it waits a moment instead. */
const whenIdle = () =>
	new Promise<void>((resolve) => {
		if (typeof requestIdleCallback === "function") {
			requestIdleCallback(() => resolve(), { timeout: 2000 })
		} else {
			setTimeout(resolve, 200)
		}
	})

/**
 * Run tasks one at a time while the page is idle, until `stopped` says the work is no longer
 * wanted. Warming up is optional: a task that fails is left to run again, and report its error,
 * when the user asks for it.
 */
export async function warmUp(
	tasks: readonly (() => Promise<unknown>)[],
	stopped: () => boolean,
	idle: () => Promise<void> = whenIdle
) {
	for (const task of tasks) {
		await idle()
		if (stopped()) {
			return
		}
		try {
			await task()
		} catch (error) {
			console.warn("Could not load ahead of start", error)
		}
	}
}