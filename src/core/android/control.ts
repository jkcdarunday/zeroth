import { readFile, readdir } from 'node:fs/promises'
import http2 from 'node:http2'
import path from 'node:path'

/** Numbers and lengths as Protocol Buffers write them. Only what a few messages need. */
const varint = (n: number) => { const out: number[] = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); out.push(n); return Buffer.from(out) }
export const number = (tag: number, n: number) => Buffer.concat([varint(tag << 3), varint(n)])
export const bytes = (tag: number, b: Buffer) => Buffer.concat([varint((tag << 3) | 2), varint(b.length), b])
/** One message with the head that gRPC gives it. */
export function envelope(body: Buffer): Buffer { const head = Buffer.alloc(5); head.writeUInt32BE(body.length, 1); return Buffer.concat([head, body]) }
/** The fields of a message, each as a number or as the bytes it lies in. */
export function fields(b: Buffer): Map<number, number | Buffer> {
  const out = new Map<number, number | Buffer>(); let i = 0
  const next = () => { let n = 0, k = 1; for (;;) { const x = b[i++]; if (x === undefined) throw new Error('A message of the emulator was cut off.'); n += (x & 127) * k; if (x < 128) return n; k *= 128 } }
  while (i < b.length) {
    const head = next(), tag = Math.floor(head / 8), kind = head % 8
    if (kind === 0) out.set(tag, next())
    else if (kind === 2) { const n = next(); out.set(tag, b.subarray(i, i + n)); i += n }
    else if (kind === 1 || kind === 5) i += kind === 1 ? 8 : 4
    else throw new Error('The emulator sent something unknown.')
  }
  return out
}

/** The key that the emulator wrote for its control port, in a folder that only the user can read. */
async function keyOf(port: number, folders: string[]): Promise<string> {
  for (const f of folders) for (const name of (await readdir(f).catch(() => [])).filter((n) => /^pid_\d+\.ini$/.test(n))) {
    const text = await readFile(path.join(f, name), 'utf8').catch(() => '')
    if (new RegExp(`^grpc\\.port=${port}\\s*$`, 'm').test(text)) { const key = /^grpc\.token=(\S+)/m.exec(text)?.[1]; if (key) return key }
  }
  throw new Error('The control port of the phone cannot be reached.')
}

/** A call to the emulator's control port, on a line of its own. `ended` comes once, however it ends. */
export async function call(port: number, folders: string[], method: string, ended: () => void) {
  const key = await keyOf(port, folders), room = 2 ** 26
  // Pictures are large, and with the usual window the emulator would wait after every few kilobytes.
  const line = http2.connect(`http://127.0.0.1:${port}`, { settings: { initialWindowSize: room } })
  let open = true
  const close = () => { if (!open) return; open = false; line.destroy(); ended() }
  line.on('connect', () => line.setLocalWindowSize(room)).on('error', close).on('close', close)
  const stream = line.request({ ':method': 'POST', ':path': `/android.emulation.control.EmulatorController/${method}`, 'content-type': 'application/grpc', te: 'trailers', authorization: `Bearer ${key}` })
  stream.on('error', close).on('close', close)
  return { stream, close, get open() { return open } }
}
