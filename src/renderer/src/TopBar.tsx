import { ArrowLeft, ArrowRight, PanelLeft, Plus, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { RunStatus, ThreadMeta } from '../../shared/types'
import { Button } from './Button'

/** Open threads as tabs, like in a browser. A thread stays where it is when its tab is closed. */
export function TopBar({ bare, open, threads, current, statuses, waiting, back, forward, onBack, onForward, onSidebar, onSelect, onClose, onMove, onNew }: {
  /** Only the place to move the window by. */ bare?: boolean; open: string[]; threads: ThreadMeta[]; current?: string; statuses: Record<string, { status: RunStatus }>; waiting: Set<string>
  back: boolean; forward: boolean; onBack(): void; onForward(): void; onSidebar(): void; 
  onSelect(id: string): void; onClose(id: string): void; onMove(id: string, before: string): void; onNew(): void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const dragged = useRef<string | undefined>(undefined)
  useEffect(() => { strip.current?.querySelector('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }) }, [current, open.length])
  if (bare) return <div className="topbar"><span className="grow" /></div>
  return (
    <div className="topbar">
      <button className="icon" aria-label="Show or hide the sidebar" title="Sidebar" onClick={onSidebar}><PanelLeft /></button>
      <button className="icon" aria-label="Back" title="Back" disabled={!back} onClick={onBack}><ArrowLeft /></button>
      <button className="icon" aria-label="Forward" title="Forward" disabled={!forward} onClick={onForward}><ArrowRight /></button>
      <div className="thread-tabs" role="tablist" aria-label="Open threads" ref={strip} onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY }}>
        {open.flatMap((id) => {
          const t = threads.find((x) => x.id === id)
          if (!t) return []
          const state = waiting.has(id) ? 'waiting' : (statuses[id]?.status ?? 'idle') !== 'idle' ? 'running' : t.unread && id !== current ? 'unread' : ''
          return [(
            <span key={id} className={id === current ? 'on' : ''} draggable onDragStart={() => { dragged.current = id }} onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragged.current && dragged.current !== id) onMove(dragged.current, id) }} onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) onClose(id) }}>
              <Button icon={state && <i className={`dot ${state}`} />} role="tab" translate="no" aria-selected={id === current} title={`${t.title}\n${t.project}`} onClick={() => onSelect(id)}>{t.title}</Button>
              <button className="icon" aria-label={`Close the tab of ${t.title}`} title={`Close the tab of ${t.title}`} onClick={() => onClose(id)}><X /></button>
            </span>
          )]
        })}
      </div>
      <button className="icon" aria-label="Start a thread" title="New thread" onClick={onNew}><Plus /></button>
      <span className="grow" />
    </div>
  )
}
