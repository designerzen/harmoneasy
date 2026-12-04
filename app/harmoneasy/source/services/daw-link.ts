import type IOChainManager from "audiobus/io/IO-chain-manager"
import InputSessionTool from "audiobus/io/inputs/input-session-tool"
import { announceLive } from "../libs/dialog-utils"

/** Add the DAW Harmony Link input to the selected chain, unless the session already has one. */
export async function addDawLink(manager: IOChainManager): Promise<void> {
	const existing = manager.chains
		.flatMap((chain) => chain.inputs)
		.some((input) => input instanceof InputSessionTool && input.tool === "daw-harmony")
	if (existing) {
		announceLive(
			"DAW Harmony Link is already in this session. Open it in the graph to connect."
		)
		return
	}
	try {
		const chain = manager.activeChain
		if (!chain) {
			throw new Error("Select a chain first")
		}
		const { createInputById } = await import("audiobus/io/input-factory")
		const device = await createInputById("daw-harmony", manager.deviceOptions)
		await device.connect?.()
		manager.addDevice(chain, device, "input")
		announceLive(
			"DAW Harmony Link added to the selected chain. Open it in the graph to connect."
		)
	} catch (error) {
		announceLive(`Could not add the DAW link: ${String(error)}`, "assertive")
	}
}