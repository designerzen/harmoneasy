import type IOChain from "audiobus/io/IO-chain"
import { musicalCommand } from "audiobus/io/event-clip"
import { NOTE_ON, NOTE_OFF } from "audiobus/commands/commands"

/** Plays short notes on a chain's instruments, releasing any still held when destroyed. */
export function createAudition(context: AudioContext, getChain: () => IOChain | undefined) {
	const held = new Map<ReturnType<typeof setTimeout>, () => void>()
	return {
		async play(notes: number[]) {
			await context.resume()
			const output = getChain()?.outputManager
			if (!output) {
				throw new Error("Select a chain with an instrument to audition")
			}
			const send = (type: typeof NOTE_ON | typeof NOTE_OFF, velocity: number) =>
				output.triggerAudioCommandsOnOutputs(
					notes.map((number) =>
						musicalCommand({
							type,
							number,
							velocity,
							channel: 1,
							from: "harmony-audition"
						})
					)
				)
			await send(NOTE_ON, 85)
			const release = () => {
				void send(NOTE_OFF, 0)
			}
			const timer = setTimeout(() => {
				held.delete(timer)
				release()
			}, 400)
			held.set(timer, release)
		},
		destroy() {
			for (const [timer, release] of held) {
				clearTimeout(timer)
				release()
			}
			held.clear()
		}
	}
}