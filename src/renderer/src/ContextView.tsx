import { useEffect, useState } from 'react'
import type { ContextKind, ContextUse, Thread } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { Overlay } from './Overlay'
import { Shares } from './Shares'
import { shortCount } from './StatusLine'
import { summarize, useCover } from './Timeline'

const GROUPS: { name: string; colour: string; kinds: [ContextKind, string][] }[] = [
  { name: 'Always there', colour: '#3b8eea', kinds: [['own', 'How to work, from Zeroth'], ['tools', 'Descriptions of tools'], ['offers', 'List of skills, agents and MCP servers'], ['yours', 'Your instructions and those of the project']] },
  { name: 'Conversation', colour: '#d9a400', kinds: [['summary', 'Summary of earlier messages'], ['messages', 'Your messages and what you attached'], ['answers', 'Answers'], ['thinking', 'Thinking'], ['notes', 'Notes from Zeroth to the model']] },
  { name: 'Work with tools', colour: '#b36bd4', kinds: [['files', 'Files read and written'], ['commands', 'Commands and terminals'], ['web', 'Web pages'], ['pictures', 'Pictures'], ['other', 'Other tools']] },
]

/** What fills the context of a thread, and what takes the most of it. */
export function ContextView({ thread: t, window: limit, idle, onCompact, onClose }: { thread: Thread; /** Tokens that fit, 0 when that is not known. */ window: number; idle: boolean; onCompact(): Promise<void>; onClose(): void }) {
  const [use, setUse] = useState<ContextUse>(), [problem, setProblem] = useState<string>()
  useEffect(() => { let gone = false; api.contextUse(t.id).then((u) => { if (!gone) setUse(u) }, (e: Error) => { if (!gone) setProblem(e.message) }); return () => { gone = true } }, [t.id, t.usage, t.compactedUpTo])
  const covered = useCover()
  const of = (k: ContextKind) => use?.parts.find((p) => p.kind === k)?.tokens ?? 0
  const groups = GROUPS.map((g) => ({ ...g, size: g.kinds.reduce((n, [k]) => n + of(k), 0) }))
  const nameOf = (id: string) => {
    const m = t.messages.find((x) => x.id === id), call = m?.toolCallId ? t.messages.flatMap((x) => x.toolCalls ?? []).find((c) => c.id === m.toolCallId) : m?.toolCalls?.[0]
    return call ? summarize(call) : m?.text.trim() || (m?.images?.length ? 'A picture' : m?.reasoning ? 'Thinking' : 'A message')
  }
  return (
    <Overlay onClose={onClose}>
      <div className="dialog small context-view" role="dialog" aria-label="What fills the context">
        <h1>What fills the context</h1>
        {problem && <small className="bad" role="alert">{problem}</small>}
        {!use && !problem && <small>Adding up…</small>}
        {use && !use.total && <small>Nothing yet. It fills with the first message.</small>}
        {use && use.total > 0 && <>
          <p><b translate="no">{shortCount(use.total)}</b> {limit ? <>of <span translate="no">{shortCount(limit)}</span> tokens, {Math.round((use.total / limit) * 100)}%</> : 'tokens'}</p>
          <Shares of={groups.map((g) => ({ name: g.name, colour: g.colour, size: g.size, text: shortCount(g.size) }))} room={Math.max(0, limit - use.total)} />
          {groups.filter((g) => g.size > 0).map((g) => <section key={g.name}><h2>{g.name}</h2>{g.kinds.filter(([k]) => of(k) > 0).map(([k, name]) => <div key={k} className="part"><span>{name}</span><small translate="no">{shortCount(of(k))}</small></div>)}</section>)}
          {use.largest.length > 0 && <section><h2>Largest single pieces</h2>{use.largest.map((x) => <div key={x.id} className="part"><code translate="no">{covered(nameOf(x.id)).slice(0, 200)}</code><small translate="no">{shortCount(x.tokens)}</small></div>)}</section>}
          <small>{use.counted ? 'The model server counted the total. The parts are estimates that add up to it.' : 'All of this is estimated until the model has answered.'}</small>
        </>}
        <footer>
          {use && use.total > 0 && <Button disabled={!idle} title={idle ? 'Sums up earlier messages for the model. You still see all of them' : 'Wait until the agent is done'} onClick={() => { onClose(); void onCompact().catch(() => {}) }}>Condense now</Button>}
          <Button kind="primary" onClick={onClose}>Close</Button>
        </footer>
      </div>
    </Overlay>
  )
}
