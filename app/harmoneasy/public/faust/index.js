import { instruments } from './catalog.js'
import { controls } from './dsp.js'
export { instruments }

const registered = new WeakMap()
let serial = 0
function register(context, base) {
  if (!registered.has(context)) {
    const loading = context.audioWorklet.addModule(new URL('worklet.js', base)).catch((error) => {
      registered.delete(context)
      throw error
    })
    registered.set(context, loading)
  }
  return registered.get(context)
}
async function asset(base, file) {
  const response = await fetch(new URL(file, base))
  if (!response.ok) throw new Error(file + ' returned ' + response.status)
  return response
}
async function load(base, id) {
  const [module, meta] = await Promise.all([
    asset(base, id + '.wasm')
      .then((r) => r.arrayBuffer())
      .then((bytes) => WebAssembly.compile(bytes)),
    asset(base, id + '.json').then((r) => r.json()),
  ])
  return { module, meta }
}

export class OutputFaust extends EventTarget {
  isHidden = false
  requiresConnectionControl = true
  configurationAffectsNoteRouting = false
  #node
  #loading
  #generation = 0
  #panel
  #settings = new Map()
  #destination
  constructor({
    instrument,
    audioContext,
    destination,
    polyphony = 4,
    assetBase = new URL('.', import.meta.url),
  }) {
    super()
    this.instrument = instruments.find((i) => i.id === instrument)
    if (!this.instrument) throw new RangeError('Unknown Faust instrument ' + instrument)
    if (!Number.isInteger(polyphony) || polyphony < 1 || polyphony > 16)
      throw new RangeError('Polyphony must be 1–16')
    this.uuid = 'Output-Faust-' + instrument + '-' + serial++
    this.name = this.instrument.name
    this.description = this.name + ' · Faust WebAssembly synthesizer'
    this.context = audioContext
    this.polyphony = polyphony
    this.assetBase = new URL(assetBase, import.meta.url)
    this.output = audioContext.createGain()
    this.#destination = destination === undefined ? audioContext.destination : destination
  }
  get isConnected() {
    return !!this.#node
  }
  hasAudioOutput() {
    return true
  }
  hasMidiOutput() {
    return false
  }
  getNoteKey({ number, channel = 1 }) {
    return channel + ':' + number
  }
  async connect() {
    if (this.#node) return
    if (this.#loading) return this.#loading
    const generation = ++this.#generation
    this.#loading = this.#open(generation).finally(() => {
      if (generation === this.#generation) this.#loading = undefined
    })
    return this.#loading
  }
  async #open(generation) {
    const id = this.instrument.id,
      base = this.assetBase
    const stage = { tonewheel: 'amplifier', forklift: 'cabinet', wurli: 'wurli-amp' }[id]
    const [source, effect, tables] = await Promise.all([
      load(base, id),
      stage && load(base, stage),
      id === 'orbiters-wavetable'
        ? asset(base, 'wavetables.f32')
            .then((r) => r.arrayBuffer())
            .then((b) => new Float32Array(b))
        : undefined,
      register(this.context, base),
    ])
    if (generation !== this.#generation) return
    const node = new AudioWorkletNode(this.context, 'audiobus-faust', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { ...source, id, effect, tables, polyphony: this.polyphony },
    })
    const dispose = () => {
      node.port.postMessage({ type: 'destroy' })
      node.disconnect()
      node.port.close()
    }
    try {
      await new Promise((resolve, reject) => {
        node.onprocessorerror = () => reject(new Error('Cannot initialise ' + id))
        node.port.onmessage = ({ data }) => {
          if (data === 'ready') resolve()
        }
      })
      if (generation !== this.#generation) {
        dispose()
        return
      }
      node.onprocessorerror = () => {
        this.disconnect()
        this.dispatchEvent(new Event('error'))
      }
      this.parameters = controls(source.meta.ui).filter(
        (p) =>
          ['hslider', 'vslider', 'nentry', 'checkbox'].includes(p.type) &&
          !p.address.includes('/Port/') &&
          !p.meta?.some((x) => x.hidden || x.hide || x.ps_notes === 'lane') &&
          !/\/(gate|freq|key|vel|gain|velocity|strike|pluck|energy|pres|vpres|Pad_)\d*$/.test(p.address),
      )
      if (this.#destination) this.output.connect(this.#destination)
      node.connect(this.output)
      this.#node = node
      for (const [address, value] of this.#settings) this.setParameter(address, value)
    } catch (error) {
      dispose()
      throw error
    }
  }
  setParameter(address, value) {
    const control = this.parameters?.find((p) => p.address === address)
    if (!control || !Number.isFinite(value)) throw new RangeError('Invalid Faust control ' + address)
    value = Math.min(control.max ?? 1, Math.max(control.min ?? 0, value))
    this.#settings.set(address, value)
    this.#node?.port.postMessage({ type: 'param', address, value })
  }
  noteOn(number, velocity = 100, channel = 1) {
    if (!Number.isInteger(number) || number < 0 || number > 127 || !Number.isFinite(velocity)) return
    if (velocity <= 0) return this.noteOff(number, channel)
    this.#node?.port.postMessage({
      type: 'on',
      key: this.getNoteKey({ number, channel }),
      n: number,
      v: Math.min(127, velocity),
    })
  }
  noteOff(number, channel = 1) {
    this.#node?.port.postMessage({ type: 'off', key: this.getNoteKey({ number, channel }) })
  }
  allNotesOff() {
    this.#node?.port.postMessage({ type: 'stop' })
  }
  sendCommand({ type, number, velocity, channel }) {
    if (type === 'noteOn') this.noteOn(number, velocity, channel)
    if (type === 'noteOff') this.noteOff(number, channel)
    if (['playbackStop', 'midiStop', 'allNotesOff'].includes(type)) this.allNotesOff()
  }
  async createGui() {
    await this.connect()
    if (this.#panel) return this.#panel
    const panel = document.createElement('fieldset')
    const legend = document.createElement('legend')
    legend.textContent = this.name
    panel.append(legend)
    for (const p of this.parameters ?? []) {
      const label = document.createElement('label'),
        input = document.createElement('input'),
        value = document.createElement('output')
      label.textContent = p.label
      label.title = p.address
      input.type = 'range'
      input.min = p.min ?? 0
      input.max = p.max ?? 1
      input.step = p.step || (p.type === 'checkbox' ? 1 : 'any')
      input.value = this.#settings.get(p.address) ?? p.init ?? 0
      value.textContent = input.value
      input.oninput = () => {
        this.setParameter(p.address, input.valueAsNumber)
        value.textContent = input.value
      }
      label.append(input, value)
      panel.append(label)
    }
    return (this.#panel = panel)
  }
  async destroyGui() {
    this.#panel?.remove()
    this.#panel = undefined
  }
  async disconnect() {
    this.#generation++
    this.#loading = undefined
    this.allNotesOff()
    if (this.#node) {
      this.#node.port.postMessage({ type: 'destroy' })
      this.#node.port.close()
      this.#node.disconnect()
      this.#node = undefined
      if (this.#destination) this.output.disconnect(this.#destination)
    }
    await this.destroyGui()
  }
}

export const outputs = Object.fromEntries(
  instruments.map(({ id, name }) => {
    class InstrumentOutput extends OutputFaust {
      static id = id
      static displayName = name
      constructor(options) {
        super({ ...options, instrument: id })
      }
    }
    return [id, InstrumentOutput]
  }),
)
export async function createOutput(id, options) {
  const output = new OutputFaust({ ...options, instrument: id })
  await output.connect()
  return output
}
export default OutputFaust
