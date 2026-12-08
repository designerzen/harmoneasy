import "../source/assets/style/index.scss"
import "../source/assets/style/harmony.scss"
// Generated device controls are unstyled without this; the app loads it with its surfaces.
import "control-surface/style.css"
import { configureAudiobus } from "../source/audiobus-host"
import { OUTPUT_FACTORIES } from "audiobus/io/output-factory"
import { INPUT_FACTORIES } from "audiobus/io/input-factory"
import { getInstrumentFactories } from "audiobus/instruments/instrument-factory-ui"
import { TRANSFORMERS, tranformerFactory } from "audiobus/io/transformer-factory"
import IOChain from "audiobus/io/IO-chain"
import IOChainManager from "audiobus/io/IO-chain-manager"
import { bindSessionTool } from "../source/services/session-tools"

configureAudiobus()
const host = document.querySelector<HTMLElement>("#capture")!
document.body.style.cssText = "margin:0;display:block;overflow:hidden"
host.style.cssText =
	"width:800px;padding:20px;box-sizing:border-box;background:var(--col-surface, #202128);min-height:120px"
const entries = [
	...OUTPUT_FACTORIES.map((factory) => ({ kind: "output", id: factory.id, factory })),
	...getInstrumentFactories()
		.filter((factory) => !OUTPUT_FACTORIES.some((output) => output.id === factory.id))
		.map((factory) => ({ kind: "instrument", id: factory.id, factory })),
	...INPUT_FACTORIES.map((factory) => ({ kind: "input", id: factory.id, factory })),
	...TRANSFORMERS.map((id) => ({ kind: "transformer", id, factory: null }))
]
;(window as any).devicePreviews = {
	list: entries.map(({ kind, id }) => ({ kind, id })),
	async render(kind: string, id: string) {
		const entry = entries.find((entry) => entry.kind === kind && entry.id === id)!
		const context = new AudioContext()
		const mixer = context.createGain()
		mixer.gain.value = 0
		mixer.connect(context.destination)
		if (kind === "output" || kind === "instrument") {
			await Promise.race([
				context.resume(),
				new Promise((resolve) => setTimeout(resolve, 1500))
			])
		}
		// Keep captures silent, and never connect inputs to external hardware.
		const options = { audioContext: context, mixer, autoConnect: false }
		const device: any =
			kind === "transformer"
				? tranformerFactory(id)
				: kind === "instrument"
					? await (entry.factory as any).create(context, options)
					: await entry.factory!.create(options)
		// Harmony devices only have tools once they belong to a session.
		if (typeof device.bindTools === "function") {
			const timer = { now: 0, BPM: 120, isRunning: false } as any
			const manager = new IOChainManager({ timer, outputMixer: mixer })
			const chain = new IOChain(timer)
			manager.addChain(chain, "preview")
			manager.addDevice(chain, device, kind as "input" | "output")
			bindSessionTool(device, { manager, context, getBpm: () => 120, setTempo: () => {} })
		}
		if (!device.createGui) {
			throw new Error("No GUI")
		}
		if (
			kind !== "input" &&
			kind !== "transformer" &&
			entry.factory?.type === "engine" &&
			!device.isConnected
		) {
			await device.connect?.()
		}
		const gui = await device.createGui()
		if (!(gui instanceof HTMLElement)) {
			throw new Error("No GUI element")
		}
		// Elements that load assets report `ready`; wait for them so the capture is not a spinner.
		const loaded =
			(gui as any).ready === false &&
			new Promise((resolve, reject) => {
				gui.addEventListener("ready", resolve, { once: true })
				setTimeout(() => reject(new Error("GUI never became ready")), 20000)
			})
		host.replaceChildren(gui)
		await loaded
		if (kind === "output" && id === "aquarium") {
			for (const note of [48, 64, 79]) {
				device.noteOn(note, 110)
			}
			await new Promise((resolve) => setTimeout(resolve, 5000))
		}
		await document.fonts.ready
		await new Promise((resolve) => setTimeout(resolve, 1200))
		if (
			!gui.textContent?.trim() &&
			!gui.matches("canvas,svg,input,button,iframe") &&
			!gui.querySelector("canvas,svg,input,button,iframe") &&
			!gui.shadowRoot?.childElementCount &&
			![...gui.querySelectorAll("*")].some(
				(element) => element.shadowRoot?.childElementCount
			) &&
			!gui.tagName.includes("-")
		) {
			throw new Error("Empty GUI")
		}
		return {
			x: 0,
			y: 0,
			width: Math.min(2400, Math.max(800, Math.ceil(host.scrollWidth))),
			height: Math.min(4000, Math.max(120, Math.ceil(host.scrollHeight)))
		}
	}
}