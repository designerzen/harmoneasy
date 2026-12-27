// Faust's mono WASM ABI. Each voice owns its memory, including its delay lines.
export function controls(ui) {
  return ui.flatMap((item) => (item.items ? controls(item.items) : [item]))
}

export class DSP {
  constructor({ module, meta, tables }, rate) {
    const Sample = meta.compile_options.includes('-double') ? Float64Array : Float32Array
    const env = {}
    for (const { name } of WebAssembly.Module.imports(module)) {
      if (name === 'memory') env.memory = new WebAssembly.Memory({ initial: 80 })
      else env[name] = name === '_fmodf' ? (x, y) => x % y : Math[name.slice(1).replace(/f$/, '')]
    }
    this.api = new WebAssembly.Instance(module, { env }).exports
    const memory = this.api.memory ?? env.memory
    const bytes = Sample.BYTES_PER_ELEMENT
    this.ptr = Math.ceil(meta.size / 8) * 8
    this.outPtr = this.ptr + 4 * meta.inputs
    const count = meta.inputs + meta.outputs
    let cursor = this.ptr + Math.ceil(count / 2) * 8
    const end = cursor + count * 128 * bytes + (tables ? tables.byteLength + 256 : 0)
    if (end > memory.buffer.byteLength) memory.grow(Math.ceil((end - memory.buffer.byteLength) / 65536))
    const pointers = new Uint32Array(memory.buffer, this.ptr, count)
    const channels = Array.from(pointers, (_, i) => {
      pointers[i] = cursor
      const channel = new Sample(memory.buffer, cursor, 128)
      cursor += 128 * bytes
      return channel
    })
    this.inputs = channels.slice(0, meta.inputs)
    this.outputs = channels.slice(meta.inputs)
    this.params = new Map()
    this.byAddress = new Map()
    for (const item of controls(meta.ui)) {
      if (item.type === 'soundfile') {
        // Faust Soundfile struct: channel pointers, lengths, sample rates, offsets, channel count.
        const words = new Uint32Array(memory.buffer)
        words[item.index / 4] = cursor
        words.set([cursor + 20, cursor + 24, cursor + 88, cursor + 152, 1, cursor + 216], cursor / 4)
        for (let i = 0; i < 16; i++) {
          words[cursor / 4 + 6 + i] = 59985
          words[cursor / 4 + 22 + i] = rate
          words[cursor / 4 + 38 + i] = 59985 * i
        }
        new Float32Array(memory.buffer, cursor + 216, tables.length).set(tables)
      } else if (!item.type.endsWith('bargraph')) {
        this.byAddress.set(item.address, item)
        const key = item.address.split('/').pop()
        if (!this.params.has(key)) this.params.set(key, [])
        this.params.get(key).push(item)
      }
    }
    this.api.init(0, rate)
  }
  setAddress(address, value) {
    const p = this.byAddress.get(address)
    if (p) this.api.setParamValue(0, p.index, value)
  }
  set(name, value) {
    const params = this.params.get(name)
    if (params)
      for (const p of params)
        this.api.setParamValue(0, p.index, Math.max(p.min ?? 0, Math.min(p.max ?? 1, value)))
  }
  compute() {
    this.api.compute(0, 128, this.ptr, this.outPtr)
    return this.outputs
  }
}
