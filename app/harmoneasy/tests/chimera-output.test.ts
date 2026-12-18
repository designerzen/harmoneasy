// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { getOutputDefinition } from "audiobus/io/output-definitions"
import { CHIMERA_OUTPUT_ID } from "audiobus-output-chimera"
import {
	call,
	chimeraModule,
	exhaleLabelOf,
	initChimera,
	lyricsToSyllables,
	planNoteOff,
	planNoteOn,
	setDictionaryText
} from "audiobus-output-chimera/engine"
import OutputChimera, {
	EVENT_CONFIGURATION_CHANGED,
	EVENT_MOOD,
	EVENT_SINGING,
	EVENT_SYLLABLES
} from "audiobus-output-chimera/output"
import { fitSong, phraseSize } from "audiobus-output-chimera/fit"
import { MOODS, moodForEmotion } from "audiobus-output-chimera/moods"
import { tunes } from "audiobus-output-chimera/tunes"
import {
	DEFAULT_LYRICS,
	DEFAULT_LYRICS_OF,
	DEFAULT_SETTINGS,
	sanitizeSettings
} from "audiobus-output-chimera/settings"
import { breathFor } from "audiobus-output-chimera/singer"
import type { Gesture } from "audiobus-output-chimera/vendor/chimera-types"

const FEMALE = { female: 1, child: 0 }

beforeAll(async () => {
	// the page fetches the wasm; here it is compiled from disk
	const bytes = readFileSync("../../packages/audiobus-output-chimera/chimera.wasm")
	await initChimera(bytes)
})

describe("Chimera engine", () => {
	it("compiles without imports and keeps the module for the worklet", () => {
		expect(WebAssembly.Module.imports(chimeraModule())).toEqual([])
		expect(exhaleLabelOf()).toBeTruthy()
	})

	it("reads lyrics into syllables and plans a note for one", () => {
		const syllables = lyricsToSyllables("Hello there", "en")
		expect(syllables.length).toBeGreaterThanOrEqual(3)
		expect(syllables.map((s) => s.text).join("")).toMatch(/hel/i)
		const gestures = planNoteOn(syllables[0], 60, { body: FEMALE, vibrato: 35, tag: 2 })
		expect(gestures.length).toBeGreaterThan(0)
		expect(gestures.some((g) => g.tag === 2)).toBe(true)
		expect(gestures.some((g) => g.tag === 3)).toBe(true)
		expect(planNoteOff(syllables[0], 60, FEMALE)).toBeInstanceOf(Array)
	})

	it("reads Turkish, Spanish and Finnish by rule", () => {
		for (const lang of ["tr", "es", "fi"] as const) {
			expect(lyricsToSyllables(DEFAULT_LYRICS_OF[lang], lang).length).toBeGreaterThan(3)
		}
	})

	it("marks a lone hyphen as a melisma", () => {
		const syllables = lyricsToSyllables("la - la", "en")
		expect(syllables.map((s) => Boolean(s.melisma))).toEqual([false, true, false])
	})

	it("accepts the pronouncing dictionary text", () => {
		setDictionaryText("HELLO\tHH AH0 L OW1\n")
		expect(call<unknown[]>("lyricsToSyllables", { text: "hello", lang: "en" })).toBeTruthy()
	})
})

describe("Chimera worklet", () => {
	it("sings a planned note through its own wasm instance", async () => {
		let Processor: any
		const messages: any[] = []
		vi.stubGlobal("sampleRate", 48000)
		vi.stubGlobal("registerProcessor", (_name: string, ctor: unknown) => (Processor = ctor))
		vi.stubGlobal(
			"AudioWorkletProcessor",
			class {
				port = {
					onmessage: null as null | ((e: { data: unknown }) => void),
					postMessage: (m: unknown) => messages.push(m)
				}
			}
		)
		// the bundle registers its processor when evaluated
		await import("audiobus-output-chimera/chimera.worklet.js")
		const node = new Processor({ processorOptions: { module: chimeraModule() } })
		expect(messages[0]).toMatchObject({ type: "ready", sampleRate: 48000 })
		const send = (data: unknown) => node.port.onmessage({ data })
		send({ type: "body", body: FEMALE })
		send({ type: "source", values: { breathiness: 0.2 } })
		send({ type: "telemetry", enabled: true })
		const [ah] = lyricsToSyllables("ah", "en")
		send({
			type: "schedule",
			gestures: planNoteOn(ah, 69, { body: FEMALE, vibrato: 20, tag: 2 }),
			lead: 0.006
		})
		let peak = 0
		const out = [[new Float32Array(128), new Float32Array(128)]]
		for (let block = 0; block < 400; block++) {
			node.process([], out)
			peak = Math.max(peak, ...out[0][0].map(Math.abs))
			expect(Array.from(out[0][1])).toEqual(Array.from(out[0][0]))
		}
		expect(peak).toBeGreaterThan(0.001)
		const telemetry = messages.filter((m) => m.type === "telemetry").at(-1)
		expect(telemetry.phAreas.length).toBeGreaterThan(10)
		expect(telemetry.f0).toBeGreaterThan(300)
		send({ type: "release", tag: 2 })
		send({ type: "release", tag: 3 })
		expect(messages.some((m) => m.type === "error")).toBe(false)
		vi.unstubAllGlobals()
	})
})

describe("Chimera settings", () => {
	it("keeps a patch inside the ranges and the known choices", () => {
		const settings = sanitizeSettings(
			{
				vibrato: 500,
				breathiness: -1,
				transpose: Number.NaN,
				volume: 99,
				body: "robot" as never,
				lang: "fi",
				lyrics: "la la"
			},
			DEFAULT_SETTINGS
		)
		expect(settings).toMatchObject({
			vibrato: 80,
			breathiness: 0,
			transpose: DEFAULT_SETTINGS.transpose,
			volume: 12,
			body: DEFAULT_SETTINGS.body,
			lang: "fi",
			lyrics: "la la"
		})
	})

	it("scales the breath with velocity", () => {
		expect(breathFor(96)).toBeCloseTo(1.02)
		expect(breathFor(20)).toBeLessThan(breathFor(127))
	})
})

describe("Chimera moods", () => {
	it("lists the moods, then the demo songs they do not borrow, with their own words", () => {
		const all = tunes()
		expect(all.slice(0, MOODS.length).map((t) => t.id)).toEqual(MOODS.map((m) => m.id))
		const songs = all.slice(MOODS.length)
		expect(songs.length).toBeGreaterThan(0)
		for (const song of songs) {
			expect(song.id.startsWith("song:")).toBe(true)
			expect(song.lyrics).toBeTruthy()
		}
		expect(songs.some((s) => s.name === "Twinkle, twinkle")).toBe(false)
	})

	it("gives every feeling a mood", () => {
		for (const emotion of [
			"joy",
			"trust",
			"fear",
			"surprise",
			"sadness",
			"disgust",
			"anger",
			"anticipation"
		]) {
			expect(moodForEmotion(emotion), emotion).toBeDefined()
		}
		expect(moodForEmotion("boredom")).toBeUndefined()
	})

	it("fits any words to a tune without changing its phrases' lengths", () => {
		for (const tune of tunes().slice(0, MOODS.length)) {
			const syllables = lyricsToSyllables(
				"Hello there, I am a voice made of air.\nAnd I sing all day long, and I sing all night through",
				"en"
			)
			const { notes, from } = fitSong(tune, syllables, 0)
			expect(notes.length, tune.id).toBe(from.length)
			// every syllable is sung, in order
			expect(new Set(from).size).toBe(syllables.length)
			expect(from).toEqual([...from].sort((a, b) => a - b))
			expect(notes.at(-1)!.syl.phraseEnd).toBe(true)
			expect(phraseSize(tune)).toBeGreaterThan(0)
		}
	})
})

describe("Chimera output", () => {
	afterEach(() => vi.unstubAllGlobals())

	function output(options: Record<string, unknown> = {}) {
		const posted: any[] = []
		const constructed: any[] = []
		vi.stubGlobal(
			"AudioWorkletNode",
			class {
				port = { postMessage: (m: unknown) => posted.push(m), close() {}, onmessage: null }
				constructor(_context: unknown, name: string, init: unknown) {
					constructed.push({ name, init })
				}
				connect() {}
				disconnect() {}
			}
		)
		const gain = () => ({
			connect() {},
			disconnect() {},
			gain: { value: 1 }
		})
		const audioContext = {
			state: "running",
			currentTime: 0,
			destination: {},
			createGain: gain,
			audioWorklet: { addModule: vi.fn(async () => {}) }
		} as unknown as AudioContext
		const device = new OutputChimera({ audioContext, ...options })
		return { device, posted, constructed, audioContext }
	}
	const gestures = (posted: any[]): Gesture[][] =>
		posted.filter((m) => m.type === "schedule").map((m) => m.gestures)
	const releases = (posted: any[]) => posted.filter((m) => m.type === "release").map((m) => m.tag)

	it("is registered with audiobus", () => {
		expect(getOutputDefinition(CHIMERA_OUTPUT_ID)?.name).toBe("Chimera")
	})

	it("hands the compiled wasm module to the worklet and sets the voice up", async () => {
		const { device, posted, constructed, audioContext } = output({
			body: "child",
			breathiness: 0.4
		})
		await device.connect()
		expect(audioContext.audioWorklet.addModule).toHaveBeenCalledOnce()
		expect(constructed[0].name).toBe("chimera")
		expect(constructed[0].init.processorOptions.module).toBe(chimeraModule())
		expect(posted[0]).toEqual({ type: "body", body: { female: 0, child: 1 } })
		expect(posted).toContainEqual({
			type: "source",
			values: { breathiness: 0.4, tension: 0.5, roughness: 0.1, brightness: 0.25 }
		})
		expect(posted).toContainEqual({ type: "sungVibrato", cents: 35 })
		expect(device.syllables.length).toBeGreaterThan(5)
	})

	it("sings one syllable per note and wraps the cursor", async () => {
		const { device, posted } = output({ lyrics: "la la" })
		await device.connect()
		const events = vi.fn()
		device.addEventListener(EVENT_SYLLABLES, events)
		expect(device.cursor).toBe(0)
		await device.noteOn(60, 100)
		expect(device.cursor).toBe(1)
		device.noteOff(60)
		await device.noteOn(62, 100)
		expect(device.cursor).toBe(0)
		device.noteOff(62)
		expect(gestures(posted).length).toBe(2) // two onsets; open syllables have no ending
		expect(events).toHaveBeenCalled()
		device.resetCursor()
		await device.noteOn(60)
		expect(device.cursor).toBe(1)
		device.resetCursor()
		expect(device.cursor).toBe(0)
	})

	it("sings words from a lyric input without changing or saving its own", async () => {
		const { device } = output({ lyrics: "la la" })
		await device.connect()
		const configured = vi.fn()
		device.addEventListener(EVENT_CONFIGURATION_CHANGED, configured)
		await device.noteOn(60, 100)
		device.noteOff(60)
		device.singLyrics("golden harbour lights")
		expect(device.liveLyrics).toBe("golden harbour lights")
		expect(device.cursor).toBe(0)
		expect(device.syllables.map((s) => s.text).join("")).toMatch(/gold/i)
		expect(device.options.lyrics).toBe("la la")
		expect(configured).not.toHaveBeenCalled()
		device.singLyrics(undefined)
		expect(device.liveLyrics).toBeUndefined()
		expect(device.syllables.length).toBe(2)
	})

	it("sings legato over a held note and glides back when the sounding one lets go", async () => {
		const { device, posted } = output({ lyrics: "la la la" })
		await device.connect()
		await device.noteOn(60, 100)
		await device.noteOn(64, 100)
		// the first note's gestures are released as the second begins
		expect(releases(posted)).toEqual([2, 3])
		expect(device.heldNotes).toEqual([60, 64])
		const before = posted.length
		device.noteOff(64)
		// back to the held note on the same vowel: a melisma plan on the sounding tag
		const glide = posted.slice(before)
		expect(glide.filter((m) => m.type === "release")).toEqual([{ type: "release", tag: 5 }])
		const [melisma] = gestures(glide)
		expect(melisma.every((g) => g.tag === 4 || g.tag === 5)).toBe(true)
		expect(device.syllables.length).toBe(3)
		expect(device.cursor).toBe(2) // the glide did not take a syllable
		device.noteOff(60)
		expect(device.heldNotes).toEqual([])
	})

	it("moves the vowel to a new pitch on a melisma instead of singing a syllable", async () => {
		const { device, posted } = output({ lyrics: "la - la" })
		await device.connect()
		await device.noteOn(60, 100)
		const onset = gestures(posted).length
		await device.noteOn(67, 100)
		expect(gestures(posted).length).toBe(onset + 1)
		expect(releases(posted)).toEqual([3]) // only the pitch gesture is released: the vowel carries on
		expect(device.cursor).toBe(2)
	})

	it("shifts the breath with velocity, and the pitch with transpose", async () => {
		const { device, posted } = output({ lyrics: "ah", transpose: 12 })
		await device.connect()
		await device.noteOn(60, 127)
		await device.noteOn(60, 20)
		const [loud, soft] = gestures(posted)
		const peak = (gs: Gesture[]) => Math.max(...gs.map((g) => g.targets.breath ?? 0))
		expect(peak(loud)).toBeGreaterThan(peak(soft))
		// notes are released by the pitch they were played at
		device.noteOff(60)
		expect(device.heldNotes).toEqual([])
	})

	it("lets go of everything on allNotesOff and disconnect", async () => {
		const { device, posted } = output()
		await device.connect()
		await device.noteOn(60)
		device.allNotesOff()
		expect(releases(posted).slice(-2)).toEqual([2, 3])
		expect(posted.at(-1)).toEqual({ type: "stopSpeech" })
		expect(device.heldNotes).toEqual([])
		await device.disconnect()
		await device.noteOn(60)
		expect(device.heldNotes).toEqual([])
	})

	it("keeps notes in order while the engine and worklet are still loading", async () => {
		const { device, posted } = output({ lyrics: "la la" })
		const on = device.noteOn(60, 100)
		const off = device.noteOff(60)
		await Promise.all([on, off])
		expect(gestures(posted).length).toBe(1)
		expect(releases(posted)).toEqual([2, 3])
		expect(device.heldNotes).toEqual([])
	})

	it("drops notes still waiting when everything is stopped", async () => {
		const { device, posted } = output()
		const on = device.noteOn(60, 100)
		device.allNotesOff()
		await on
		expect(gestures(posted)).toEqual([])
		expect(device.heldNotes).toEqual([])
	})

	it("keeps settings in range, reads the lyrics again and tells listeners", async () => {
		const { device, posted } = output()
		await device.connect()
		const changed = vi.fn()
		device.addEventListener(EVENT_CONFIGURATION_CHANGED, changed)
		device.configure({ volume: 99, body: "nobody" as never, transpose: -12 })
		expect(device.options).toMatchObject({
			volume: 12,
			body: DEFAULT_SETTINGS.body,
			transpose: -12
		})
		expect(changed).toHaveBeenCalledOnce()
		device.configure({ lang: "es" })
		expect(device.options.lyrics).toBe(DEFAULT_LYRICS_OF.es)
		expect(device.cursor).toBe(0)
		device.configure({ lang: "en" })
		expect(device.options.lyrics).toBe(DEFAULT_LYRICS)
		device.configure({ lyrics: "mine", lang: "tr" })
		expect(device.options.lyrics).toBe("mine")
		device.configure({ body: "male", tension: 0.9, vibrato: 10 })
		expect(posted).toContainEqual({ type: "body", body: { female: 0, child: 0 } })
		expect(posted).toContainEqual({ type: "sungVibrato", cents: 10 })
		expect(posted.filter((m) => m.type === "source").at(-1).values.tension).toBe(0.9)
		await device.noteOn(69, 100)
		device.configure({ transpose: 3 })
		device.noteOff(69)
		expect(device.heldNotes).toEqual([])
	})

	it("describes every control it can read and write", () => {
		const { device } = output()
		for (const control of device.getUiDescriptor().controls) {
			expect(device.getControlValue(control.id), control.id).toBeDefined()
		}
		device.setControlValue("lyrics", "hey")
		expect(device.getControlValue("lyrics")).toBe("hey")
	})

	it("colours the voice with the mood's delivery, and follows a lyric input's feeling", async () => {
		const { device, posted } = output({ tension: 0.5, roughness: 0.1 })
		await device.connect()
		const source = () => posted.filter((m) => m.type === "source").at(-1).values
		device.configure({ mood: "fierce" })
		expect(source().tension).toBeCloseTo(0.75)
		expect(source().roughness).toBeCloseTo(0.35)
		// the sliders keep their own values
		expect(device.options.tension).toBe(0.5)
		const configured = vi.fn()
		const moods = vi.fn()
		device.addEventListener(EVENT_CONFIGURATION_CHANGED, configured)
		device.addEventListener(EVENT_MOOD, moods)
		device.singLyrics("so blue tonight", { emotion: "sadness", intensity: 0.5 })
		expect(device.mood).toBe("somber")
		expect(device.liveMood).toBe("somber")
		expect(source().tension).toBeCloseTo(0.4)
		device.singLyrics("so blue tonight", { emotion: "sadness", intensity: 1 })
		expect(source().tension).toBeCloseTo(0.3)
		device.singLyrics(undefined)
		expect(device.mood).toBe("fierce")
		expect(source().tension).toBeCloseTo(0.75)
		expect(moods).toHaveBeenCalledTimes(3)
		expect(configured).not.toHaveBeenCalled()
		expect(device.options.mood).toBe("fierce")
	})

	it("puts a demo song's words in the lyrics and gives the typed ones back for a mood", async () => {
		const { device } = output({ lyrics: "my own words", lang: "fi" })
		await device.connect()
		const song = tunes().find((t) => t.lyrics)!
		device.configure({ mood: song.id })
		expect(device.options.lyrics).toBe(song.lyrics)
		expect(device.options.lang).toBe("en")
		expect(device.syllables.length).toBeGreaterThan(0)
		device.configure({ mood: "joyful" })
		expect(device.options).toMatchObject({ lyrics: "my own words", lang: "fi", mood: "joyful" })
		device.configure({ mood: "song:nothing like it" })
		expect(device.options.lyrics).toBe("my own words")
		device.configure({ mood: "nonsense" })
		expect(device.options.mood).toBe("song:nothing like it")
	})

	it("reads Spanish in the accent chosen", async () => {
		const { device } = output({ lang: "es", lyrics: "mismo" })
		await device.connect()
		const before = device.syllables.map((s) => s.text).join("")
		device.configure({ dialect: "rioplatense" })
		expect(device.options.dialect).toBe("rioplatense")
		expect(device.syllables.map((s) => s.text).join("")).toBe(before)
		device.configure({ dialect: "nowhere" as never })
		expect(device.options.dialect).toBe("rioplatense")
	})

	it("sings the lyrics to the mood's tune until stopped or a note is played", async () => {
		vi.useFakeTimers()
		try {
			const { device, posted } = output({ lyrics: "one two three four", mood: "joyful" })
			await device.connect()
			const singing = vi.fn()
			device.addEventListener(EVENT_SINGING, singing)
			await device.sing()
			expect(device.singing).toBe(true)
			expect(device.cursor).toBe(0)
			const onsets = () => gestures(posted).length
			const first = onsets()
			expect(first).toBeGreaterThan(0)
			await vi.advanceTimersByTimeAsync(2000)
			expect(onsets()).toBeGreaterThan(first)
			expect(device.cursor).toBeGreaterThan(0)
			// the whole phrase, its breath out, and done
			await vi.advanceTimersByTimeAsync(10_000)
			expect(device.singing).toBe(false)
			expect(singing).toHaveBeenCalledTimes(2)
			await device.sing()
			expect(device.singing).toBe(true)
			await device.noteOn(60)
			expect(device.singing).toBe(false)
			device.noteOff(60)
			await device.sing()
			device.stopSinging()
			expect(device.singing).toBe(false)
			await vi.advanceTimersByTimeAsync(10_000)
			expect(device.singing).toBe(false)
		} finally {
			vi.useRealTimers()
		}
	})

	it("draws a GUI whose controls configure the voice and show the next syllable", async () => {
		const { device } = output({ lyrics: "one two three" })
		await device.connect()
		const element = await device.createGui()
		const strip = element.querySelector(".chimera-strip")!
		expect(strip.children.length).toBe(3)
		expect(strip.children[0].getAttribute("aria-current")).toBe("true")
		await device.noteOn(60)
		expect(strip.children[1].getAttribute("aria-current")).toBe("true")
		expect(strip.children[0].hasAttribute("aria-current")).toBe(false)
		const lyrics = element.querySelector<HTMLTextAreaElement>("ag-textarea textarea")!
		lyrics.value = "one two"
		lyrics.dispatchEvent(new Event("input"))
		expect(device.options.lyrics).toBe("one two")
		expect(strip.children.length).toBe(2)
		expect(strip.children.length).toBe(device.syllables.length)
		expect(element.querySelectorAll("ag-slider").length).toBe(8)
		// voice, language, Spanish accent (shown for Spanish only) and mood
		expect(element.querySelectorAll("ag-select").length).toBe(4)
		const accent = [...element.querySelectorAll<HTMLElement>("ag-select")].find((field) =>
			field.textContent?.includes("Spanish accent")
		)!
		expect(accent.hidden).toBe(true)
		device.configure({ lang: "es" })
		expect(accent.hidden).toBe(false)
		const sing = element.querySelector<HTMLButtonElement>(".chimera-sing")!
		expect(sing.textContent).toBe("Sing")
		sing.click()
		expect(sing.getAttribute("aria-pressed")).toBe("true")
		sing.click()
		expect(sing.textContent).toBe("Sing")
		await device.destroyGui()
		expect(element.isConnected).toBe(false)
	})
})