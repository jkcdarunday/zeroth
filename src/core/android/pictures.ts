import { call, envelope, fields, number } from './control'

/** A picture as it lies on the panel of the phone, four bytes for each point. Without a size the screen is off. */
export interface Picture { width: number; height: number; data: Uint8Array }
export interface Pictures { /** The window has drawn one. */ shown(): void; close(): void }
/** So many may be on their way to the window. More would only be seen too late. */
const AHEAD = 2

/** Puts messages together again. Each gets lies in `room`, which is used again once the message after the next begins. */
export function messages(got: (b: Buffer) => void): (b: Buffer) => void {
  const head = Buffer.alloc(5), rooms = [Buffer.alloc(0), Buffer.alloc(0)]
  let have = 0, body: Buffer | undefined, turn = 0
  return (b) => {
    for (let i = 0; i < b.length;) {
      const to = body ?? head, n = Math.min(to.length - have, b.length - i)
      b.copy(to, have, i, i + n); have += n; i += n
      if (have < to.length) return
      have = 0
      if (body) { const done = body; body = undefined; got(done) } else {
        const size = head.readUInt32BE(1); turn = 1 - turn
        if (rooms[turn]!.length < size) rooms[turn] = Buffer.allocUnsafeSlow(size)
        if (size) body = rooms[turn]!.subarray(0, size); else got(head.subarray(0, 0))
      }
    }
  }
}

/** The screen of the phone straight from the emulator, not compressed. Settles once the first picture is there. */
export async function openPictures(port: number, folders: string[], o: { /** Its longer side; 0 is all of it. */ side: number; /** At most so many each second; 0 is all of them. */ rate: number }, show: (p: Picture) => void, ended: () => void): Promise<Pictures> {
  let latest: Picture | undefined, away = 0, last = 0, timer: NodeJS.Timeout | undefined, first: (() => void) | undefined
  const line = await call(port, folders, 'streamScreenshot', () => { clearTimeout(timer); latest = undefined; first?.(); ended() })
  const offer = () => {
    if (!latest || away >= AHEAD || timer) return
    const wait = o.rate ? last + 1000 / o.rate - performance.now() : 0
    // The last one has to be shown as well, or an older one would stay.
    if (wait > 2) { timer = setTimeout(() => { timer = undefined; offer() }, wait); return }
    const p = latest; latest = undefined; away++; last = performance.now(); show(p)
  }
  line.stream.on('data', messages((b) => {
    const all = fields(b), kind = all.get(1), size = Buffer.isBuffer(kind) ? fields(kind) : new Map<number, number>(), data = all.get(4)
    const width = Number(size.get(3) ?? 0), height = Number(size.get(4) ?? 0)
    latest = Buffer.isBuffer(data) && width && data.length === width * height * 4 ? { width, height, data } : { width: 0, height: 0, data: new Uint8Array() }
    first?.(); offer()
  }))
  const came = new Promise<void>((ok) => { first = () => { first = undefined; ok() } }), late = setTimeout(line.close, 4000)
  line.stream.end(envelope(Buffer.concat([number(1, 1), ...(o.side ? [number(3, o.side), number(4, o.side)] : [])])))
  await came; clearTimeout(late)
  if (!line.open) throw new Error('The emulator gave no pictures.')
  return { shown() { away = Math.max(0, away - 1); offer() }, close: line.close }
}
