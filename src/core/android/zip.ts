import { createWriteStream } from 'node:fs'
import { type FileHandle, chmod, mkdir, open, symlink } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createInflateRaw } from 'node:zlib'

interface Entry { name: string; method: number; packed: number; at: number; mode: number }
const reader = (file: FileHandle) => async (at: number, length: number) => { const b = Buffer.alloc(length), { bytesRead } = await file.read(b, 0, length, at); if (bytesRead < length) throw new Error('The archive is incomplete.'); return b }
async function entriesOf(file: FileHandle): Promise<Entry[]> {
  const read = reader(file)
  const { size } = await file.stat(), tail = await read(Math.max(0, size - 66_000), Math.min(size, 66_000)), end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0) throw new Error('This is not an archive.')
  let count = tail.readUInt16LE(end + 10), length = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16)
  if (count === 0xffff || start === 0xffffffff || length === 0xffffffff) {
    const more = await read(Number(tail.readBigUInt64LE(end - 20 + 8)), 56)
    count = Number(more.readBigUInt64LE(32)); length = Number(more.readBigUInt64LE(40)); start = Number(more.readBigUInt64LE(48))
  }
  const list = await read(start, length), entries: Entry[] = []
  for (let i = 0, p = 0; i < count; i++) {
    const nameLength = list.readUInt16LE(p + 28), extra = list.readUInt16LE(p + 30), comment = list.readUInt16LE(p + 32), name = list.subarray(p + 46, p + 46 + nameLength).toString('utf8')
    let packed = list.readUInt32LE(p + 20), full = list.readUInt32LE(p + 24), at = list.readUInt32LE(p + 42)
    // Sizes beyond 4 GB are in a field of their own, only those that did not fit.
    for (let q = p + 46 + nameLength; q < p + 46 + nameLength + extra; q += 4 + list.readUInt16LE(q + 2)) if (list.readUInt16LE(q) === 1) {
      let r = q + 4
      const next = () => { const v = Number(list.readBigUInt64LE(r)); r += 8; return v }
      if (full === 0xffffffff) full = next()
      if (packed === 0xffffffff) packed = next()
      if (at === 0xffffffff) at = next()
    }
    entries.push({ name, method: list.readUInt16LE(p + 10), packed, at, mode: list.readUInt32LE(p + 38) >>> 16 })
    p += 46 + nameLength + extra + comment
  }
  return entries
}
/** The processors that the libraries of an app are made for; none when it has no libraries. */
export async function processorsOf(apk: string): Promise<string[]> {
  const file = await open(apk, 'r')
  try { return [...new Set((await entriesOf(file)).flatMap((e) => /^lib\/([^/]+)\/[^/]+\.so$/.exec(e.name)?.[1] ?? []))] } finally { await file.close() }
}

/** Unpacks archives of several gigabytes with little memory, the same way on every system. `tar` reads them only on some. */
export async function unzip(archive: string, to: string, step: (done: number, total: number) => void, signal: AbortSignal) {
  const file = await open(archive, 'r'), read = reader(file)
  try {
    const entries = await entriesOf(file), root = path.resolve(to), links: [string, string][] = [], total = entries.reduce((n, e) => n + e.packed, 0)
    let done = 0
    for (const e of entries) {
      signal.throwIfAborted()
      const target = path.resolve(root, e.name)
      if (target !== root && !target.startsWith(root + path.sep)) throw new Error('The archive wants to write outside its folder.')
      if (e.name.endsWith('/')) { await mkdir(target, { recursive: true }); continue }
      await mkdir(path.dirname(target), { recursive: true })
      const head = await read(e.at, 30), from = e.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
      if ((e.mode & 0o170000) === 0o120000) { links.push([target, await linkOf(e, from)]); continue }
      if (!e.packed) { await (await open(target, 'w')).close() } else {
        const source = file.createReadStream({ start: from, end: from + e.packed - 1, autoClose: false, highWaterMark: 1 << 20 })
        source.on('data', (b) => { done += b.length; step(done, total) })
        if (e.method === 8) await pipeline(source, createInflateRaw(), createWriteStream(target), { signal })
        else if (e.method === 0) await pipeline(source, createWriteStream(target), { signal })
        else throw new Error('The archive is packed in an unknown way.')
      }
      if (e.mode & 0o111 && process.platform !== 'win32') await chmod(target, e.mode & 0o777)
    }
    async function linkOf(e: { method: number; packed: number }, from: number) {
      const raw = await read(from, e.packed)
      return (e.method === 8 ? (await import('node:zlib')).inflateRawSync(raw) : raw).toString('utf8')
    }
    // Last, so that nothing is written through them.
    for (const [at, where] of links) {
      if (!path.resolve(path.dirname(at), where).startsWith(root + path.sep)) throw new Error('The archive has a link that leads outside its folder.')
      await symlink(where, at).catch((x: NodeJS.ErrnoException) => { if (x.code !== 'EEXIST') throw x })
    }
  } finally { await file.close() }
}
