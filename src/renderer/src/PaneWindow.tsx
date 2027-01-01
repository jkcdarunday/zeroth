import { useEffect, useMemo, useState } from 'react'
import type { AndroidHand } from '../../shared/android'
import type { BrowserState, DesktopView, TerminalInfo, Thread } from '../../shared/types'
import { api, bridge } from './api'
import { lookOf, LookContext } from './look'
import { EMPTY, type PaneKind, itemOf, show, sync } from './panel'
import type { ReviewComment } from './Review'
import { SecondThread } from './SecondThread'
import { KINDS, SidePane } from './SidePane'
import { useZeroth } from './Small'
import { applyEvent } from './threadState'

const read = (): Record<string, ReviewComment[]> => { try { return JSON.parse(localStorage.getItem('comments') ?? '{}') } catch { return {} } }
/** Says something into the message box of the main window, which hears of it through the storage both share. */
const toMain = (thread: string, what: { quote?: string; text?: string; file?: { name: string; text: string; source?: boolean } }) => { localStorage.setItem('to-main', JSON.stringify({ thread, ...what, at: Date.now() })); void api.showMain(thread) }

/** A part of the side panel in a window of its own. Comments and mentions go to the main window, where the message is written. */
export function PaneWindow({ id, kind, of }: { id: string; kind: PaneKind; of?: string }) {
  const { state, statuses, approvals, models } = useZeroth()
  const [thread, setThread] = useState<Thread>(), [terminals, setTerminals] = useState<TerminalInfo[]>([]), [panel, setPanel] = useState(() => show(EMPTY, itemOf(kind, of)))
  const [browser, setBrowser] = useState<BrowserState>(), [desktop, setDesktop] = useState<DesktopView>(), [hand, setHand] = useState<AndroidHand>(), [jump, setJump] = useState<{ file: string; line: number }>(), [error, setError] = useState<string>()
  const [comments, setComments] = useState<ReviewComment[]>(() => read()[id] ?? []), fail = (e: unknown) => setError((e as Error).message)
  useEffect(() => {
    void api.getThread(id).then((r) => { setThread(r.thread); setTerminals(r.terminals) }, fail)
    if (kind === 'browser') void api.browserTabs(id, { select: Number(of) || 0 }).catch(() => {})
    const hear = (e: StorageEvent) => { if (e.key === 'comments') setComments(read()[id] ?? []) }
    window.addEventListener('storage', hear)
    const off = bridge.onEvent((e) => {
      if (!('threadId' in e) || e.threadId !== id) return
      if (e.type === 'terminals') { setTerminals(e.terminals); if (kind === 'terminal') setPanel((p) => sync(p, 'terminal', e.terminals.map((t) => t.id).filter((t) => p.items.some((x) => x.of === t)))) }
      else if (e.type === 'browser') { setBrowser(e.state); if (kind === 'browser') setPanel((p) => sync(p, 'browser', e.state.tabs.map((t) => String(t.id)), String(e.state.active))) }
      else if (e.type === 'desktop') setDesktop(e.view)
      else if (e.type === 'android-hand') setHand(e.hand)
      setThread((t) => t && applyEvent(t, e))
    })
    return () => { off(); window.removeEventListener('storage', hear) }
  }, [id])
  useEffect(() => { if (thread) document.title = `${KINDS[kind]}: ${thread.title}` }, [thread?.title])
  // The last tab is gone, and with it the reason for the window.
  useEffect(() => { if (!panel.items.length) void api.tinyWindow({ hide: true }) }, [panel.items.length])
  const look = useMemo(() => state && lookOf(state.settings), [state?.settings])
  if (!state || !look) return null
  if (!thread) return <div className="alone">{error && <p className="error">{error}</p>}</div>
  const run = statuses[id] ?? { status: 'idle' as const }, open = (other: string) => void api.showMain(other)
  const openIn = (k: PaneKind, x?: string) => { if (k === 'browser' && kind !== 'browser') return open(id); setPanel((p) => show(p, itemOf(k, x))) }
  const keep = (c: ReviewComment[]) => { setComments(c); localStorage.setItem('comments', JSON.stringify({ ...read(), [id]: c.map(({ image: _, ...x }) => x) })) }
  return (
    <LookContext value={look}>
      <div className="alone pane-alone">
        {error && <p className="error"><span>{error}</span><button className="icon" aria-label="Close" onClick={() => setError(undefined)}>×</button></p>}
        <SidePane alone panel={panel} onPanel={setPanel} onShow={openIn} onGoTo={(file, line) => { setJump({ file, line }); openIn('file', file) }} jump={jump} thread={thread} hidden={false} running={run.status !== 'idle'} browser={browser} desktop={desktop} androidHand={hand} keys={() => ''}
          sides={state.threads.filter((t) => t.parentId === id && t.side)} members={state.threads.filter((t) => t.parentId === id && !t.side).map((meta) => ({ meta, running: (statuses[meta.id]?.status ?? 'idle') !== 'idle' }))}
          comments={comments} onComments={keep} terminals={terminals} onMention={(f) => toMain(id, { text: `@${f} ` })} onError={fail} onOpenThread={open} onVisit={(url) => window.open(url)}
          onQuoteText={(name, text, source) => toMain(id, { file: { name, text, source } })} onQuote={(quote) => toMain(id, { quote })} onMark={() => open(id)} onRecordings={() => open(id)}
          settings={state.settings} onSettings={(p) => void api.saveSettings({ ...state.settings, ...p }).catch(fail)} wide onWide={() => {}} actions={{ onText: (text) => toMain(id, { text }), onContext: (name, text) => toMain(id, { file: { name, text } }) }}
          side={(x) => <SecondThread side key={x} id={x} editors={state.editors} voice={!!state.settings.speechServer.url} run={statuses[x] ?? { status: 'idle' }} threads={state.threads} statuses={statuses} approvals={approvals} models={models} onClose={() => {}} onSwap={() => {}} onOpenThread={open} />} />
        {comments.length > 0 && <footer className="row"><small className="grow">{comments.length} {comments.length === 1 ? 'comment' : 'comments'} for the next message</small><button onClick={() => open(id)}>Write it</button></footer>}
      </div>
    </LookContext>
  )
}
