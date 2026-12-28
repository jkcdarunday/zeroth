import { readFile, readdir } from 'node:fs/promises'
import http2 from 'node:http2'
import path from 'node:path'

/** Numbers and lengths as Protocol Buffers write them. Only what one message needs. */
const varint = (n: number) => { const out: number[] = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); out.push(n); return Buffer.from(out) }
const number = (tag: number, n: number) => Buffer.concat([varint(tag << 3), varint(n)])
const bytes = (tag: number, b: Buffer) => Buffer.concat([varint((tag << 3) | 2), varint(b.length), b])
/** An `AudioPacket` of the emulator: one channel of 16 bits, played as it comes. */
export function packet(sound: Uint8Array, rate: number): Buffer {
  const body = Buffer.concat([bytes(1, Buffer.concat([number(1, rate), number(3, 1), number(4, 1)])), bytes(3, Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength))]), head = Buffer.alloc(5)
  head.writeUInt32BE(body.length, 1)
  return Buffer.concat([head, body])
}

/** The key that the emulator wrote for its control port, in a folder that only the user can read. */
async function keyOf(port: number, folders: string[]): Promise<string> {
  for (const f of folders) for (const name of (await readdir(f).catch(() => [])).filter((n) => /^pid_\d+\.ini$/.test(n))) {
    const text = await readFile(path.join(f, name), 'utf8').catch(() => '')
    if (new RegExp(`^grpc\\.port=${port}\\s*$`, 'm').test(text)) { const key = /^grpc\.token=(\S+)/m.exec(text)?.[1]; if (key) return key }
  }
  throw new Error('The microphone of the phone cannot be reached.')
}

/** Speaks into the microphone of the phone, through the control port of the emulator. */
export interface Mouth { say(sound: Uint8Array, rate: number): void; readonly open: boolean; close(): void }
export async function openMouth(port: number, folders: string[]): Promise<Mouth> {
  const key = await keyOf(port, folders), line = http2.connect(`http://127.0.0.1:${port}`)
  let open = true, late = 0
  const close = () => { if (!open) return; open = false; line.destroy() }
  line.on('error', close).on('close', close)
  const call = line.request({ ':method': 'POST', ':path': '/android.emulation.control.EmulatorController/injectAudio', 'content-type': 'application/grpc', te: 'trailers', authorization: `Bearer ${key}` })
  call.on('error', close).on('close', close).resume()
  return {
    get open() { return open }, close,
    // Sound that cannot be taken now is left out, since it would only be heard too late.
    say(sound, rate) { if (open && (call.writableLength < 200_000 || ++late % 50 === 0)) call.write(packet(sound, rate)) },
  }
}
