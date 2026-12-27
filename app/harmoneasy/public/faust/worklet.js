import { Engine } from './engine.js'

class FaustProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super()
    this.engine = new Engine(processorOptions, sampleRate)
    this.port.onmessage = ({ data }) => {
      if (data.type === 'destroy') this.done = true
      else this.engine.message(data)
    }
    this.port.postMessage('ready')
  }
  process(_, outputs) {
    if (this.done) return false
    this.engine.render(...outputs[0])
    return true
  }
}
registerProcessor('audiobus-faust', FaustProcessor)
