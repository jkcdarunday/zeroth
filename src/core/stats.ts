import type { Statistics } from '../shared/types'

const day = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** What was used on which day. Stays on this computer and holds no text besides the title of the longest run. */
export class Stats {
  constructor(private data: Statistics, private save: (s: Statistics) => void) {}
  private today(now: number) { return (this.data.days[day(now)] ??= { read: 0, written: 0, runs: 0, ms: 0 }) }
  used(read: number, written: number, now = Date.now()) {
    const d = this.today(now)
    d.read += read
    d.written += written
    this.save(this.data)
  }
  ran(title: string, ms: number, now = Date.now()) {
    const d = this.today(now)
    d.runs++
    d.ms += ms
    if (ms > (this.data.longest?.ms ?? 0)) this.data.longest = { title, ms, at: now }
    this.save(this.data)
  }
  get = (): Statistics => this.data
}

/** Days in a row with a run, up to today or yesterday, and the most there ever were. */
export function streaks(days: Statistics['days'], now = Date.now()): { current: number; best: number } {
  const used = new Set(Object.entries(days).filter(([, d]) => d.runs).map(([k]) => k))
  const back = (at: number) => { const d = new Date(at); d.setDate(d.getDate() - 1); return d.getTime() }
  const run = (from: number) => { let n = 0; for (let at = from; used.has(day(at)); at = back(at)) n++; return n }
  return { current: used.has(day(now)) ? run(now) : run(back(now)), best: Math.max(0, ...[...used].map((k) => run(new Date(`${k}T12:00`).getTime()))) }
}
