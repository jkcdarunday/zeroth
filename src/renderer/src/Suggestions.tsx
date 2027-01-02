import { useEffect, useState } from 'react'
import { History, X, MessagesSquare } from 'lucide-react'
import type { Suggestion, Thread, ThreadMeta } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'

/** Where things stand, for somebody who comes back to a thread. */
export function Recap({ thread: t }: { thread: Thread }) {
  const r = t.recap
  if (!r || r.after !== t.messages.at(-1)?.id) return null
  return <div className="recap" role="note" aria-label="Recap"><History /><p><strong>Recap</strong> <span translate="no">{r.text}</span></p><button className="icon" aria-label="Close the recap" title="Close. Settings, General has a switch for recaps." onClick={() => void api.updateThread(t.id, { recap: { ...r, after: '' } }).catch(() => {})}><X /></button></div>
}

/** Which threads have not answered yet. */
export function Waiting({ thread: t, threads, onOpen }: { thread: Thread; threads: ThreadMeta[]; onOpen(id: string): void }) {
  const of = threads.filter((x) => t.waitsFor?.includes(x.id))
  return of.length ? <div className="recap waiting" role="status"><MessagesSquare /><p>Waiting for an answer from {of.map((x, i) => <span key={x.id}>{i > 0 && ', '}<button className="link" translate="no" onClick={() => onOpen(x.id)}>{x.title}</button></span>)}. You can keep writing.</p></div> : null
}

/** What could be done here, for a thread that has not begun. */
export function Suggestions({ id, onText, onOpen }: { id: string; onText(text: string): void; onOpen(id: string): void }) {
  const [list, setList] = useState<Suggestion[]>([])
  useEffect(() => { let live = true; api.suggestions(id).then((l) => { if (live) setList(l) }, () => {}); return () => { live = false } }, [id])
  return list.length ? <div className="suggestions" aria-label="Suggestions">{list.map((s) => <Button key={s.label} onClick={() => (s.threadId ? onOpen(s.threadId) : onText(s.text))}>{s.label}</Button>)}</div> : null
}

/** What the user might say next, in the model's opinion. The request reuses what the server has already read. */
export function FollowUps({ id, onText }: { id: string; onText(text: string): void }) {
  const [list, setList] = useState<string[]>([])
  useEffect(() => {
    let live = true
    // Somebody who answers at once needs no ideas, and the server is free for them.
    const timer = setTimeout(() => api.followUps(id).then((l) => { if (live) setList(l) }, () => {}), 4000)
    return () => { live = false; clearTimeout(timer) }
  }, [id])
  // Tab takes the first one while nothing is written.
  useEffect(() => {
    const first = list[0]
    if (!first) return
    const take = (e: KeyboardEvent) => { const el = document.activeElement; if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && el instanceof HTMLTextAreaElement && el.closest('.composer') && !el.value) { e.preventDefault(); e.stopPropagation(); onText(first); setList([]) } }
    window.addEventListener('keydown', take, true)
    return () => window.removeEventListener('keydown', take, true)
  }, [list])
  return list.length ? <div className="suggestions next" aria-label="Suggested messages">{list.map((s) => <Button key={s} onClick={() => { onText(s); setList([]) }}>{s}</Button>)}</div> : null
}
