import { randomUUID } from 'node:crypto'
import type { ApprovalMode, ScheduledTask, Thread } from '../shared/types'
import type { Engine } from './engine'
import { threadKey } from './fromThread'
import { parseSchedule } from './schedule'
import type { HelperAction, TaskAction, ThreadAction } from './tools/manage'
import { type ToolContext, clip } from './tools/types'
import { titleOf } from './title'

/** How much a thread may do without the user, from least to most. */
export const RANK: Record<ApprovalMode, number> = { 'read-only': 0, ask: 1, review: 2, auto: 2, never: 2, full: 3 }

export interface HelperRequest { action: HelperAction; id?: string; message?: string; seconds: number }
export interface ThreadRequest { action: ThreadAction; id?: string; message?: string; title?: string; to?: string; project?: string; copy?: boolean; /** The other thread's answer should come back. */ answer?: boolean }
export interface TaskRequest { action: TaskAction; id?: string; name?: string; when?: string; prompt?: string; here?: boolean; enabled?: boolean }
/** The commands of the message box can do things that have an approval of their own. */
const plain = (text: string) => { if (text.trim().startsWith('/')) throw new Error('A message cannot begin with "/".'); return text }
type Asks = Pick<ToolContext, 'approve' | 'remembered' | 'signal' | 'mode'>

const lastWords = (t: Thread) => t.messages.findLast((m) => m.role === 'assistant' && m.text.trim())?.text ?? '(nothing said)'

export async function manageHelpers(engine: Engine, t: Thread, o: HelperRequest, signal: AbortSignal, interrupted: () => boolean): Promise<string> {
  const mine = engine.childrenOf(t.id)
  const line = (c: Thread) => `${c.id.slice(0, 8)} "${c.title}" (${c.role}) ${engine.isRunning(c.id) ? 'is working' : 'has finished'}`
  if (o.action === 'list') return mine.map(line).join('\n') || 'This thread has no subagents.'
  const one = o.id ? mine.find((c) => o.id!.length >= 6 && c.id.startsWith(o.id!)) : undefined
  if (o.id ? !one : o.action !== 'wait') throw new Error(`Give the id of one of these: ${mine.map((c) => c.id.slice(0, 8)).join(', ') || '(there are none)'}`)
  if (o.action === 'stop') {
    if (!engine.isRunning(one!.id)) return 'It had finished already.'
    engine.stop(one!.id)
    return `Stopped. Its last words: ${clip(lastWords(one!), 4000)}`
  }
  if (o.action === 'steer') {
    if (!o.message) throw new Error('"message" is missing.')
    if (!engine.isRunning(one!.id)) throw new Error('It has finished. Give it more work with the subagent tool and "continue".')
    engine.steer(one!.id, `[From the main agent:] ${o.message}`)
    return 'It sees the message before its next step.'
  }
  const watched = one ? [one] : mine.filter((c) => engine.isRunning(c.id))
  if (!watched.length) return 'None of them is working.'
  const until = Date.now() + o.seconds * 1000
  while (watched.every((c) => engine.isRunning(c.id)) && Date.now() < until && !interrupted()) { signal.throwIfAborted(); await new Promise((r) => setTimeout(r, 300)) }
  const done = watched.find((c) => !engine.isRunning(c.id))
  // The report itself arrives as a message, so it is not repeated here.
  return done ? `${line(done)}. Its report follows as a message.` : interrupted() ? 'A message arrived, so the wait ended early.' : `Still working after ${o.seconds} seconds.`
}

/** So many messages may go between threads before the user has to agree to more. */
const CHATTER = 10
const WAITS = 'The answer comes to you as a message. If you cannot go on without it, end your turn now and say what you wait for.'
/** What was sent last from one thread to another. */
const sent = new Map<string, string>()

export async function manageThreads(engine: Engine, t: Thread, o: ThreadRequest, ctx: Asks, unattended?: boolean): Promise<string> {
  const talkative = (t.chatter ?? 0) >= CHATTER
  /** Two agents can keep each other busy for ever. */
  const enough = async (about: string) => {
    await ctx.approve('Let the threads go on writing to each other?', `They exchanged ${t.chatter} messages since you last wrote. Next:\n\n${about}`, { always: true })
    // Both begin anew, as what is sent next sets the count of the other.
    t.chatter = undefined
  }
  const allow = async (title: string, detail: string, again = true) => {
    if (again && ctx.remembered('threads')) return
    await ctx.approve(title, detail, again ? { origin: 'threads' } : undefined)
  }
  if (o.action === 'start') {
    if (!o.message) throw new Error('"message" is missing: the new thread knows nothing of this one.')
    plain(o.message)
    // Only an assistant that stays looks after more than one project.
    const where = t.lasting ? engine.settings.recentWorkspaces.filter((p) => !p.startsWith('ssh://')).find((p) => o.project && (p === o.project || p.split(/[\\/]/).at(-1) === o.project)) : t.project
    if (!where) throw new Error(`"project" must be one of:\n${engine.settings.recentWorkspaces.filter((p) => !p.startsWith('ssh://')).join('\n')}`)
    if (o.answer && !engine.settings.threadMessages) throw new Error('Messages between threads are switched off in the settings. Start it without "answer".')
    if (talkative && !t.lasting) await enough(`Start another thread\n${o.message}`)
    else await allow('Start another thread', `${t.lasting ? `In ${where}\n\n` : ''}${o.title ? `${o.title}\n\n` : ''}${o.message}`)
    const n = await engine.createThread(where, { worktree: o.copy, withChanges: false })
    engine.updateThread(n.id, { ...(o.title && { title: o.title }), ...(!t.lasting && { profile: t.profile }), approvalMode: t.lasting ? engine.getThread(n.id).approvalMode : t.planning ? 'read-only' : t.approvalMode, model: t.model, effort: t.effort })
    n.startedBy = t.id
    engine.began?.(t.id, n.id)
    await engine.tellThread(t, n, plain(o.message), 'task', { wants: o.answer && !t.lasting, unattended })
    if (t.lasting) return `Thread ${n.id.slice(0, 8)} has started. You hear of it when it ends.`
    if (o.answer) return `Thread ${n.id.slice(0, 8)} has started. ${WAITS}`
    return `Thread ${n.id.slice(0, 8)} has started. It works by itself and reports to the user, not to you.`
  }
  const other = o.id === 'this' || (!o.id && (o.action === 'places' || o.action === 'move')) ? t : engine.listThreads().filter((x) => !x.temporary && !x.webOnly && (x.project === t.project || t.lasting) && !x.parentId).find((x) => o.id && o.id.length >= 6 && x.id.startsWith(o.id))
  if (!other) throw new Error(`There is no thread "${o.id ?? ''}" in this project. Find it with past_threads.`)
  const full = engine.getThread(other.id), name = `"${full.title}"`
  if (o.action === 'send') {
    if (other.id === t.id) throw new Error('That is this thread.')
    if (!o.message) throw new Error('"message" is missing.')
    plain(o.message)
    if (!engine.settings.threadMessages) throw new Error('Messages between threads are switched off in the settings.')
    const way = `${t.id} ${other.id}`, wants = o.answer !== false
    if (sent.get(way) === o.message && (t.waitsFor?.includes(other.id) || !wants)) throw new Error(wants ? 'You sent exactly this already, and the answer is still to come.' : 'You left exactly this note already.')
    const answers = !!t.owes?.some((x) => x.to === other.id)
    if (!answers) {
      if (full.inbox === 'never') throw new Error(`The user keeps ${name} free of messages from other threads.`)
      // Words sent to a thread that may do more would be a way around the limits of this one.
      const more = RANK[full.approvalMode] > RANK[ctx.mode] || engine.hasOtherRights(full, t)
      if (talkative) await enough(`To ${name}:\n${o.message}`)
      else if (more || full.inbox === 'ask') await ctx.approve(`Send a message to ${name}`, `${o.message}\n\n${more ? 'That thread may do things that this one may not.' : 'You want to be asked about messages to it.'}`, { always: true })
      else if (!ctx.remembered(threadKey(other.id)) && !full.allowedOrigins.includes(threadKey(t.id))) await ctx.approve(`Send a message to ${name}`, o.message, { origin: threadKey(other.id) })
    }
    if (answers) { await engine.answerThreads(t, o.message, other.id); return `Your answer went to ${name}.` }
    await engine.tellThread(t, full, o.message, wants ? 'ask' : 'note', { wants, unattended })
    sent.set(way, o.message)
    return wants ? `Sent to ${name}. ${WAITS}` : `Left as a note for ${name}, which reads it when it next works.`
  }
  if (o.action === 'places' || o.action === 'move') {
    if (!engine.away) throw new Error('No other computers can be reached from here.')
    const places = await engine.away.places(other.id), list = places.map((p) => p.project).join('\n')
    if (o.action === 'places') return list || 'No other connected computer has this project.'
    const to = places.find((p) => p.project === o.to || (p.name && p.name === o.to))
    if (!to) throw new Error(`"to" must be one of:\n${list || '(there are none)'}`)
    await allow(`Move ${name} to ${to.name || 'this computer'}`, to.project, false)
    const own = other.id === t.id, going = engine.away.move(other.id, to.project, own)
    if (!own) { await going; return `Moved. It ${engine.isRunning(other.id) ? 'works' : 'waits'} there, and the one here is in the archive.` }
    going.catch((e: Error) => engine.report(t.id, `The thread could not be moved: ${e.message}`))
    return 'It moves as soon as you finish this turn, so end it now and say what is left to do there.'
  }
  if (o.action === 'rename') {
    if (!o.title) throw new Error('"title" is missing.')
    if (other.id !== t.id) await allow(`Rename ${name}`, o.title)
    engine.updateThread(other.id, { title: o.title.slice(0, 120) })
  } else if (o.action === 'pin' || o.action === 'unpin') {
    if (other.id !== t.id) await allow(`${o.action === 'pin' ? 'Pin' : 'Unpin'} ${name}`, '')
    engine.updateThread(other.id, { pinned: o.action === 'pin' })
  } else {
    if (other.id === t.id) throw new Error('A thread cannot put itself away while it works.')
    if (engine.isRunning(other.id)) throw new Error('It is still working. Leave that to the user.')
    await allow(`${o.action === 'archive' ? 'Archive' : 'Take out of the archive:'} ${name}`, '')
    await engine.setArchived(other.id, o.action === 'archive')
  }
  return 'Done.'
}

export async function manageTasks(engine: Engine, t: Thread, o: TaskRequest, ctx: Asks): Promise<string> {
  const mine = engine.settings.tasks.filter((x) => x.project === t.project || x.projects?.includes(t.project))
  const line = (x: ScheduledTask) => `${x.id.slice(0, 8)} "${x.name}" ${x.enabled ? x.cron : `off (${x.cron})`}${x.threadId ? ', continues a thread' : ''}\n  ${x.prompt.replace(/\s+/g, ' ').slice(0, 300)}`
  if (o.action === 'list') return mine.map(line).join('\n') || 'This project has no scheduled tasks.'
  const when = o.when && parseSchedule(`${o.when} x`).cron
  if (o.action === 'create') {
    if (!when || !o.prompt) throw new Error('"when" and "prompt" are both needed.')
    const task: ScheduledTask = { id: randomUUID(), name: titleOf(o.name ?? o.prompt), prompt: o.prompt, cron: when, enabled: o.enabled !== false, project: t.project, ...(o.here && { threadId: t.id }), approvalMode: t.approvalMode, model: t.model }
    await ctx.approve(`Schedule "${task.name}"`, `When: ${o.when}\nPermissions: as in this thread (${t.approvalMode})\n\n${o.prompt}`)
    engine.setTasks([...engine.settings.tasks, task])
    return `Task ${task.id.slice(0, 8)} is scheduled.`
  }
  const task = mine.find((x) => o.id && o.id.length >= 6 && x.id.startsWith(o.id))
  if (!task) throw new Error(`There is no task "${o.id ?? ''}" in this project.`)
  if (o.action === 'delete') {
    await ctx.approve(`Delete the scheduled task "${task.name}"`, task.prompt)
    engine.setTasks(engine.settings.tasks.filter((x) => x.id !== task.id))
    return 'Deleted.'
  }
  // A new prompt under the permissions of an earlier, freer thread would be a way around the limits of this one.
  const next: ScheduledTask = { ...task, name: o.name ?? task.name, prompt: o.prompt ?? task.prompt, cron: when ?? task.cron, enabled: o.enabled ?? task.enabled, threadId: o.here === undefined ? task.threadId : o.here ? t.id : undefined, approvalMode: RANK[task.approvalMode] > RANK[t.approvalMode] ? t.approvalMode : task.approvalMode }
  await ctx.approve(`Change the scheduled task "${task.name}"`, `When: ${next.cron}${next.enabled ? '' : ' (off)'}\n\n${next.prompt}`)
  engine.setTasks(engine.settings.tasks.map((x) => (x.id === task.id ? next : x)))
  return 'Changed.'
}
