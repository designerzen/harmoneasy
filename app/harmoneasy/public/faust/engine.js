import { Voice } from './voice.js'

export class Engine {
  constructor(options, rate) {
    this.voices = Array.from({ length: options.polyphony }, () => new Voice(options, rate))
    this.serial = 0
    this.settings = new Map()
  }
  message({ type, key, n, v, address, value }) {
    if (type === 'param') {
      this.settings.set(address, value)
      for (const voice of this.voices) voice.dsp.setAddress(address, value)
    }
    if (type === 'stop') {
      for (const voice of this.voices) voice.active = false
    }
    if (type === 'off') {
      for (const voice of this.voices) if (voice.active && voice.key === key) voice.release()
    }
    if (type === 'on') {
      const voices = this.voices
      // Retrigger in place, then prefer idle and releasing voices before stealing a held key.
      const voice =
        voices.find((x) => x.active && x.key === key) ??
        voices.find((x) => !x.active) ??
        voices.reduce((a, b) =>
          Boolean(a.key) !== Boolean(b.key) ? (a.key ? b : a) : a.order < b.order ? a : b,
        )
      voice.order = ++this.serial
      voice.start(key, n, v, this.settings)
    }
  }
  render(left, right) {
    for (const voice of this.voices) voice.mix(left, right)
    for (let i = 0; i < left.length; i++) {
      left[i] = Math.tanh(left[i] * 0.55)
      right[i] = Math.tanh(right[i] * 0.55)
    }
  }
}
