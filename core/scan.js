'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
let compiled

// Separate, read-only snapshot. The original buffer remains the only source
// for parsing and saving. Larger archives use the low-memory JS path.
function scanner(bytes) {
  if (bytes.length > 768 * 1024 * 1024 || os.freemem() < bytes.length + 1024 ** 3 ||
      process.env.FM27_JS_SCAN === '1') return null
  try {
    compiled ??= new WebAssembly.Module(fs.readFileSync(path.join(__dirname, 'scan.wasm')))
    const scan = new WebAssembly.Instance(compiled).exports
    const offset = 131072 // two pages reserved for the module's stack
    const pages = Math.ceil((offset + bytes.length) / 65536)
    scan.memory.grow(pages - scan.memory.buffer.byteLength / 65536)
    new Uint8Array(scan.memory.buffer, offset, bytes.length).set(bytes)
    return scan
  } catch {
    return null
  }
}
module.exports = { scanner }
