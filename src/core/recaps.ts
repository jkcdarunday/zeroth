import type { Thread } from '../shared/types'
import type { Engine } from './engine'

const PROMPT = 'I have been away and come back to this conversation. In one or two plain sentences and at most 350 characters, remind me what we were doing, where it stands, and what comes next or waits for me. Use the language I write in. No heading, no list, no greeting.'
const LONGEST = 400

/** Sums up a thread once it has been quiet for a while, so that the user finds their way back into it. */
export class Recaps {
  private timers = new Map<string, NodeJS.Timeout>()
  constructor(private engine: Engine) {}

  /** A run has ended. */
  idle(t: Thread) {
    this.forget(t.id)
    const { on, minutes } = this.engine.settings.recap
    if (!on || t.parentId || !t.model) return
    // Short exchanges are read again faster than summed up.
    if (t.messages.filter((m) => m.role === 'user' && !m.synthetic).length < 3 && (t.took ?? 0) < 120_000) return
    this.wait(t.id, t.messages.at(-1)?.id, minutes * 60_000, 10)
  }
  forget(id: string) { clearTimeout(this.timers.get(id)); this.timers.delete(id) }
  stop() { for (const id of [...this.timers.keys()]) this.forget(id) }

  private wait(id: string, after: string | undefined, ms: number, tries: number) {
    const timer = setTimeout(() => void this.write(id, after, tries).catch(() => {}), ms)
    timer.unref()
    this.timers.set(id, timer)
  }
  private async write(id: string, after: string | undefined, tries: number) {
    this.timers.delete(id)
    const now = () => { const t = this.engine.listThreads().some((x) => x.id === id) ? this.engine.getThread(id) : undefined; return t && !this.engine.isRunning(id) && t.messages.at(-1)?.id === after && this.engine.settings.recap.on ? t : undefined }
    if (!after || !now()) return
    // Work goes first: most local servers do one thing at a time.
    if (this.engine.listThreads().some((t) => this.engine.isRunning(t.id))) { if (tries) this.wait(id, after, 60_000, tries - 1); return }
    const text = (await this.engine.aside(id, PROMPT, true)).replace(/\s+/g, ' ').trim()
    if (text && now()) this.engine.setRecap(id, { text: text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text, after, at: Date.now() })
  }
}
