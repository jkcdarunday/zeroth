import type { NativeImage } from 'electron'
import type { AgentBrowser } from './browser'

interface Way { x: number; y: number }
/** One phone that looks at the pages of a thread. */
interface Watch {
  thread: string
  width: number
  send(data: Buffer): void
  sent: number
  seen: number
  /** When each picture left, and how long the quickest took to be confirmed. */
  times: Map<number, number>
  quickest: number
  level: number
  calm: number
  /** How far the finger has gone in all, and how far the page has come with it. */
  want: Way
  done: Way
  /** Where the finger came down, and where the last step was made. */
  touch: Way
  at?: Way
  working?: Promise<void>
  /** A picture and a step must not overlap, or the picture would show another place than it says. */
  lock: Promise<unknown>
  stir(): void
}

/** From sharp to small, for slow connections. */
const LEVELS = [{ quality: 82, scale: 1 }, { quality: 60, scale: 1 }, { quality: 45, scale: .75 }, { quality: 35, scale: .55 }]
/** So many may be on their way. Waiting for each would allow only one for every round trip, and more would pile up on a slow line. */
const AHEAD = 6
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Sends the page in sight to phones as pictures, as it changes. */
export class PageStream {
  private all = new Map<string, Watch>()
  constructor(private page: (thread: string) => AgentBrowser | undefined) {}

  /** `as` is a name that the phone made up for this look. Returns what ends it. */
  start(thread: string, as: string, width: number, send: (data: Buffer) => void): () => void {
    const w: Watch = { thread, width: Math.max(200, Math.min(4000, width || 1200)), send, sent: 0, seen: 0, times: new Map(), quickest: Infinity, level: 1, calm: 0, want: { x: 0, y: 0 }, done: { x: 0, y: 0 }, touch: { x: 0, y: 0 }, lock: Promise.resolve(), stir: () => {} }
    this.all.set(as, w)
    void this.run(as, w)
    return () => { if (this.all.get(as) === w) this.all.delete(as); w.stir() }
  }
  seen(as: string, n: number) {
    const w = this.all.get(as), left = w?.times.get(n)
    if (!w || n <= w.seen || n > w.sent) return
    w.seen = n
    for (const k of w.times.keys()) if (k <= n) w.times.delete(k)
    if (left) {
      const took = performance.now() - left
      w.quickest = Math.min(w.quickest, took)
      if (took > w.quickest + 200) { w.level = Math.min(LEVELS.length - 1, w.level + 1); w.calm = 0 } else if (took < w.quickest + 70 && ++w.calm > 25) { w.level = Math.max(0, w.level - 1); w.calm = 0 }
    }
    w.stir()
  }
  /** Something was done to the page, so it is worth looking at once. */
  stir(thread: string) { for (const w of this.all.values()) if (w.thread === thread) w.stir() }

  /** `to` is the whole way since the look began, so that nothing is lost or done twice when requests overtake each other. */
  async drag(as: string, to: Way, at: Way, n: number) {
    const w = this.all.get(as) as (Watch & { n?: number }) | undefined
    if (!w || n <= (w.n ?? 0)) return
    w.n = n; w.want = to; w.touch = at
    // Begins only after it is noted as working, since it may have nothing to do and be over at once.
    w.working ??= Promise.resolve().then(async () => {
      try {
        while (w.want.x !== w.done.x || w.want.y !== w.done.y) {
          await this.alone(w, async () => {
            const goal = w.want, at = w.touch, fresh = w.at?.x !== at.x || w.at?.y !== at.y
            w.at = at
            await (this.page(w.thread)?.drag({ x: goal.x - w.done.x, y: goal.y - w.done.y }, at, fresh) ?? Promise.resolve()).finally(() => { w.done = goal })
          })
          w.stir()
        }
      } finally { w.working = undefined }
    })
    await w.working
  }
  private alone<T>(w: Watch, work: () => Promise<T>): Promise<T> { const next = w.lock.then(work, work); w.lock = next.catch(() => {}); return next }

  private async run(as: string, w: Watch) {
    let last: Buffer | undefined, told = w.done, changed = performance.now(), sharp = false, woken = false, wake = () => {}
    const there = () => this.all.get(as) === w, pause = (ms: number) => new Promise<void>((r) => { if (woken) { woken = false; return r() } const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r() } })
    w.stir = () => { woken = true; wake() }
    while (there()) {
      if (w.sent - w.seen >= AHEAD) { await pause(3000); continue }
      const began = performance.now()
      try {
        let done = w.done
        const b = this.page(w.thread)
        if (!b) { await pause(500); continue }
        const now = await this.alone(w, () => { done = w.done; return b.glance() }), bits = now.toBitmap(), other = !last || !bits.equals(last)
        if (!there()) return
        if (other) { changed = began; last = bits }
        // Once it stands still, the same again in full.
        if (other || (!sharp && began - changed > 250)) { sharp = !other; this.picture(w, now, sharp ? LEVELS[0]! : LEVELS[w.level]!, told = done) }
        // At an edge the finger goes on and the page does not. The phone has to hear that too, or its picture stays where the finger left it.
        else if (done !== told) this.send(w, Buffer.alloc(0), told = done)
        // A page in the user's own Chrome is asked for a full picture each time.
        const rest = b.external ? 700 : sharp && began - changed > 1000 ? 200 : 33
        woken = false
        await pause(Math.max(4, rest - (performance.now() - began)))
      } catch { await sleep(500) }
    }
  }
  private picture(w: Watch, full: NativeImage, { quality, scale }: (typeof LEVELS)[number], done: Way) {
    const size = full.getSize(), width = Math.round(Math.min(size.width, w.width) * scale), data = (width < size.width ? full.resize({ width, quality: 'good' }) : full).toJPEG(quality)
    w.times.set(w.sent + 1, performance.now())
    this.send(w, data, done)
  }
  /** Without data it is still the picture from before. */
  private send(w: Watch, data: Buffer, done: Way) {
    const meta = Buffer.from(JSON.stringify({ n: ++w.sent, done })), head = Buffer.alloc(8)
    head.writeUInt32BE(meta.length, 0); head.writeUInt32BE(data.length, 4)
    w.send(Buffer.concat([head, meta, data]))
  }
}
