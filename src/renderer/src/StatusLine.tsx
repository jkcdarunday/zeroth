import { EyeOff, GitBranch, Monitor, SlidersHorizontal } from 'lucide-react'
import { type ReactNode, useContext, useEffect, useState } from 'react'
import { ansiParts } from '../../shared/ansi'
import type { Goal, RunStatus, Settings, StatusInfo, StatusItem, Thread } from '../../shared/types'
import { api, isRemote } from './api'
import { Button } from './Button'
import { here, setHere } from './here'
import { LookContext } from './look'
import { MenuButton, type MenuEntry } from './Menu'
import { MODES } from './Pickers'
import { Ticking, span } from './time'

export const STATUS_ITEMS: Record<StatusItem, [name: string, note: string]> = {
  project: ['Folder', 'Where the agent works'],
  branch: ['Branch', 'Of the repository'],
  changes: ['Changes', 'Files and lines changed since the last commit'],
  model: ['Model', ''],
  effort: ['Reasoning', 'How much the model thinks'],
  mode: ['Permissions', 'What the agent may do without asking'],
  context: ['Context in use', 'How close the thread is to its limit'],
  tokens: ['Tokens', 'Read and written in the last request'],
  speed: ['Speed', 'Tokens written per second'],
  cache: ['Cache', 'How much of the last request the server still knew'],
  time: ['Time', 'Of the run now, or of the last one'],
  goal: ['Goal', 'Turns taken, and for how long it is active'],
  plan: ['Plan', 'Steps done'],
}
/** Whether the line shows this at the moment. */
export const inLine = (line: Settings['statusLine'], item: StatusItem) => line.on && !line.command && line.items.includes(item)
/** The context in use stands in the line, or next to the model. */
export const contextShown = (s: Settings) => s.showContext || inLine(s.statusLine, 'context')
export const shortCount = (n: number) => (n < 1000 ? String(n) : n < 100_000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`)
/** For how long a goal is or was active. */
export function GoalTime({ goal: g }: { goal: Goal }) {
  if (g.since === undefined && !g.active) return null
  return <span translate="no">{g.since === undefined ? span(g.active!) : <Ticking since={g.since} before={g.active} />}</span>
}

/** The line under the message box, as terminal programs have one. The user picks what it shows, or a command that writes it. */
export function StatusLine({ thread: t, run, window: limit, sample, onChange, onSettings, onChanges, onContext }: {
  thread: Thread; run: { status: RunStatus }; /** Tokens that fit, 0 when that is not known. */ window: number
  /** Shown instead of a look at a project. */ sample?: StatusInfo; onChange?(line: Settings['statusLine']): void; onSettings?(): void; onChanges?(): void; /** Shows what fills the context. */ onContext?(): void
}) {
  const { statusLine: line, compactAt } = useContext(LookContext), [found, setInfo] = useState<StatusInfo>({}), info = sample && !line.command ? sample : found, running = run.status !== 'idle'
  const wants = !!line.command || line.items.some((i) => i === 'branch' || i === 'changes')
  // Looked up again when something may have changed, but never several times in a row.
  useEffect(() => {
    if (!wants || (sample && !line.command)) return
    let gone = false
    const look = () => void api.statusLine(t.id).then((x) => { if (!gone) setInfo(x) }, () => {})
    const soon = setTimeout(look, 300)
    addEventListener('focus', look)
    return () => { gone = true; clearTimeout(soon); removeEventListener('focus', look) }
  }, [t.id, t.workspace, t.messages.length, t.usage, t.approvalMode, t.effort, t.model, running, wants, !!sample, line.command])
  useEffect(() => setInfo({}), [t.id])

  const u = t.usage, used = u ? u.promptTokens + u.outputTokens : 0, part = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const asked = t.messages.findLast((m) => m.role === 'user' && !m.synthetic)?.createdAt
  const changes = <>{info.files === 1 ? '1 file' : `${info.files} files`} <i className="plus">+{info.plus}</i> <i className="minus">-{info.minus}</i></>
  const near = `with-icon ${part >= compactAt - 10 ? 'near' : ''}`, meter = <><i className="meter"><i style={{ width: `${part}%` }} /></i><span translate="no">{limit ? `${part}% · ${shortCount(used)} / ${shortCount(limit)}` : shortCount(used)}</span></>
  const shown: Record<StatusItem, ReactNode> = {
    // The folder of a chat has only a made-up name.
    project: !t.loose && <span translate="no" title={t.workspace}>{t.workspace.split(/[\\/]/).filter(Boolean).pop()}</span>,
    branch: info.branch && <span translate="no" title={info.branch} className="with-icon"><GitBranch /><span>{info.branch}</span></span>,
    changes: !!info.files && (onChanges ? <Button type="button" title="Show the changes" onClick={onChanges}>{changes}</Button> : <span>{changes}</span>),
    model: t.model && <span translate="no">{t.model.model}</span>,
    effort: t.effort !== 'default' && <span>{t.effort === 'none' ? 'no thinking' : `${t.effort} reasoning`}</span>,
    mode: <span>{MODES[t.approvalMode]}</span>,
    context: !!u && (onContext ? <Button type="button" className={near} title="Context in use. See what fills it" onClick={onContext}>{meter}</Button> : <span className={near} title="Context in use">{meter}</span>),
    tokens: !!u && <span translate="no" title="Tokens read and written">↑{shortCount(u.promptTokens)} ↓{shortCount(u.outputTokens)}</span>,
    speed: !!u?.speed && <span translate="no" title="Tokens written per second">{u.speed < 10 ? u.speed.toFixed(1) : Math.round(u.speed)} tok/s</span>,
    cache: u?.cached !== undefined && u.promptTokens > 0 && <span title="How much of the last request the server still knew">{`${Math.round((u.cached / u.promptTokens) * 100)}% cached`}</span>,
    time: running && asked ? <span translate="no" title="Time of this run"><Ticking since={asked} /></span> : (t.took ?? 0) >= 1000 && <span translate="no" title="Time of the last run">{span(t.took!)}</span>,
    goal: t.goal && <span title={t.goal.condition}>{t.goal.status === 'met' ? 'goal met' : `goal ${t.goal.turns}/${t.goal.maxTurns}`} <GoalTime goal={t.goal} /></span>,
    plan: t.plan.length > 0 && <span>{`plan ${t.plan.filter((s) => s.status === 'completed').length}/${t.plan.length}`}</span>,
  }
  const items = line.items.filter((i) => shown[i])
  const menu = (): MenuEntry[] => [
    { label: 'Hide the status line', note: '/statusline brings it back', icon: <EyeOff />, run: () => onChange?.({ ...line, on: false }) }, isRemote ? !!here().line && { label: 'As on the computer', icon: <Monitor />, run: () => setHere({ line: undefined }) } : { label: 'Order and own command', icon: <SlidersHorizontal />, run: onSettings }, '-',
    { title: 'Show' },
    ...(Object.keys(STATUS_ITEMS) as StatusItem[]).map((k): MenuEntry => ({ label: STATUS_ITEMS[k][0], on: line.items.includes(k), run: () => onChange?.({ ...line, items: line.items.includes(k) ? line.items.filter((x) => x !== k) : [...line.items, k] }) })),
  ]
  return (
    <div className="status-line" role="group" aria-label="Status line">
      {line.command && info.text !== undefined
        ? <div className="own" translate="no">{info.text.split('\n').map((row, i) => <div key={i}>{ansiParts(row).map((p, n) => { const style = { color: p.colour, fontWeight: p.bold ? 600 : undefined, opacity: p.dim ? .65 : undefined }; return p.href ? <a key={n} href={p.href} target="_blank" rel="noreferrer" style={style}>{p.text}</a> : <span key={n} style={style}>{p.text}</span> })}</div>)}</div>
        : <div className="items">{items.map((i) => <span key={i} className="item">{shown[i]}</span>)}</div>}
      {onChange && <MenuButton icon={<SlidersHorizontal />} className="icon" label="Status line" title="Choose what this line shows" above items={menu} />}
    </div>
  )
}
