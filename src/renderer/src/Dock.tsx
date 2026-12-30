import { Columns2, Ellipsis, PanelRight, Plus, SquareTerminal, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { TerminalInfo } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { TerminalPane } from './TerminalPane'

/** Terminals side by side, by thread; they end with the app, so this is not kept. */
const groupsOf = new Map<string, string[][]>()

/** Terminals across the bottom of the window: tabs, each with one or more of them beside each other. */
export function Dock({ threadId, terminals, at, onAt, onQuote, onSide, onClose, onError }: { threadId: string; terminals: TerminalInfo[]; at?: string; onAt(id: string): void; onQuote(name: string, text: string): void; /** Shows them in the side panel from now on. */ onSide(): void; onClose(): void; onError(e: unknown): void }) {
  const [height, setHeight] = useState(() => Number(localStorage.getItem('dock')) || 280), [, again] = useState(0)
  const kept = (groupsOf.get(threadId) ?? []).map((g) => g.filter((id) => terminals.some((t) => t.id === id))).filter((g) => g.length)
  const groups = [...kept, ...terminals.filter((t) => !kept.flat().includes(t.id)).map((t) => [t.id])]
  groupsOf.set(threadId, groups)
  const now = groups.find((g) => g.includes(at ?? '')) ?? groups.at(-1), info = (id: string) => terminals.find((t) => t.id === id)!
  useEffect(() => { localStorage.setItem('dock', String(height)) }, [height])
  const start = (beside?: string[]) => void api.terminalStart(threadId).then((t) => {
    // It may be listed already, as a group of its own.
    if (beside) { const all = (groupsOf.get(threadId) ?? []).filter((g) => !g.includes(t.id)); groupsOf.set(threadId, all.map((g) => (g.includes(beside[0]!) ? [...g, t.id] : g))); again((n) => n + 1) }
    onAt(t.id)
  }, onError)
  const end = (ids: string[]) => { for (const id of ids) void api.terminalClose(id).catch(onError) }
  return (
    <section className="dock" aria-label="Terminals" style={{ height }}>
      <div className="grip-up" onPointerDown={(e) => {
        const grip = e.currentTarget, bottom = grip.parentElement!.getBoundingClientRect().bottom
        grip.setPointerCapture(e.pointerId)
        grip.onpointermove = (m) => setHeight(Math.min(window.innerHeight - 220, Math.max(120, bottom - m.clientY)))
        grip.onpointerup = () => { grip.onpointermove = null }
      }} />
      <div className="strip"><div className="pane-tabs" role="tablist" aria-label="Terminals">{groups.map((g) => { const name = g.map((id) => info(id).name).join(', '); return (
        <span key={g[0]} className={g === now ? 'on' : ''} onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) end(g) }}>
          <Button icon={<SquareTerminal />} role="tab" translate="no" aria-selected={g === now} title={g.map((id) => info(id).command ?? info(id).name).join('\n')} onClick={() => onAt(g[0]!)}>{name}</Button>
          <button className="icon" aria-label={`Close ${name}`} title="Close, and end what runs in it" onClick={() => end(g)}><X /></button>
        </span>) })}</div>
        <button className="icon" aria-label="New terminal" title="New terminal" onClick={() => start()}><Plus /></button><span className="grow" />
        <button className="icon" aria-label="Split the terminal" title="Another terminal beside this one" disabled={!now} onClick={() => start(now)}><Columns2 /></button>
        <MenuButton icon={<Ellipsis />} className="icon" label="More for terminals" title="More" items={() => [{ label: 'Show them in the side panel', icon: <PanelRight />, run: onSide }, { label: 'End all of them', bad: true, off: !terminals.length, run: () => end(terminals.map((t) => t.id)) }]} />
        <button className="icon" aria-label="Hide the terminals" title="Hide; what runs in them goes on" onClick={onClose}><X /></button>
      </div>
      <div className="dock-row">{now?.map((id) => <div key={id} className="pane-body" onFocusCapture={() => { if (at !== id) onAt(id) }}>{now.length > 1 && <button className="icon dock-x" aria-label={`Close ${info(id).name}`} title={`Close ${info(id).name}`} onClick={() => end([id])}><X /></button>}<TerminalPane info={info(id)} onQuote={onQuote} onError={onError} /></div>)}
        {!now && <p className="nothing">No terminal runs here. <Button onClick={() => start()}>Start one</Button></p>}</div>
    </section>
  )
}
