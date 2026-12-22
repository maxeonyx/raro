/** Text in, and out comes what every step came to. */
export function interpreter(wasm) {
  const module = new WebAssembly.Module(wasm)
  /** A new instance each time, so nothing that goes wrong in one run can reach the next. */
  return text => {
    const { memory, room_for, run, answer } = new WebAssembly.Instance(module, {}).exports
    const bytes = new TextEncoder().encode(text)
    const at = room_for(bytes.length)
    new Uint8Array(memory.buffer, at, bytes.length).set(bytes)
    const length = run(crypto.getRandomValues(new Uint32Array(1))[0])
    return JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, answer(), length)))
  }
}
