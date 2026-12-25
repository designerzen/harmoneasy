const { app, BrowserWindow } = require("electron")
const { mkdir, readFile, readdir, unlink, writeFile } = require("node:fs/promises")
const path = require("node:path")

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required")
app.commandLine.appendSwitch("force-device-scale-factor", "1")
app.on("window-all-closed", () => {})
const url = "http://localhost:2001/__device-previews"
const manifestPath = path.resolve("source/components/graph/device-previews.json")
const filters = process.argv.slice(2)
const timeout = (promise, milliseconds) => {
	let timer
	return Promise.race([
		promise,
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("Capture timed out")), milliseconds)
		})
	]).finally(() => clearTimeout(timer))
}

// Some third-party editors stay on a blank canvas or loading screen. Capture
// their real parameter controls instead of publishing an empty thumbnail.
async function preparePluginEditor(window, rect) {
	const frame = await window.webContents.executeJavaScript(`(() => {
		const frame = document.querySelector('.webclap-editor')
		if (!frame) return null
		const {x,y,width,height} = frame.getBoundingClientRect()
		return {x:Math.ceil(x),y:Math.ceil(y),width:Math.floor(width),height:Math.floor(height)}
	})()`)
	if (!frame) {
		return rect
	}
	const bitmap = (await window.webContents.capturePage(frame)).toBitmap()
	const colours = new Map()
	let samples = 0
	for (let offset = 0; offset < bitmap.length; offset += 256) {
		const colour = `${bitmap[offset] >> 3},${bitmap[offset + 1] >> 3},${bitmap[offset + 2] >> 3}`
		colours.set(colour, (colours.get(colour) ?? 0) + 1)
		samples++
	}
	if (Math.max(...colours.values()) / samples < 0.95) {
		return rect
	}
	console.log("Plugin editor is blank; capturing parameter controls")
	return window.webContents.executeJavaScript(`(() => {
		document.querySelector('.webclap-editor').remove()
		const controls = document.querySelector('.webclap-parameters')
		if (!controls?.querySelector('input,select,button')) throw new Error('Plugin editor and parameters unavailable')
		controls.open = true
		const host = document.querySelector('#capture')
		return {x:0,y:0,width:800,height:Math.min(4000,Math.max(120,Math.ceil(host.scrollHeight)))}
	})()`)
}
async function open() {
	const window = new BrowserWindow({
		show: false,
		useContentSize: true,
		width: 800,
		height: 1600,
		webPreferences: {
			backgroundThrottling: false,
			nodeIntegration: false,
			contextIsolation: true
		}
	})
	window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
		callback(false)
	)
	window.webContents.on("console-message", (event) => {
		if (event.level === "error") {
			console.log(`Renderer: ${event.message}`)
		}
	})
	await timeout(window.loadURL(url), 60000)
	await timeout(
		(async () => {
			while (
				!(await window.webContents.executeJavaScript("Boolean(window.devicePreviews)"))
			) {
				await new Promise((resolve) => setTimeout(resolve, 200))
			}
		})(),
		60000
	)
	return window
}
app.whenReady().then(async () => {
	const windows = new Set()
	try {
		const initial = await open()
		windows.add(initial)
		// Captures own /previews/devices/. Keep imported screenshots in their original folders.
		const existing = JSON.parse(await readFile(manifestPath, "utf8"))
		const imported = Object.fromEntries(
			Object.entries(existing).filter(([, url]) => !url.startsWith("/previews/devices/"))
		)
		const entries = (
			await initial.webContents.executeJavaScript("window.devicePreviews.list")
		).filter(
			({ kind, id }) =>
				!imported[`${kind}:${id}`] &&
				filters.every((filter) =>
					filter.split(",").some((part) => `${kind}:${id}`.includes(part))
				)
		)
		const manifest = filters.length ? existing : imported
		let captured = 0
		let index = 0
		const save = () =>
			writeFile(
				manifestPath,
				JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, "\t") +
					"\n"
			)
		console.log(`Capturing ${entries.length} device GUIs`)
		await mkdir("public/previews/devices", { recursive: true })
		async function worker(window) {
			windows.add(window)
			while (index < entries.length) {
				const { kind, id } = entries[index++]
				const key = `${kind}:${id}`
				delete manifest[key]
				try {
					let rect = await timeout(
						window.webContents.executeJavaScript(
							`window.devicePreviews.render(${JSON.stringify(kind)}, ${JSON.stringify(id)})`
						),
						30000
					)
					window.setContentSize(rect.width, Math.max(1600, rect.height))
					await timeout(
						(async () => {
							while (window.webContents.isLoading()) {
								await new Promise((resolve) => setTimeout(resolve, 200))
							}
						})(),
						15000
					)
					await new Promise((resolve) => setTimeout(resolve, 500))
					if (id.startsWith("webclap:") || (kind === "instrument" && id === "clap")) {
						rect = await preparePluginEditor(window, rect)
						window.setContentSize(rect.width, Math.max(1600, rect.height))
						await new Promise((resolve) => setTimeout(resolve, 200))
					}
					const image = await window.webContents.capturePage(rect)
					const filename = `${kind}--${id.replace(/[^a-zA-Z0-9._-]/g, "--")}.jpg`
					await writeFile(
						path.join("public/previews/devices", filename),
						image.resize({ width: 800 }).toJPEG(85)
					)
					manifest[key] = `/previews/devices/${filename}`
					console.log(`Captured ${key}`)
					captured++
				} catch (error) {
					console.log(`Skipped ${key}: ${error.message}`)
				}
				// Each device gets a fresh page, releasing audio, workers and listeners.
				windows.delete(window)
				window.destroy()
				if (index < entries.length) {
					window = await open()
					windows.add(window)
				}
			}
		}
		await Promise.all([worker(initial), open().then(worker), open().then(worker)])
		await save()
		const used = new Set(Object.values(manifest).map((filename) => path.basename(filename)))
		for (const filename of await readdir("public/previews/devices")) {
			if (filename.endsWith(".jpg") && !used.has(filename)) {
				await unlink(path.join("public/previews/devices", filename))
			}
		}
		console.log(`Captured ${captured}/${entries.length} device GUIs`)
	} catch (error) {
		console.error(error)
		app.exit(1)
	} finally {
		for (const window of windows) {
			if (!window.isDestroyed()) {
				window.destroy()
			}
		}
		app.quit()
	}
})