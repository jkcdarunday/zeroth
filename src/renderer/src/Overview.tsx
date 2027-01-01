import { Bot, Clock, FileText, GitBranch, Globe, ListChecks, Megaphone, MessageCircle, ScrollText, Square, SquareTerminal, Target } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import type { Changes } from '../../shared/api'
import type { ScheduledTask, TerminalInfo, Thread, ThreadMeta } from '../../shared/types'
import { GoalTime } from './StatusLine'
import { api } from './api'
import { Button } from './Button'
import type { PaneKind } from './panel'
import { folderName } from './places'

const WRITES = new Set(['write_file', 'edit_file', 'make_document'])

/** A card with everything that belongs to a thread at a glance. Empty sections are left out. */
export function Overview({ thread, running: busy, children, terminals, tasks, onShow, onThread, onVisit }: {
  thread: Thread; running: boolean; children: { meta: ThreadMeta; running: boolean }[]; terminals: TerminalInfo[]; tasks: ScheduledTask[]
  onShow(kind: PaneKind, of?: string): void; onThread(id: string): void; onVisit(url: string): void
}) {
  const [changes, setChanges] = useState<Changes>()
  useEffect(() => { let live = true; if (!thread.loose) api.getChanges(thread.id, 'unstaged').then((c) => { if (live) setChanges(c) }, () => {}); return () => { live = false } }, [thread.id, thread.workspace, busy])
  const count = (sign: string) => changes?.diff.split('\n').filter((l) => l[0] === sign && !/^(\+\+\+|---) /.test(l)).length ?? 0
  const failed = new Set(thread.messages.filter((m) => m.role === 'tool' && m.isError).map((m) => m.toolCallId))
  const calls = thread.messages.flatMap((m) => m.toolCalls ?? []).filter((c) => !failed.has(c.id))
  const files = [...new Set(calls.filter((c) => WRITES.has(c.name)).map((c) => String(c.args.path)))].reverse()
  const links = [...new Set(calls.filter((c) => c.name === 'browser_open').map((c) => String(c.args.url)))].reverse()
  const done = thread.plan.filter((s) => s.status === 'completed').length
  const agents = children.filter((c) => !c.meta.side), sides = children.filter((c) => c.meta.side && !c.meta.empty)
  const [whole, setWhole] = useState<string[]>([])
  const section = (title: string, rows: ReactNode[]) => { const key = title.split(',')[0]!, all = whole.includes(key); return rows.length > 0 && <section><h2>{title}</h2>{all ? rows : rows.slice(0, 8)}{rows.length > 8 && <Button kind="plain" className="show-more" onClick={() => setWhole((x) => (all ? x.filter((y) => y !== key) : [...x, key]))}>{all ? 'Show less' : `Show ${rows.length - 8} more`}</Button>}</section> }
  const row = (key: string, icon: ReactNode, text: ReactNode, note: ReactNode, onClick: () => void, state = '') => <button key={key} onClick={onClick}>{icon}<span className="grow">{text}</span>{state && <span className={`dot ${state}`} />}<small>{note}</small></button>
  const repo = changes?.repo, plus = count('+'), minus = count('-')
  const empty = !repo && !thread.goal && !thread.planDoc && !thread.plan.length && !children.length && !terminals.length && !files.length && !links.length && !tasks.length && !thread.role && !thread.systemPrompt?.files?.length
  return (
    <div className="summary" role="region" aria-label="Summary">
      {empty && <p className="none">Steps, subagents, terminals, files and pages of this thread will show up here.</p>}
      {repo && section('Changes', [row('repo', <GitBranch />, <span translate="no">{folderName(thread.project)}{repo.branch ? ` · ${repo.branch}` : thread.worktree ? ' · separate copy' : ''}</span>, plus || minus ? <><b className="plus">+{plus}</b> <b className="minus">−{minus}</b></> : '', () => onShow('changes'))])}
      {thread.goal && section('Goal', [<p key="goal"><Target /><span>{thread.goal.condition} <small>({{ active: 'working on it', paused: 'paused', met: 'met', exhausted: 'stopped' }[thread.goal.status]}) <GoalTime goal={thread.goal} /></small></span></p>])}
      {thread.planDoc && section('Plan', [row('plan', <ListChecks />, 'Read the plan', thread.planDoc.status === 'waiting' ? 'waiting for you' : 'approved', () => onShow('plan'), thread.planDoc.status === 'waiting' ? 'waiting' : '')])}
      {section(`Steps, ${done} of ${thread.plan.length} done`, thread.plan.map((s, i) => <p key={i} className={`step ${s.status}`}><span>{{ completed: '✓', in_progress: '›', pending: '·' }[s.status]}</span>{s.step}</p>))}
      {thread.role && section('Works as', [<p key="role"><Bot /><span className="grow" translate="no">{thread.role}</span><Button kind="plain" disabled={busy} onClick={() => void api.setRole(thread.id)}>End</Button></p>])}
      {section('Subagents', [...agents.map(({ meta, running }) => <div key={meta.id} className="two">{row(meta.id, <Bot />, meta.title, running ? 'working' : 'finished', () => onThread(meta.id), running ? 'running' : '')}{running && <button className="icon" aria-label={`Stop ${meta.title}`} title="Stop" onClick={() => void api.stop(meta.id)}><Square /></button>}</div>), ...(thread.board?.length ? [row('board', <Megaphone />, 'Board', `${thread.board.length} notes`, () => onShow('board'))] : [])])}
      {section('Side chats', sides.map(({ meta, running }) => row(meta.id, <MessageCircle />, meta.title, '', () => onShow('side', meta.id), running ? 'running' : '')))}
      {section('Terminals', terminals.map((t) => row(t.id, <SquareTerminal />, t.name, t.exitCode === undefined ? 'running' : `ended (${t.exitCode})`, () => onShow('terminal', t.id), t.exitCode === undefined ? 'live' : '')))}
      {section('Files it changed', files.map((f) => row(f, <FileText />, <code>{f}</code>, '', () => onShow('file', f))))}
      {section('Pages it opened', links.map((l) => row(l, <Globe />, <code>{l}</code>, '', () => onVisit(l))))}
      {section('Instructions it got', (thread.systemPrompt?.files ?? []).map((f) => row(f, <ScrollText />, <code title={f}>{f.startsWith(`${thread.workspace}/`) ? f.slice(thread.workspace.length + 1) : folderName(f)}</code>, f.startsWith(`${thread.workspace}/`) ? '' : 'yours', () => { if (f.startsWith(`${thread.workspace}/`)) onShow('file', f.slice(thread.workspace.length + 1)) })))}
      {section('Scheduled', tasks.map((t) => <p key={t.id}><Clock /><span className="grow">{t.name}</span><small>{t.enabled ? t.cron : 'off'}</small></p>))}
    </div>
  )
}
