/**
 * Carries many streams over one connection. Each connection through a router has to be fought for, and on mobile
 * networks only one can be at a time, so everything goes through the first.
 * A frame is: number of the stream (4 bytes), kind (1), length (4), data. Runs in Bare on the phone and in Node on the computer.
 */
const OPEN = 1, DATA = 2, END = 3, CLOSE = 4, MORE = 5, POKE = 6, WINDOW = 1024 * 1024, PIECE = 64 * 1024, MOST = 200
/**
 * Milliseconds between looks at a link that owes an answer, and after how many without a single packet it counts as dead.
 * Usually the transport finds that out first. Where half of all packets are lost, a link can be quiet for 10 seconds and live.
 */
const LOOK = 500, PATIENCE = 40, DOUBT = 6

export class Mux {
  /** `link` is a duplex of bytes. `take` gets what the other side opens, if it may. */
  constructor(link, { take, closed = () => {} } = {}) {
    Object.assign(this, { link, take, closed, streams: new Map(), next: 1, rest: Buffer.alloc(0), over: false, patience: PATIENCE })
    link.on('data', (b) => { try { this.read(b) } catch (e) { this.destroy(e.message) } })
    link.on('error', () => this.destroy()); link.on('close', () => this.destroy())
  }
  open(on) { const s = new Line(this, this.next++, on); this.streams.set(s.id, s); this.send(s.id, OPEN); return s }
  send(id, kind, data) {
    if (this.over) return
    const head = Buffer.alloc(9); head.writeUInt32BE(id, 0); head[4] = kind; head.writeUInt32BE(data ? data.length : 0, 5)
    this.link.write(data ? Buffer.concat([head, data]) : head)
    this.watch()
  }
  /**
   * Looks after what was sent until the other side has it. When nothing comes back, as after a lost packet, a small one
   * more makes the transport notice what is missing, long before it would by itself. Nothing at all for a while means
   * that the link is dead, as when a phone changes its network: nobody says so then.
   */
  watch() {
    const packets = () => this.link.rawStream?.packetsReceived
    if (this.timer || packets() === undefined) return
    let had = packets(), quiet = 0
    this.timer = setInterval(() => {
      // Looks are counted instead of time, which goes on while a phone sleeps.
      if (packets() === had) quiet++; else { had = packets(); quiet = 0; this.patience = PATIENCE }
      if (!this.link.rawStream?.inflight) return this.calm()
      if (quiet >= this.patience) return this.destroy('silent')
      if (quiet) this.send(0, POKE)
    }, LOOK)
  }
  calm() { clearInterval(this.timer); this.timer = undefined }
  /** The network may be another one now, so the link has to prove itself soon. */
  doubt() { this.calm(); this.patience = DOUBT; this.send(0, POKE) }
  read(b) {
    this.rest = this.rest.length ? Buffer.concat([this.rest, b]) : b
    while (this.rest.length >= 9) {
      const length = this.rest.readUInt32BE(5)
      if (length > PIECE) throw new Error('A frame is too long.')
      if (this.rest.length < 9 + length) return
      const id = this.rest.readUInt32BE(0), kind = this.rest[4], data = this.rest.subarray(9, 9 + length)
      this.rest = this.rest.subarray(9 + length)
      this.frame(id, kind, data)
    }
  }
  frame(id, kind, data) {
    let s = this.streams.get(id)
    if (kind === OPEN) {
      if (s || !this.take || this.streams.size >= MOST) return this.send(id, CLOSE)
      s = new Line(this, id, {}); this.streams.set(id, s); return this.take(s)
    }
    if (!s) return
    if (kind === DATA) { s.owed += data.length; if (s.owed > WINDOW + PIECE) throw new Error('More than was allowed.'); s.on.data?.(data) }
    else if (kind === END) s.on.end?.()
    else if (kind === MORE) { s.room += data.readUInt32BE(0); s.flush() }
    else if (kind === CLOSE) s.gone()
  }
  destroy(why) {
    if (this.over) return
    this.over = true
    this.calm()
    for (const s of [...this.streams.values()]) s.gone()
    this.link.destroy(); this.closed(why)
  }
}

/** One of the streams. What was passed on is reported with `used`, so that a slow reader holds back only its own stream. */
class Line {
  constructor(mux, id, on) { Object.assign(this, { mux, id, on, room: WINDOW, owed: 0, free: 0, waiting: [], ending: false, over: false }) }
  /** False while the other side has to catch up; then `drain` follows. */
  write(b) { for (let i = 0; i < b.length; i += PIECE) this.waiting.push(b.subarray(i, i + PIECE)); this.flush(true); return !this.waiting.length }
  flush(quiet) {
    const had = this.waiting.length
    while (this.waiting.length && this.room >= this.waiting[0].length) { const b = this.waiting.shift(); this.room -= b.length; this.mux.send(this.id, DATA, b) }
    if (this.waiting.length || this.over) return
    if (this.ending) { this.ending = false; this.mux.send(this.id, END) }
    if (had && !quiet) this.on.drain?.()
  }
  used(n) {
    this.owed -= n; this.free += n
    if (this.free < WINDOW / 4 || this.over) return
    const b = Buffer.alloc(4); b.writeUInt32BE(this.free, 0); this.free = 0; this.mux.send(this.id, MORE, b)
  }
  end() { this.ending = true; this.flush(true) }
  close() { if (!this.over) { this.mux.send(this.id, CLOSE); this.gone() } }
  gone() { if (this.over) return; this.over = true; this.mux.streams.delete(this.id); this.on.close?.() }
}
