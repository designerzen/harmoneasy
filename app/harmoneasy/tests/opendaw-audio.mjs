import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { build, preview } from "vite"
import { opendawFilesPlugin } from "audiobus-output-opendaw-vaporisateur/vite"

const require = createRequire(
	new URL("../../../packages/control-surface/package.json", import.meta.url)
)
const { chromium } = require("playwright")
const directory = await mkdtemp(join(tmpdir(), "harmoneasy-opendaw-"))
let server, browser
try {
	const base = "/harmoneasy/"
	await build({
		configFile: false,
		plugins: [opendawFilesPlugin()],
		base,
		logLevel: "error",
		build: {
			outDir: directory,
			copyPublicDir: false,
			emptyOutDir: false,
			lib: {
				entry: createRequire(import.meta.url).resolve(
					"audiobus-output-opendaw-vaporisateur"
				),
				formats: ["es"],
				fileName: () => "instruments.js"
			}
		}
	})
	await writeFile(join(directory, "index.html"), "<!doctype html><title>openDAW test</title>")
	const { BasicSoundBank } = await createRequire(
		new URL(
			"../../../packages/audiobus-output-opendaw-vaporisateur/package.json",
			import.meta.url
		)
	)("spessasynth_core")
	await writeFile(
		join(directory, "test.sf2"),
		new Uint8Array(BasicSoundBank.getSampleSoundBankFile())
	)
	await copyFile(
		new URL("../public/audio/click_00.wav", import.meta.url),
		join(directory, "test.wav")
	)
	server = await preview({
		configFile: false,
		base,
		build: { outDir: directory },
		preview: {
			port: 0,
			open: false,
			headers: {
				"Cross-Origin-Opener-Policy": "same-origin",
				"Cross-Origin-Embedder-Policy": "require-corp"
			}
		}
	})
	browser = await chromium.launch({
		executablePath: process.env.SURFACE_BROWSER_EXECUTABLE,
		args: ["--autoplay-policy=no-user-gesture-required"]
	})
	const page = await browser.newPage()
	page.on("pageerror", (error) => console.error(error))
	page.on("console", (message) => {
		if (["error", "warning", "log"].includes(message.type())) {
			console.log(message.text())
		}
	})
	await page.goto(server.resolvedUrls.local[0])
	const results = await page.evaluate(async () => {
		const { openDAWInstruments } = await import("./instruments.js")
		const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
		const context = new AudioContext()
		const analyser = context.createAnalyser()
		const mute = context.createGain()
		mute.gain.value = 0
		analyser.connect(mute).connect(context.destination)
		const samples = new Float32Array(analyser.fftSize)
		const results = []
		const catalogue = await (await fetch("./opendaw/plugins/catalogue.json")).json()
		const stock = new Set(
			catalogue.filter((item) => item.kind === "instrument").map((item) => item.key)
		)
		const measure = async (instrument, id) => {
			const drum = instrument.key.startsWith("OpenDrum") || instrument.key === "Playfield"
			instrument.noteOn(57, drum ? 127 : 80)
			let peak = 0,
				sum = 0
			for (let i = 0; i < 25; i++) {
				await wait(20)
				analyser.getFloatTimeDomainData(samples)
				for (const sample of samples) {
					peak = Math.max(peak, Math.abs(sample))
					sum += sample * sample
				}
			}
			instrument.noteOff(57)
			const rms = Math.sqrt(sum / (samples.length * 25))
			console.log(id, peak, rms)
			results.push({ id, peak, rms })
		}
		for (const { id, create, category } of openDAWInstruments) {
			const instrument = await create(context)
			stock.delete(instrument.key)
			try {
				instrument.output.connect(analyser)
				await measure(instrument, id)
				if (category === "sampling") {
					const name = instrument.key === "Soundfont" ? "test.sf2" : "test.wav"
					const data = await (await fetch("./" + name)).arrayBuffer()
					await instrument.loadFile(new File([data], name))
					await measure(instrument, id + " custom")
				}
			} finally {
				await instrument.dispose()
			}
		}
		await context.close()
		if (stock.size) {
			throw new Error("Untested openDAW instruments " + [...stock].join(", "))
		}
		return results
	})
	assert.ok(results.length)
	for (const { id, peak, rms } of results) {
		assert.ok(peak > 0.01 && peak < 1 && rms > 0.001, `${id}: peak ${peak}, RMS ${rms}`)
	}
} finally {
	await browser?.close()
	await server?.close()
	await rm(directory, { recursive: true, force: true })
}