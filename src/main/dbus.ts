import { type Socket, connect } from 'node:net'

// A small client for the session bus of Linux desktops, as far as desktop control needs it.

/** A value that carries its type, for a{sv}. */
export class Variant {
  readonly type: string
  readonly value: unknown
  constructor(type: string, value: unknown) { this.type = type; this.value = value }
}

const ALIGN: Record<string, number> = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, h: 4, s: 4, o: 4, g: 1, v: 1, a: 4, '(': 8, '{': 8 }

/** The first complete type of a signature. */
function one(sig: string): string {
  if (sig[0] === 'a') return 'a' + one(sig.slice(1))
  if (sig[0] !== '(' && sig[0] !== '{') return sig[0]!
  let depth = 0
  for (let i = 0; i < sig.length; i++) {
    if (sig[i] === '(' || sig[i] === '{') depth++
    if ((sig[i] === ')' || sig[i] === '}') && --depth === 0) return sig.slice(0, i + 1)
  }
  throw new Error('That is not a D-Bus type.')
}
function types(sig: string): string[] {
  const out: string[] = []
  for (let rest = sig; rest; rest = rest.slice(out.at(-1)!.length)) out.push(one(rest))
  return out
}

export function encode(sig: string, values: unknown[]): Buffer {
  let out = Buffer.alloc(0)
  const add = (b: Buffer) => { out = Buffer.concat([out, b]) }
  const pad = (n: number) => add(Buffer.alloc((n - (out.length % n)) % n))
  const num = (size: number, set: (b: Buffer) => void) => { pad(size); const b = Buffer.alloc(size); set(b); add(b) }
  const put = (t: string, v: any): void => {
    switch (t[0]) {
      case 'y': return num(1, (b) => b.writeUInt8(v))
      case 'b': return num(4, (b) => b.writeUInt32LE(v ? 1 : 0))
      case 'n': return num(2, (b) => b.writeInt16LE(v))
      case 'q': return num(2, (b) => b.writeUInt16LE(v))
      case 'i': return num(4, (b) => b.writeInt32LE(v))
      case 'u': case 'h': return num(4, (b) => b.writeUInt32LE(v))
      case 'x': return num(8, (b) => b.writeBigInt64LE(BigInt(v)))
      case 't': return num(8, (b) => b.writeBigUInt64LE(BigInt(v)))
      case 'd': return num(8, (b) => b.writeDoubleLE(v))
      case 's': case 'o': { const s = Buffer.from(String(v)); num(4, (b) => b.writeUInt32LE(s.length)); return add(Buffer.concat([s, Buffer.alloc(1)])) }
      case 'g': { const s = Buffer.from(String(v)); return add(Buffer.concat([Buffer.from([s.length]), s, Buffer.alloc(1)])) }
      case 'v': put('g', v.type); return put(v.type, v.value)
      case '(': pad(8); return types(t.slice(1, -1)).forEach((x, i) => put(x, v[i]))
      case 'a': {
        const item = t.slice(1), all: unknown[] = item[0] === '{' && !Array.isArray(v) ? Object.entries(v) : v
        num(4, () => {})
        const size = out.length - 4
        pad(ALIGN[item[0]!]!)
        const start = out.length
        for (const x of all) {
          if (item[0] === '{') { pad(8); types(item.slice(1, -1)).forEach((k, i) => put(k, (x as unknown[])[i])) } else put(item, x)
        }
        out.writeUInt32LE(out.length - start, size)
        return
      }
      default: throw new Error(`D-Bus type ${t} is not known.`)
    }
  }
  types(sig).forEach((t, i) => put(t, values[i]))
  return out
}

/** Variants come out as their plain value, and dictionaries as objects. */
export function decode(sig: string, data: Buffer, from = 0): { values: any[]; end: number } {
  let p = from
  const pad = (n: number) => { p += (n - (p % n)) % n }
  const num = <T>(size: number, get: (at: number) => T): T => { pad(size); const v = get(p); p += size; return v }
  const take = (t: string): any => {
    switch (t[0]) {
      case 'y': return num(1, (i) => data.readUInt8(i))
      case 'b': return num(4, (i) => data.readUInt32LE(i) !== 0)
      case 'n': return num(2, (i) => data.readInt16LE(i))
      case 'q': return num(2, (i) => data.readUInt16LE(i))
      case 'i': return num(4, (i) => data.readInt32LE(i))
      case 'u': case 'h': return num(4, (i) => data.readUInt32LE(i))
      case 'x': return num(8, (i) => data.readBigInt64LE(i))
      case 't': return num(8, (i) => data.readBigUInt64LE(i))
      case 'd': return num(8, (i) => data.readDoubleLE(i))
      case 's': case 'o': { const n = num(4, (i) => data.readUInt32LE(i)), s = data.toString('utf8', p, p + n); p += n + 1; return s }
      case 'g': { const n = data.readUInt8(p++), s = data.toString('utf8', p, p + n); p += n + 1; return s }
      case 'v': return take(take('g'))
      case '(': pad(8); return types(t.slice(1, -1)).map(take)
      case 'a': {
        const item = t.slice(1), n = num(4, (i) => data.readUInt32LE(i))
        pad(ALIGN[item[0]!]!)
        const end = p + n, all: any[] = []
        while (p < end) {
          if (item[0] === '{') { pad(8); all.push(types(item.slice(1, -1)).map(take)) } else all.push(take(item))
        }
        return item[0] === '{' ? Object.fromEntries(all) : all
      }
      default: throw new Error(`D-Bus type ${t} is not known.`)
    }
  }
  return { values: types(sig).map(take), end: p }
}

export interface Message { type: number; serial: number; path?: string; iface?: string; member?: string; error?: string; reply?: number; sender?: string; body: any[] }
const CALL = 1, RETURN = 2, ERROR = 3

export class Bus {
  /** Our address on the bus, such as :1.42. */
  name = ''
  /** Signals, and calls from other programs. */
  onMessage: (m: Message) => void = () => {}
  private serial = 0
  private waiting = new Map<number, { ok(v: any[]): void; no(e: Error): void }>()
  private data: Buffer = Buffer.alloc(0)
  private socket: Socket
  private constructor(socket: Socket) { this.socket = socket }

  static async open(address = process.env.DBUS_SESSION_BUS_ADDRESS ?? `unix:path=${process.env.XDG_RUNTIME_DIR}/bus`): Promise<Bus> {
    const m = /unix:(?:[^;]*,)?(path|abstract)=([^,;]+)/.exec(address)
    if (!m) throw new Error('The session bus was not found.')
    const file = decodeURIComponent(m[2]!), socket = connect(m[1] === 'path' ? file : `\0${file}`)
    await new Promise<void>((ok, no) => { socket.once('connect', ok); socket.once('error', no) })
    const bus = new Bus(socket)
    socket.write(`\0AUTH EXTERNAL ${Buffer.from(String(process.getuid!())).toString('hex')}\r\n`)
    await new Promise<void>((ok, no) => {
      let line = ''
      const read = (d: Buffer) => {
        line += d.toString('latin1')
        if (!line.includes('\r\n')) return
        socket.off('data', read)
        if (line.startsWith('OK')) ok()
        else no(new Error('The session bus refused the connection.'))
      }
      socket.on('data', read)
      socket.once('close', () => no(new Error('The session bus closed the connection.')))
    })
    socket.write('BEGIN\r\n')
    socket.on('data', (d: Buffer) => bus.read(d))
    socket.on('error', () => {})
    socket.on('close', () => bus.fail())
    bus.name = (await bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'Hello'))[0]
    return bus
  }
  get closed(): boolean { return this.socket.destroyed }
  close(): void { this.socket.destroy() }
  private fail() { for (const w of this.waiting.values()) w.no(new Error('The session bus is gone.')); this.waiting.clear() }

  private send(type: number, flags: number, fields: [number, Variant][], sig: string, args: unknown[]): number {
    const body = encode(sig, args), serial = ++this.serial
    if (sig) fields.push([8, new Variant('g', sig)])
    const head = encode('yyyyuua(yv)', [0x6c, type, flags, 1, body.length, serial, fields])
    this.socket.write(Buffer.concat([head, Buffer.alloc((8 - (head.length % 8)) % 8), body]))
    return serial
  }
  call(to: string, path: string, iface: string, member: string, sig = '', args: unknown[] = [], ms = 10_000): Promise<any[]> {
    return new Promise((ok, no) => {
      if (this.closed) return no(new Error('The session bus is gone.'))
      const id = this.send(CALL, 0, [[1, new Variant('o', path)], [2, new Variant('s', iface)], [3, new Variant('s', member)], [6, new Variant('s', to)]], sig, args)
      const timer = setTimeout(() => { this.waiting.delete(id); no(new Error(`${member} got no answer.`)) }, ms)
      this.waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v) }, no: (e) => { clearTimeout(timer); no(e) } })
    })
  }
  private read(d: Buffer) {
    this.data = Buffer.concat([this.data, d])
    while (this.data.length >= 16) {
      const fields = this.data.readUInt32LE(12), head = 16 + fields + ((8 - (fields % 8)) % 8), size = head + this.data.readUInt32LE(4)
      if (this.data.length < size) return
      const raw = this.data.subarray(0, size)
      this.data = this.data.subarray(size)
      // Every desktop runs on little-endian machines now.
      if (raw[0] !== 0x6c) { this.close(); return }
      const f = new Map<number, any>(decode('a(yv)', raw, 12).values[0])
      const m: Message = { type: raw[1]!, serial: raw.readUInt32LE(8), path: f.get(1), iface: f.get(2), member: f.get(3), error: f.get(4), reply: f.get(5), sender: f.get(7), body: decode(f.get(8) ?? '', Buffer.from(raw.subarray(head))).values }
      const w = this.waiting.get(m.reply ?? 0)
      if (m.type === RETURN || m.type === ERROR) {
        this.waiting.delete(m.reply ?? 0)
        if (m.type === RETURN) w?.ok(m.body)
        else w?.no(new Error(String(m.body[0] ?? m.error)))
        continue
      }
      if (m.type === CALL && !(raw[2]! & 1)) this.send(RETURN, 1, [[5, new Variant('u', m.serial)], [6, new Variant('s', m.sender)]], '', [])
      this.onMessage(m)
    }
  }
}
