import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type Dot, type DotChange, type DotLook, type DotNote, NEW_LOOK } from '../shared/dots'
import type { Thread } from '../shared/types'
import type { Engine } from './engine'
import { nextRun, parseSchedule } from './schedule'
import { type Tool, str } from './tools/types'

const QUIET = 'Nothing new.'

/** Assistants that last: they wake by themselves, keep notes, and direct other threads. */
export class Dots {
  private list: Dot[] = []
  private timer?: ReturnType<typeof setInterval>
  /** Those woken by the clock, whose silence is no news. */
  private woken = new Set<string>()

  constructor(private dir: string, private engine: Engine, private changed: (dots: Dot[]) => void) {}

  async start() {
    try { this.list = JSON.parse(await readFile(path.join(this.dir, 'dots.json'), 'utf8')) as Dot[] } catch {}
    this.timer = setInterval(() => void this.tick(Date.now()), 20_000)
  }
  stop() { clearInterval(this.timer) }
  all = () => this.list
  of = (threadId: string) => this.list.find((d) => d.threadId === threadId)

  private save() { void mkdir(this.dir, { recursive: true, mode: 0o700 }).then(() => writeFile(path.join(this.dir, 'dots.json'), JSON.stringify(this.list), { mode: 0o600 })).catch((e: Error) => console.error('assistants', e.message)); this.changed(this.list) }
  private note(d: Dot, kind: DotNote['kind'], text: string, threadId?: string) { d.activity = [...d.activity.slice(-199), { at: Date.now(), kind, text: text.slice(0, 600), ...(threadId && { threadId }) }] }

  async create(name: string, look: DotLook = NEW_LOOK): Promise<Dot> {
    const folder = path.join(this.dir, randomUUID().slice(0, 8))
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const t = await this.engine.createThread(folder, { loose: true })
    const d: Dot = { id: randomUUID(), name: name.trim().slice(0, 40) || 'Assistant', look, threadId: t.id, instructions: '', rules: { alone: '', told: '', ask: '', never: '' }, notes: '', wakes: [], every: 0, quiet: { on: true, from: 22, to: 8 }, paused: false, made: Date.now(), activity: [], started: [] }
    t.lasting = true
    this.engine.updateThread(t.id, { title: d.name, pinned: false })
    this.list.push(d)
    this.save()
    return d
  }
  change(id: string, c: DotChange) {
    const d = this.list.find((x) => x.id === id)
    if (!d) throw new Error('That assistant is gone.')
    // Asked for from phones too, which must not give it the thread of another.
    for (const k of ['name', 'look', 'instructions', 'rules', 'notes', 'every', 'quiet', 'paused'] as const) if (c[k] !== undefined) Object.assign(d, { [k]: c[k] })
    if (c.name) this.engine.updateThread(d.threadId, { title: c.name.slice(0, 40) })
    // Also when it only waits for another thread, whose answer would wake it.
    if (c.paused) this.engine.stop(d.threadId, true)
    this.save()
  }
  cancelWake(id: string, wake: string) { const d = this.list.find((x) => x.id === id); if (d) { d.wakes = d.wakes.filter((w) => w.id !== wake); this.save() } }
  async remove(id: string) {
    const d = this.list.find((x) => x.id === id)
    if (!d) return
    this.list = this.list.filter((x) => x !== d)
    this.save()
    await this.engine.deleteThread(d.threadId).catch(() => {})
  }

  /** Goes into the system prompt. The notes are those of the moment it is built, and do not make it be built again. */
  persona(t: Thread): { key: string; text: string } | undefined {
    const d = this.of(t.id)
    if (!d) return undefined
    const r = Object.entries({ 'Do by yourself': d.rules.alone, 'Do only when told to': d.rules.told, 'Ask first': d.rules.ask, 'Leave to the user': d.rules.never }).filter(([, v]) => v.trim()).map(([k, v]) => `${k}: ${v.trim()}`)
    const text = `You are ${d.name}, the user's lasting assistant. This is one conversation that goes on for weeks. You keep track of what the user cares about, start and direct threads in their projects for real work instead of doing it here, and come back to things at the right time.
- With own_time you set when you wake, read and rewrite your notes, and tell what you did. Wake yourself to follow up on what you promised or are waiting for.
- Your notes are what you keep when this conversation is shortened. Keep them short and current: what the user wants, open matters, what you learned. No passwords.
- Use manage_threads with "project" to work in any project of the user, and past_threads to look up earlier work. You hear when a thread that you started ends.
- When you wake and nothing needs the user, answer exactly "${QUIET}" They are told only of anything else.
- Be brief. Suggest rather than act where you are not sure that it is wanted.${d.instructions.trim() ? `\n\nFrom the user:\n${d.instructions.trim()}` : ''}${r.length ? `\n\n${r.join('\n')}` : ''}`
    return { key: text, text: `${text}\n\nYour notes, as of now:\n${d.notes.trim() || '(none yet)'}` }
  }

  toolsFor(id: string): Tool[] {
    const d = this.of(id)
    if (!d) return []
    const s = (description: string) => ({ type: 'string', description })
    return [{
      name: 'own_time',
      description: 'Your own clock and notes. "wake": wake up at "when" with "text" as the reason. "wakes": list them. "cancel": drop one by "id". "read_notes" and "write_notes" (text replaces all of them). "did": tell the user in one line what you have done, for your activity list. "needs": the same for something that needs them.',
      parameters: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['wake', 'wakes', 'cancel', 'read_notes', 'write_notes', 'did', 'needs'] }, when: s('Such as "in 40 minutes", "at 18:30", "tomorrow at 9:00", "monday at 8:00", or a date and time'), text: s('Reason, notes or line'), id: s('For cancel') } },
      run: async (args) => {
        const action = str(args, 'action'), text = args.text === undefined ? '' : str(args, 'text')
        const line = (w: Dot['wakes'][number]) => `${w.id.slice(0, 6)} ${new Date(w.at).toLocaleString()}: ${w.why}`
        if (action === 'wakes') return { text: d.wakes.map(line).join('\n') || 'None.' }
        if (action === 'read_notes') return { text: d.notes || '(none yet)' }
        if (action === 'write_notes') { d.notes = text.slice(0, 12_000); this.save(); return { text: text.length > 12_000 ? 'Kept the first 12000 characters. Shorten them.' : 'Kept.' } }
        if (action === 'did' || action === 'needs') { this.note(d, action, text); this.save(); return { text: 'Noted.' } }
        if (action === 'cancel') { const w = d.wakes.find((x) => x.id.startsWith(str(args, 'id'))); if (!w) throw new Error('There is no such time.'); this.cancelWake(d.id, w.id); return { text: 'Dropped.' } }
        if (action !== 'wake') throw new Error('Unknown action')
        const at = moment(str(args, 'when'), Date.now())
        if (d.wakes.length >= 30) throw new Error('You have 30 times already. Cancel some.')
        const w = { id: randomUUID(), at, why: text.slice(0, 500) || 'You wanted to wake now.' }
        d.wakes = [...d.wakes, w].sort((a, b) => a.at - b.at)
        this.save()
        return { text: line(w) }
      },
    }]
  }

  /** A thread began at the wish of an assistant. */
  began(by: string, threadId: string) { const d = this.of(by); if (d) { d.started = [...d.started, threadId].slice(-60); this.note(d, 'did', `Started “${this.engine.getThread(threadId).title}”`, threadId); this.save() } }

  /** A run ended. True when it is nothing to tell the user of. */
  idle(t: Thread, failed: boolean): boolean {
    const last = t.messages.findLast((m) => m.role === 'assistant')?.text.trim() ?? '', d = this.of(t.id)
    if (d) {
      const quiet = this.woken.delete(t.id) && !failed && last.replace(/[.\s"]+$/, '') === QUIET.slice(0, -1)
      if (failed) this.note(d, 'needs', 'Stopped with an error.')
      this.save()
      return quiet
    }
    for (const x of this.list) if (x.started.includes(t.id) && !x.paused && !t.owes?.some((o) => o.to === x.threadId)) void this.tell(x, `The thread "${t.title}" (${t.id.slice(0, 8)}), which you started, ${failed ? 'stopped with an error' : t.planDoc?.status === 'waiting' ? 'has a plan that waits for the user' : 'has finished'}. Its last words:\n\n${last.slice(0, 4000)}`, true)
    return false
  }

  private async tell(d: Dot, text: string, echo = false) {
    this.woken.add(d.threadId)
    await this.engine.send(d.threadId, `[${new Date().toLocaleString()}] ${text}`, [], { queue: true, wake: true, echo }).catch((e: Error) => { this.note(d, 'needs', `Could not wake: ${e.message}`); this.save() })
  }
  private async tick(now: number) {
    for (const d of this.list) {
      if (d.paused || this.engine.isRunning(d.threadId)) continue
      const hour = new Date(now).getHours(), asleep = d.quiet.on && (d.quiet.from <= d.quiet.to ? hour >= d.quiet.from && hour < d.quiet.to : hour >= d.quiet.from || hour < d.quiet.to)
      const due = d.wakes.filter((w) => w.at <= now)
      if (due.length) {
        // Its own times count at night too, because it chose them; those missed while closed come late.
        d.wakes = d.wakes.filter((w) => !due.includes(w))
        this.note(d, 'woke', due.map((w) => w.why).join('; '))
        this.save()
        await this.tell(d, `You wake because: ${due.map((w) => w.why).join('; ')}`)
      } else if (d.every && !asleep && this.engine.getThread(d.threadId).messages.length && now - Math.max(d.looked ?? d.made, this.engine.getThread(d.threadId).updatedAt) >= d.every * 60_000) {
        d.looked = now
        this.save()
        await this.tell(d, `Look around: does something in your notes, in the user's threads or in what you follow need attention now? Only read, and suggest what you would do.`)
      }
    }
  }
}

/** Words for a point in time. */
export function moment(words: string, now: number): number {
  const w = words.trim().toLowerCase(), rel = /^(?:in )?(\d+(?:\.\d+)?|an?|half an?)\s*(min|minute|hour|h|day|d|week)s?$/.exec(w)
  if (rel) { const n = rel[1]!.startsWith('half') ? 0.5 : /^an?$/.test(rel[1]!) ? 1 : Number(rel[1]); return now + Math.max(1, n * { m: 1, h: 60, d: 1440, w: 10080 }[rel[2]![0] as 'm']) * 60_000 }
  const clock = /^(today|tomorrow|at|)\s*(?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(w)
  if (clock && (clock[3] || clock[4])) {
    const d = new Date(now)
    d.setHours((Number(clock[2]) % (clock[4] ? 12 : 24)) + (clock[4] === 'pm' ? 12 : 0), Number(clock[3] ?? 0), 0, 0)
    if (clock[1] === 'tomorrow' || d.getTime() <= now) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  const day = /^(?:on |next )?(sun|mon|tue|wed|thu|fri|sat)\w*\s*(?:at )?(\d{1,2}:\d{2})?$/.exec(w)
  if (day) { const [h, m] = (day[2] ?? '9:00').split(':').map(Number), d = new Date(now); d.setHours(h!, m!, 0, 0); do d.setDate(d.getDate() + 1); while (d.getDay() !== ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(day[1]!)); return d.getTime() }
  const date = Date.parse(words)
  if (date > now) return date
  if (Number.isFinite(date)) throw new Error('That time has passed.')
  try { const at = nextRun(parseSchedule(`${words} x`).cron, now); if (at) return at } catch {}
  throw new Error('That time was not understood. Try "in 40 minutes", "tomorrow at 9:00" or "2027-01-15 14:00".')
}
