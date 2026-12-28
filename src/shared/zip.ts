const LARGEST = 150e6

/** The files of a zip archive, unpacked when asked for. */
export function readZip(data: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let end = data.length - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('This is not a zip archive.')
  const files = new Map<string, () => Promise<Uint8Array>>(), utf8 = new TextDecoder()
  let at = v.getUint32(end + 16, true)
  for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= data.length && v.getUint32(at, true) === 0x02014b50; n--) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), name = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true)
    files.set(utf8.decode(data.subarray(at + 46, at + 46 + name)), async () => {
      const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), packed = data.subarray(from, from + size)
      if (method === 0) return packed
      if (method !== 8) throw new Error('This archive is packed in an unusual way.')
      const parts: Uint8Array[] = []
      let total = 0
      const reader = new Blob([packed as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        // A small archive can hold an endless file.
        if ((total += r.value.length) > LARGEST) { await reader.cancel(); throw new Error('A part of this file is too large.') }
        parts.push(r.value)
      }
      const out = new Uint8Array(total)
      let to = 0
      for (const p of parts) { out.set(p, to); to += p.length }
      return out
    })
    at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true)
  }
  return files
}
export async function zipText(files: ReturnType<typeof readZip>, name: string): Promise<string> {
  const f = files.get(name)
  return f ? new TextDecoder().decode(await f()) : ''
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
/** Packs files into a zip archive, in the order given. */
export async function writeZip(files: [string, Uint8Array | string][]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [], list: Uint8Array[] = [], enc = new TextEncoder()
  let at = 0
  for (const [name, content] of files) {
    const raw = typeof content === 'string' ? enc.encode(content) : content, called = enc.encode(name)
    const packed = new Uint8Array(await new Response(new Blob([raw as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    let crc = 0xffffffff
    for (const b of raw) crc = CRC[(crc ^ b) & 255]! ^ (crc >>> 8)
    // Version, flags (names in UTF-8), method, time and date (1980), checksum, sizes, length of the name.
    const common = new DataView(new ArrayBuffer(26))
    common.setUint16(0, 20, true); common.setUint16(2, 0x800, true); common.setUint16(4, 8, true); common.setUint16(8, 0x21, true)
    common.setUint32(10, (crc ^ 0xffffffff) >>> 0, true); common.setUint32(14, packed.length, true); common.setUint32(18, raw.length, true); common.setUint16(22, called.length, true)
    const head = new Uint8Array(30), entry = new Uint8Array(46), tail = new DataView(entry.buffer)
    new DataView(head.buffer).setUint32(0, 0x04034b50, true); head.set(new Uint8Array(common.buffer), 4)
    tail.setUint32(0, 0x02014b50, true); tail.setUint16(4, 20, true); entry.set(new Uint8Array(common.buffer), 6); tail.setUint32(42, at, true)
    parts.push(head, called, packed); list.push(entry, called)
    at += 30 + called.length + packed.length
  }
  const size = list.reduce((n, p) => n + p.length, 0), end = new Uint8Array(22), v = new DataView(end.buffer)
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true)
  const out = new Uint8Array(at + size + 22)
  let to = 0
  for (const p of [...parts, ...list, end]) { out.set(p, to); to += p.length }
  return out
}
