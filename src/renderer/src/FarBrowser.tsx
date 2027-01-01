import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, RotateCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { BrowserState, ImageData, Thread } from '../../shared/types'
import { addressOf } from './address'
import { api } from './api'
import { Button } from './Button'
import { useFinger } from './farFinger'

/** The page on the computer as a picture, with taps and keys passed on. */
export function FarBrowser({ thread, state, search, onError }: { thread: Thread; state?: BrowserState; search: string; onError(e: unknown): void }) {
  const [image, setImage] = useState<ImageData>(), [address, setAddress] = useState(''), [text, setText] = useState(''), url = state?.tabs.find((t) => t.id === state.active)?.url ?? ''
  const [chosen, setChosen] = useState('')
  const id = thread.id, alive = useRef(true), looking = useRef(false), lively = useRef(0)
  /** Takes pictures one after the other while something moves, otherwise now and then. */
  const look = async () => {
    if (looking.current || document.hidden) return
    looking.current = true
    do await api.browserShot(id, true).then((x) => { if (alive.current) setImage(x) }, () => new Promise((r) => setTimeout(r, 300))); while (alive.current && Date.now() < lively.current)
    looking.current = false
  }
  const watch = (ms: number) => { lively.current = Math.max(lively.current, Date.now() + ms); void look() }
  useEffect(() => { alive.current = true; watch(1500); const t = setInterval(() => void look(), 1500); return () => { alive.current = false; clearInterval(t) } }, [id, state?.active])
  useEffect(() => setAddress(url === 'about:blank' ? '' : url), [url])
  type Touch = Parameters<typeof api.browserTouch>[1]
  const touch = (what: Touch) => { setChosen(''); void api.browserTouch(id, what).then(() => watch(800)).catch(onError) }
  const go = (a: Parameters<typeof api.browserNavigate>[1]) => { setChosen(''); void api.browserNavigate(id, a).then(() => watch(1500)).catch(onError) }
  // One at a time: what the finger does meanwhile goes along with the next.
  const next = useRef<Touch>(undefined), sending = useRef(false)
  const send = async (what: Touch) => {
    const n = next.current
    next.current = n && 'move' in n && 'move' in what ? { move: { x: n.move.x + what.move.x, y: n.move.y + what.move.y }, at: what.at } : what
    watch(600)
    if (sending.current) return
    sending.current = true
    try { while (next.current) { const now = next.current; next.current = undefined; const said = await api.browserTouch(id, now); if ('select' in now && now.done) setChosen(said ?? '') } } catch (e) { next.current = undefined; onError(e) } finally { sending.current = false }
  }
  const finger = useFinger({ tap: (click) => touch({ click }), scroll: (move, at) => void send({ move, at }), select: (from, to, done) => void send({ select: { from, to }, done }) })
  return <div className="far">
    <form className="bar" onSubmit={(e) => { e.preventDefault(); if (address.trim()) go({ url: addressOf(address.trim(), search) }) }}>
      <button type="button" className="icon" aria-label="Back" title="Back" onClick={() => go('back')}><ArrowLeft /></button><button type="button" className="icon" aria-label="Forward" title="Forward" onClick={() => go('forward')}><ArrowRight /></button><button type="button" className="icon" aria-label="Reload" title="Reload" onClick={() => go('reload')}><RotateCw /></button>
      <input className="grow" aria-label="Address" inputMode="url" autoCapitalize="off" value={address} onChange={(e) => setAddress(e.target.value)} /></form>
    {image ? <img alt="The page on the computer" draggable={false} src={`data:${image.mime};base64,${image.base64}`} {...finger} /> : <p className="hint">Nothing to see yet. Give an address above.</p>}
    {chosen && <div className="bar chosen"><span className="grow" translate="no">{chosen}</span><Button kind="primary" onClick={() => void navigator.clipboard.writeText(chosen).then(() => setChosen(''), onError)}>Copy</Button><button type="button" className="icon" aria-label="Close" title="Close" onClick={() => setChosen('')}><X /></button></div>}
    <form className="bar" onSubmit={(e) => { e.preventDefault(); touch(text ? { type: text } : { key: 'Enter' }); setText('') }}>
      <input className="grow" aria-label="Text to type into the page" placeholder="Tap a field above, then type here" value={text} onChange={(e) => setText(e.target.value)} />
      <Button>{text ? 'Type' : 'Enter'}</Button><button type="button" className="icon" aria-label="Scroll up" title="Scroll up" onClick={() => touch({ scroll: -500 })}><ChevronUp /></button><button type="button" className="icon" aria-label="Scroll down" title="Scroll down" onClick={() => touch({ scroll: 500 })}><ChevronDown /></button></form>
  </div>
}
