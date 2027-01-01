import type { LaterMerge } from '../shared/types'
import { forgeOf } from './forge'

/**
 * Merges pull requests once all of their checks have passed. Zeroth waits itself: GitHub and GitLab merge at once
 * where a repository does not demand its checks, even when one has failed.
 */
export class MergeLater {
  private timer?: NodeJS.Timeout
  private looking = false
  /** How many checks had all passed at the last look: some begin only after others. */
  private passed = new Map<LaterMerge, number>()
  constructor(private list: LaterMerge[], private save: (list: LaterMerge[]) => void, private minutes = 1) {}

  start() { this.timer = setInterval(() => void this.look(), this.minutes * 60_000) }
  stop() { clearInterval(this.timer) }
  get(project: string, number: number) { return this.list.find((m) => m.project === project && m.number === number) }
  set(project: string, number: number, want?: Pick<LaterMerge, 'method' | 'head'>) {
    this.list = [...this.list.filter((m) => m.project !== project || m.number !== number), ...(want ? [{ project, number, method: want.method, head: want.head }] : [])]
    this.save(this.list)
  }

  async look() {
    if (this.looking) return
    this.looking = true
    try { for (const m of this.list) await this.one(m).catch((e: Error) => { if (this.list.includes(m)) { m.trouble = e.message; this.save(this.list) } }) } finally { this.looking = false }
  }

  private async one(m: LaterMerge) {
    const on = await forgeOf(m.project), p = await on.viewPull(m.project, m.number)
    if (!this.list.includes(m)) return
    // What was pushed since was not looked at by the user.
    if (p.state !== 'OPEN' || p.head !== m.head) return this.set(m.project, m.number)
    if (!p.checks.length || p.checks.some((c) => c.state !== 'passed')) return void this.passed.delete(m)
    if (this.passed.get(m) !== p.checks.length) return void this.passed.set(m, p.checks.length)
    await on.mergePull(m.project, m.number, m.method, m.head)
    this.set(m.project, m.number)
  }
}
