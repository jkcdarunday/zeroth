import { Bot, Search } from 'lucide-react'
import { useState } from 'react'
import type { Thread, ThreadMeta } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { Markdown } from './Timeline'

const COLOURS = ['#7c9cf5', '#d58bd8', '#6fbf8b', '#e0a35c', '#e57f7f', '#5cc0c7', '#b0a1f2', '#c3b455']
/** The same colour for the same name, wherever it stands. */
const colourOf = (name: string) => (name === 'main' ? 'var(--dim)' : COLOURS[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length]!)
const Name = ({ of, bare }: { of: string; bare?: boolean }) => <>{!bare && <i className="who" style={{ background: colourOf(of) }}><Bot /></i>}</>

/** What the main agent and its subagents told each other, and who they are. */
export function Board({ thread, members, onThread, onError }: { thread: Thread; members: { meta: ThreadMeta; running: boolean }[]; onThread(id: string): void; onError(e: unknown): void }) {
  const [tab, setTab] = useState<'board' | 'members'>('board'), [query, setQuery] = useState(''), [open, setOpen] = useState<number>()
  const posts = thread.board ?? [], q = query.toLowerCase(), live = members.some((m) => m.running)
  const shown = posts.filter((p) => !q || `${p.from} ${p.to} ${p.text}`.toLowerCase().includes(q))
  const phases = [...new Set(members.map((m) => m.meta.phase ?? ''))]
  return (
    <div className="pane-body board">
      <header><nav role="tablist">{([['board', 'Board', posts.length], ['members', 'Members', members.length]] as const).map(([id, name, n]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{name} <small>{n}</small></button>)}</nav>{live && <span className="live"><span className="dot running" />Working</span>}</header>
      {tab === 'board' ? <>
        <label className="find-any"><Search /><input aria-label="Search the board" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        {!posts.length && <p className="none">When subagents work on something, their tasks, notes and reports show up here.</p>}
        <ol>{shown.map((p) => <li key={p.n}><Name of={p.from} /><div>
          <p><b translate="no">{p.from}</b> <span>→ {p.to ? <span translate="no">{p.to}</span> : 'all'}</span><small>#{p.n} · {new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></p>
          <div className={open === p.n ? 'text' : 'text short'} translate="no" onClick={() => setOpen(open === p.n ? undefined : p.n)}><Markdown text={p.text} /></div></div></li>)}</ol>
      </> : phases.map((phase) => <section key={phase}>{phase && <h2 translate="no">{phase}</h2>}{members.filter((m) => (m.meta.phase ?? '') === phase).map(({ meta, running }) => <div key={meta.id} className="member"><Name of={meta.title} />
        <Button className="grow" translate="no" onClick={() => onThread(meta.id)}>{meta.title}</Button><small>{meta.role}</small><small>{running ? 'working' : 'finished'}</small>{running && <Button onClick={() => void api.stop(meta.id).catch(onError)}>Stop</Button>}</div>)}</section>)}
    </div>
  )
}
