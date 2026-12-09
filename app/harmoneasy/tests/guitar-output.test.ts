// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest"
import register from "../../../packages/audiobus/instruments/guitar/processor.js"
import {
	GUITAR_MODELS,
	GUITAR_PLUCKS,
	GUITAR_TUNINGS,
	findGuitarModel,
	findGuitarPluck,
	findGuitarTuning
} from "../../../packages/audiobus/instruments/guitar/models"
import OutputGuitar from "../../../packages/audiobus/io/outputs/output-guitar"
import { musicalCommand } from "../../../packages/audiobus/io/event-clip"
import { EVENT_CONFIGURATION_CHANGED } from "../../../packages/audiobus/events/event-constants"
import {
	NOTE_ON,
	NOTE_OFF,
	PITCH_BEND,
	CONTROL_CHANGE,
	MIDI_STOP
} from "../../../packages/audiobus/commands/commands"

const RATE = 48000
const outputs: OutputGuitar[] = []
afterEach(() => {
	outputs.splice(0).forEach((output) => output.destroy())
	vi.unstubAllGlobals()
})

function settings(patch: Record<string, unknown> = {}) {
	return {
		model: findGuitarModel(patch.model ?? "dreadnought"),
		tuning: findGuitarTuning(patch.tuning ?? "standard").notes,
		pluck: findGuitarPluck(patch.pluck ?? "pick"),
		capo: 0,
		pickPosition: 0.14,
		strum: 0,
		strumDirection: "down",
		handPosition: -1,
		palmMute: 0,
		letRing: false,
		brightness: 0.5,
		sustain: 1,
		body: 1,
		sympathetic: 0.6,
		fretNoise: 0.4,
		drive: findGuitarModel(patch.model ?? "dreadnought").drive,
		width: 0.6,
		...patch,
		...(patch.model ? { model: findGuitarModel(patch.model) } : {}),
		...(patch.tuning ? { tuning: findGuitarTuning(patch.tuning).notes } : {}),
		...(patch.pluck ? { pluck: findGuitarPluck(patch.pluck) } : {})
	}
}

function processor(patch: Record<string, unknown> = {}) {
	let Processor: any
	let name = ""
	vi.stubGlobal("sampleRate", RATE)
	vi.stubGlobal("currentTime", 0)
	vi.stubGlobal(
		"AudioWorkletProcessor",
		class {
			port: any = {}
		}
	)
	vi.stubGlobal("registerProcessor", (id: string, ctor: any) => {
		name = id
		Processor = ctor
	})
	new Function(`return (${register.toString()})`)()({ name: "harmoneasy-guitar" })
	expect(name).toBe("harmoneasy-guitar")
	const node = new Processor()
	const send = (data: Record<string, unknown>) => node.port.onmessage({ data })
	send({ type: "settings", value: settings(patch) })
	let frame = 0
	const render = (frames: number) => {
		const left = new Float32Array(frames)
		const right = new Float32Array(frames)
		for (let offset = 0; offset < frames; offset += 128) {
			const count = Math.min(128, frames - offset)
			const channels = [new Float32Array(count), new Float32Array(count)]
			vi.stubGlobal("currentTime", frame / RATE)
			node.process([], [channels], {})
			left.set(channels[0], offset)
			right.set(channels[1], offset)
			frame += count
		}
		return Object.assign(left, { right })
	}
	const now = () => frame / RATE
	const play = (note: number, velocity = 0.75, channel = 0) =>
		send({ type: "on", channel, note, velocity, time: now() })
	const release = (note: number, channel = 0) => send({ type: "off", channel, note, time: now() })
	return { node, send, render, play, release, now }
}
const peak = (samples: Float32Array) => samples.reduce((a, s) => Math.max(a, Math.abs(s)), 0)
const bounded = (samples: Float32Array) =>
	samples.every((sample) => Number.isFinite(sample) && Math.abs(sample) <= 1)

/** Fundamental frequency by normalised autocorrelation with parabolic peak interpolation. */
function pitch(samples: Float32Array, low = 60, high = 1500) {
	const min = Math.floor(RATE / high)
	const max = Math.ceil(RATE / low)
	const n = samples.length - max
	const correlation = new Float64Array(max + 2)
	for (let lag = min - 1; lag <= max + 1; lag++) {
		let sum = 0
		let energy = 0
		for (let i = 0; i < n; i++) {
			sum += samples[i] * samples[i + lag]
			energy += samples[i + lag] * samples[i + lag]
		}
		correlation[lag] = sum / Math.sqrt(energy || 1)
	}
	let best = min
	for (let lag = min; lag <= max; lag++) {
		if (correlation[lag] > correlation[best]) {
			best = lag
		}
	}
	// The first peak within a few percent of the best avoids octave errors
	for (let lag = min; lag < best; lag++) {
		if (
			correlation[lag] > 0.97 * correlation[best] &&
			correlation[lag] >= correlation[lag - 1] &&
			correlation[lag] >= correlation[lag + 1]
		) {
			best = lag
			break
		}
	}
	const [a, b, c] = [correlation[best - 1], correlation[best], correlation[best + 1]]
	const shift = (a - c) / (2 * (a - 2 * b + c))
	return RATE / (best + shift)
}
const cents = (frequency: number, note: number) =>
	1200 * Math.log2(frequency / (440 * 2 ** ((note - 69) / 12)))

it("describes complete instruments, tunings and picking styles", () => {
	expect(GUITAR_MODELS.length).toBeGreaterThanOrEqual(6)
	for (const model of GUITAR_MODELS) {
		expect(model.stiffness).toHaveLength(6)
		expect(model.wound).toHaveLength(6)
		expect(model.body.modes.length).toBeGreaterThan(0)
		expect(model.sustain).toBeGreaterThan(0)
	}
	for (const tuning of GUITAR_TUNINGS) {
		expect(tuning.notes).toHaveLength(6)
		expect([...tuning.notes].sort((a, b) => a - b)).toEqual([...tuning.notes])
	}
	expect(GUITAR_PLUCKS.map(({ id }) => id)).toEqual(["pick", "fingers", "thumb"])
	expect(findGuitarModel("missing")).toBe(GUITAR_MODELS[0])
})

it("plays in tune across the neck on every instrument", () => {
	for (const model of GUITAR_MODELS) {
		for (const note of [40, 47, 57, 64, 76]) {
			const { render, play } = processor({ model: model.id, drive: 0, sympathetic: 0 })
			render(128)
			play(note, 0.6)
			render(RATE * 0.4)
			const error = cents(pitch(render(8192)), note)
			expect(
				Math.abs(error),
				`${model.id} note ${note}: ${error.toFixed(2)} cents`
			).toBeLessThan(4)
		}
	}
}, 60000)

it("renders a bounded stereo note that rings, then falls silent and idles after release", () => {
	const { node, render, play, release } = processor()
	render(128)
	play(52, 0.8)
	const attack = render(RATE / 2)
	expect(bounded(attack)).toBe(true)
	expect(bounded(attack.right)).toBe(true)
	expect(peak(attack)).toBeGreaterThan(0.05)
	// The two channels hear the body differently
	expect(attack).not.toEqual(attack.right)
	// Still ringing a second later
	expect(peak(render(RATE).subarray(RATE / 2))).toBeGreaterThan(0.005)
	release(52)
	render(RATE / 2)
	const tail = render(RATE)
	expect(peak(tail)).toBeLessThan(1e-3)
	render(RATE * 3)
	expect(node.awake).toBe(false)
	expect(peak(render(1024))).toBe(0)
})

it("measures loudness of single notes and a full strummed chord on every instrument", () => {
	for (const model of GUITAR_MODELS) {
		const single = processor({ model: model.id })
		single.render(128)
		single.play(57, 0.63)
		const note = peak(single.render(RATE))
		const chord = processor({ model: model.id, strum: 0.02 })
		chord.render(128)
		for (const n of [43, 47, 50, 55, 59, 67]) {
			chord.play(n, 1)
		}
		const loud = chord.render(RATE)
		console.log(
			`guitar ${model.id}: A3 v80 peak ${note.toFixed(3)}, chord peak ${peak(loud).toFixed(3)}`
		)
		expect(note).toBeGreaterThan(0.03)
		expect(bounded(loud)).toBe(true)
	}
}, 30000)

it("frets notes on separate strings like a hand, and chokes a string when it is replayed", () => {
	const { node, render, play } = processor()
	render(128)
	// Open E major, lowest string first
	for (const note of [40, 47, 52, 56, 59, 64]) {
		play(note)
	}
	render(256)
	const strings = node.strings.map((string: any) => [string.note, string.fret])
	expect(strings).toEqual([
		[40, 0],
		[47, 2],
		[52, 2],
		[56, 1],
		[59, 0],
		[64, 0]
	])
	// Seven notes on six strings: one string must give up its note
	play(67)
	render(256)
	expect(node.strings.filter((string: any) => string.held)).toHaveLength(6)
	expect(node.strings.some((string: any) => string.note === 67)).toBe(true)
})

it("folds notes outside the guitar's range by octaves and honours a fixed hand position", () => {
	const low = processor()
	low.render(128)
	low.play(28)
	low.render(256)
	expect(low.node.strings[0].note).toBe(40)
	const high = processor({ handPosition: 7 })
	high.render(128)
	high.play(59)
	high.render(256)
	// Around the 7th fret, B3 sits on the D string's 9th fret, not the open B string
	const held = high.node.strings.find((string: any) => string.held)
	expect(held.index).toBe(2)
	expect(held.fret).toBe(9)
})

it("strums chords across the strings in the chosen direction with alternating strokes", () => {
	const { node, send } = processor({ strum: 0.03, strumDirection: "alternate" })
	const chord = (time: number) => {
		for (const note of [55, 43, 59, 47]) {
			send({ type: "on", channel: 0, note, velocity: 0.8, time })
		}
	}
	chord(1)
	const down = node.events.filter((event: any) => event.time < 1.5)
	expect(down.map((event: any) => event.note)).toEqual([43, 47, 55, 59])
	const times = down.map((event: any) => event.time)
	expect(times[3] - times[0]).toBeGreaterThan(0.05)
	chord(2)
	const up = node.events.filter((event: any) => event.time >= 2)
	expect(up.map((event: any) => event.note)).toEqual([59, 55, 47, 43])
	// A release sent with its note waits for the strum to reach it
	send({ type: "off", channel: 0, note: 43, time: 2 })
	const off = node.events.find((event: any) => event.type === "off")
	const on = up.at(-1)
	expect(off.time).toBeGreaterThan(on.time)
})

it("lets open strings ring in sympathy only when coupling is enabled", () => {
	const energy = (sympathetic: number) => {
		const { node, render, play } = processor({ sympathetic })
		render(128)
		// A3 on the G string; the open A string shares its harmonics
		play(57, 1)
		render(RATE)
		expect(node.strings[3].note).toBe(57)
		return node.strings[1].energy
	}
	const free = energy(0)
	const coupled = energy(1)
	expect(free).toBeLessThan(1e-9)
	expect(coupled).toBeGreaterThan(1e-5)
})

it("stays stable with maximum coupling and sustain on a twelve-string", () => {
	const { node, render, play, send } = processor({
		model: "twelve-string",
		sympathetic: 1,
		sustain: 3,
		letRing: true
	})
	expect(node.strings).toHaveLength(12)
	render(128)
	for (const note of [40, 45, 50, 55, 59, 64]) {
		play(note, 1)
	}
	const sound = render(RATE * 4)
	expect(bounded(sound)).toBe(true)
	const late = peak(sound.subarray(RATE * 3))
	expect(late).toBeLessThan(peak(sound.subarray(0, RATE)))
	send({ type: "panic" })
	render(RATE)
	expect(peak(render(RATE))).toBeLessThan(1e-3)
}, 30000)

it("bends, mutes and drives the sound", () => {
	const bent = processor({ sympathetic: 0 })
	bent.render(128)
	bent.play(57, 0.6)
	bent.send({ type: "bend", channel: 0, value: 2, time: 0 })
	bent.render(RATE * 0.4)
	expect(Math.abs(cents(pitch(bent.render(8192)), 59))).toBeLessThan(5)

	const ring = (palmMute: number) => {
		const { render, play } = processor({ palmMute })
		render(128)
		play(45, 0.8)
		render(RATE / 2)
		return peak(render(RATE / 2))
	}
	expect(ring(1)).toBeLessThan(ring(0) * 0.1)

	const clean = processor({ model: "electric-crunch", drive: 0 })
	const driven = processor({ model: "electric-crunch" })
	for (const guitar of [clean, driven]) {
		guitar.render(128)
		guitar.play(52, 0.8)
	}
	const a = clean.render(4096)
	const b = driven.render(4096)
	expect(bounded(b)).toBe(true)
	expect(a).not.toEqual(b)
})

it("ignores releases while strings are let ring and honours panic and destroy", () => {
	const { node, render, play, release, send } = processor({ letRing: true })
	render(128)
	play(52)
	render(1024)
	release(52)
	render(RATE / 2)
	expect(peak(render(RATE / 2))).toBeGreaterThan(0.005)
	send({ type: "panic" })
	render(RATE / 4)
	expect(peak(render(RATE / 4))).toBeLessThan(1e-3)
	send({ type: "destroy" })
	expect(node.process([], [[new Float32Array(128), new Float32Array(128)]], {})).toBe(false)
})

function fixture(options: Record<string, unknown> = {}) {
	const nodes: any[] = []
	const blobs: Blob[] = []
	vi.stubGlobal(
		"AudioWorkletNode",
		class {
			port = { postMessage: vi.fn(), close: vi.fn() }
			connect = vi.fn()
			disconnect = vi.fn()
			args: unknown[]
			constructor(...args: unknown[]) {
				this.args = args
				nodes.push(this)
			}
		}
	)
	vi.stubGlobal("URL", {
		createObjectURL: (blob: Blob) => (blobs.push(blob), "blob:guitar"),
		revokeObjectURL: vi.fn()
	})
	const gain = { value: 1 }
	const disconnect = vi.fn()
	const addModule = vi.fn(async () => {})
	const context = {
		currentTime: 1.5,
		state: "running",
		resume: vi.fn(async () => {}),
		createGain: () => ({ gain, connect: vi.fn(), disconnect }),
		audioWorklet: { addModule }
	} as unknown as AudioContext
	const mixer = { connect: vi.fn() } as unknown as AudioNode
	const output = new OutputGuitar({ audioContext: context, mixer, ...options })
	outputs.push(output)
	const messages = () => nodes[0].port.postMessage.mock.calls.map(([message]: any[]) => message)
	return { output, nodes, blobs, gain, addModule, messages }
}
const cmd = (fields: Record<string, unknown>) => musicalCommand({ channel: 1, ...fields } as any)

it("loads the worklet lazily, sends resolved settings first, then notes and controls", async () => {
	expect(() => new OutputGuitar({} as any)).toThrow(/audio context/)
	const { output, nodes, blobs, addModule, messages, gain } = fixture({
		model: "classical",
		volume: 0.5
	})
	expect(gain.value).toBe(0.5)
	expect(output.options.model).toBe("classical")
	expect(addModule).not.toHaveBeenCalled()
	await output.noteOn(60, 127)
	expect(nodes[0].args[1]).toBe("harmoneasy-guitar")
	const source = await blobs[0].text()
	const registered = vi.fn()
	vi.stubGlobal("registerProcessor", registered)
	vi.stubGlobal("AudioWorkletProcessor", class {})
	new Function(source)()
	expect(registered).toHaveBeenCalledWith("harmoneasy-guitar", expect.any(Function))
	const [first, on] = messages()
	expect(first.type).toBe("settings")
	expect(first.value.model.id).toBe("classical")
	expect(first.value.tuning).toEqual([40, 45, 50, 55, 59, 64])
	expect(first.value.strum).toBeCloseTo(0.022)
	expect(on).toMatchObject({ type: "on", channel: 0, note: 60, velocity: 1, time: 1.5 })

	await output.sendCommand(cmd({ type: PITCH_BEND, value: 0 }))
	expect(messages().at(-1)).toMatchObject({ type: "bend", channel: 0, value: -2 })
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 1, value: 127 }))
	expect(messages().at(-1)).toMatchObject({ type: "vibrato", channel: 0, value: 35 })
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 64, value: 127 }))
	const before = messages().length
	await output.sendCommand(cmd({ type: NOTE_OFF, number: 60 }))
	expect(messages()).toHaveLength(before)
	await output.sendCommand(cmd({ type: CONTROL_CHANGE, number: 64, value: 0 }))
	expect(messages().at(-1)).toMatchObject({ type: "off", channel: 0, note: 60 })
	await output.sendCommand(cmd({ type: MIDI_STOP }))
	expect(messages().at(-1)).toEqual({ type: "panic" })
})

it("keeps a release behind its note while loading and drops notes stopped before it is ready", async () => {
	const first = fixture()
	const started = first.output.noteOn(60, 100)
	first.output.noteOff(60)
	await started
	expect(first.messages().map((m: any) => m.type)).toEqual(["settings", "on", "off"])
	const second = fixture()
	const pending = second.output.noteOn(60, 100)
	second.output.allNotesOff()
	await pending
	expect(second.messages().some((m: any) => m.type === "on")).toBe(false)
})

it("sanitises and serialises options, follows the instrument's amp and builds a gui", async () => {
	const { output, messages } = fixture()
	const changed = vi.fn()
	output.addEventListener(EVENT_CONFIGURATION_CHANGED, changed)
	output.configure({ capo: 40, strum: -5, model: "nope", tuning: "dadgad", handPosition: 4 })
	expect(output.options).toMatchObject({
		capo: 12,
		strum: 0,
		model: "dreadnought",
		tuning: "dadgad"
	})
	// Only listed hand positions are accepted
	expect(output.options.handPosition).toBe(-1)
	output.configure({ model: "electric-lead" })
	expect(output.options.drive).toBe(findGuitarModel("electric-lead").drive)
	output.configure({ model: "classical", drive: 0.2 })
	expect(output.options.drive).toBe(0.2)
	expect(JSON.parse(JSON.stringify(output.options))).toEqual(output.options)
	expect(changed).toHaveBeenCalledTimes(3)

	await output.connect()
	expect(messages()[0].value.model.id).toBe("classical")
	const gui = await output.createGui()
	expect(await output.createGui()).toBe(gui)
	expect(gui.querySelectorAll("fieldset")).toHaveLength(4)
	expect(gui.querySelectorAll("ag-select")).toHaveLength(5)
	const capo = gui.querySelectorAll<HTMLInputElement>("input[type=number]")[0]
	capo.value = "3"
	capo.dispatchEvent(new Event("change"))
	expect(output.options.capo).toBe(3)
	expect(messages().at(-1)).toMatchObject({ type: "settings", value: { capo: 3 } })
	output.configure({ capo: 5 })
	expect(capo.value).toBe("5")
	await output.destroyGui()
	expect(gui.isConnected).toBe(false)
	expect(fixture(output.options).output.options).toEqual(output.options)
})

it("plays commands at their audio time, never earlier than now", async () => {
	const { output, messages } = fixture()
	await output.sendCommand(cmd({ type: NOTE_ON, number: 60, velocity: 100, audioTime: 2 }))
	await output.sendCommand(cmd({ type: NOTE_OFF, number: 60, audioTime: 2.5 }))
	await output.sendCommand(cmd({ type: NOTE_ON, number: 62, velocity: 100, audioTime: 0.5 }))
	expect(messages().filter((m: any) => m.type !== "settings")).toEqual([
		expect.objectContaining({ type: "on", note: 60, time: 2 }),
		expect.objectContaining({ type: "off", note: 60, time: 2.5 }),
		expect.objectContaining({ type: "on", note: 62, time: 1.5 })
	])
})