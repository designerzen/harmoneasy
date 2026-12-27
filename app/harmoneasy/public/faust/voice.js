import { DSP } from './dsp.js'

const pads = {
  36: 1,
  38: 2,
  37: 9,
  39: 11,
  42: 16,
  46: 15,
  49: 14,
  56: 13,
  45: 3,
  50: 7,
  64: 4,
  70: 12,
  75: 10,
}
const clamp = (x, min, max) => Math.max(min, Math.min(max, x))

// Native pitch, strike and velocity ports vary between Faust architectures.
export function trigger(dsp, id, n, v, rate) {
  const hz = 440 * 2 ** ((n - 69) / 12)
  const set = (k, x) => dsp.set(k, x)
  if (id.startsWith('rsgp-')) {
    const pitch = [
      'baseFreq',
      'frequency',
      'carrierFreq',
      'osc1Freq',
      'startFreq',
      'endFreq',
      'pitchHz',
      'freq',
    ].find((k) => dsp.params.has(k))
    if (pitch) set(pitch, hz)
    return null
  }
  if (id.startsWith('vibeorgan-')) dsp.inputs[0].fill(1)
  if (id === 'synth-school-filterdemo') return 'play'
  if (id === 'synth-school-saw-selector') return 'gate2'
  if (id === 'synth-school-resampleosc') {
    set('Input_Frequency', hz)
    return null
  }
  if (id.startsWith('garsae-kit-')) {
    const count = [...dsp.params.keys()].filter((k) => /^gate\d+$/.test(k)).length
    const slot = (((n - 36) % count) + count) % count
    set('vel' + slot, v)
    return 'gate' + slot
  }
  if (id === 'kickback') {
    const pad = 'Pad_' + (pads[n] ?? 1 + (n % 16))
    set(pad, v)
    return pad
  }
  if (id === 'tonewheel') return 'u' + clamp(n - 36, 0, 60)
  if (id.startsWith('orbiters-')) {
    set('key0', n)
    set('vel0', Math.round(v * 127))
    set('tuneKey0', n)
    set('oKey0', n)
    set('oSine0', 0.85)
    set('oTwo0', 0.15)
    set('oRatio0', 2.02)
    set('oDecay0', Math.exp(-8 / rate))
    set('out0', 0.8)
    return 'gate0'
  }
  if (id.startsWith('constellation-')) {
    const span = id.endsWith('duo') ? 24 : 18
    const offset = clamp(n - 48, 0, span)
    set('pitch', (n - offset - 12) / 120)
    set('ribbon', id.endsWith('delay') ? (n - 33) / 48 : offset / span)
  }
  if (id === 'ps3100-sim') {
    const pitch = clamp(n, 41, 88) - 41
    set('note', pitch % 12)
    set('octave', 3 - Math.floor(pitch / 12))
  }
  if (id === 'striso-control-firmware') {
    set('note', n)
    set('vpres', v)
    return 'pres'
  }
  if (id.includes('sitarstring')) {
    set('strings_length_1', Math.sqrt(36.73 / 0.00055) / (2 * hz))
    set('strings_pluck_strength_1', v)
    return 'strings_pluck_1'
  }
  if (id.includes('theremin')) {
    set('source_frequency', hz)
    return null
  }
  if (id.startsWith('stellate-') && !dsp.params.has('freq')) set('pitch', hz)
  if (id === 'modalsynth') {
    set('freq_A', hz)
    set('freq_B', hz)
    set('impact_force', 100 * v)
    set('impact_vel', v)
    return 'trig'
  }
  if (id === 'unimcom') {
    set('root', hz)
    set('midiRoot', hz)
    return null
  }
  if (id === 'acidwerk') set('tran', n)
  if (id === 'acid') set('accented', v >= 100 / 127 ? 1 : 0)
  if (id === 'forklift' || id === 'wurli') set('strike', 1)
  if (id.startsWith('melofably-')) {
    set('fret', n - 45)
    set('key', n - 48)
    set('strength', v)
    set('velocity', v)
    return id.endsWith('string') ? 'pluck' : 'strike'
  }
  set('key', n)
  set('freq', hz)
  set('gain', v)
  set('velocity', v)
  set('vel', v)
  set('freq0', hz)
  set('vel0', v)
  return ['gate', 'gate0', 'energy', 'blow', 'pluck', 'strike'].find((k) => dsp.params.has(k))
}

export class Voice {
  constructor(options, rate) {
    this.id = options.id
    this.rate = rate
    this.offline = this.id.startsWith('rsgp-')
    this.midSide = this.id.startsWith('vibeorgan-')
    this.dsp = new DSP(options, rate)
    if (options.effect) this.effect = new DSP(options.effect, rate)
    this.active = false
  }
  start(key, n, velocity, settings = []) {
    if (this.used) {
      this.dsp.api.instanceClear(0)
      this.dsp.api.instanceResetUserInterface(0)
      for (const [address, value] of settings) this.dsp.setAddress(address, value)
      this.effect?.api.instanceClear(0)
    }
    this.used = true
    this.key = key
    this.active = true
    this.remaining = Infinity
    this.seed = 1234567 + n
    if (this.offline) {
      const duration = this.dsp.params.get('duration')?.[0]
      this.remaining = this.rate * (duration ? this.dsp.api.getParamValue(0, duration.index) : 2)
    }
    const v = velocity / 127
    this.level = Math.sqrt(v)
    this.gate = trigger(this.dsp, this.id, n, v, this.rate)
    if (this.gate && this.id !== 'kickback') this.dsp.set(this.gate, this.gate === 'pres' ? v : 1)
  }
  release() {
    if (this.gate) this.dsp.set(this.gate, 0)
    this.key = null
    this.remaining = Math.min(this.remaining, this.rate * (!this.gate ? 0.2 : 1.2))
  }
  mix(left, right) {
    if (!this.active) return
    // RSGP supplies separate seeded excitation and modulation streams to offline engines.
    if (this.offline) {
      for (const input of this.dsp.inputs) {
        for (let i = 0; i < input.length; i++) {
          this.seed = (Math.imul(1664525, this.seed) + 1013904223) | 0
          input[i] = this.seed / 2147483648
        }
      }
    }
    let audio = this.dsp.compute()
    if (this.effect) {
      for (let i = 0; i < this.effect.inputs.length; i++) this.effect.inputs[i].set(audio[i])
      audio = this.effect.compute()
    }
    // Ceezy and TX81Z return host activity flags after the mono signal.
    const a = audio[0],
      b = this.id === 'ceezy' || this.id === 'tx81z' ? a : (audio[1] ?? a)
    for (let i = 0; i < 128; i++) {
      const gain = this.level * clamp((this.remaining - i) / (this.rate * 0.15), 0, 1)
      left[i] += gain * (this.midSide ? a[i] + b[i] : a[i])
      right[i] += gain * (this.midSide ? a[i] - b[i] : b[i])
    }
    this.remaining -= 128
    if (this.remaining <= 0) this.active = false
  }
}
