import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, RotateCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { BrowserState, Thread } from '../../shared/types'
import { addressOf } from './address'
import { api } from './api'
import { Button } from './Button'
import { type Look, type Point, useFinger } from './farFinger'
import { type Frame, watchPage } from './webBridge'

/** The page on the computer as a picture, with taps and keys passed on. */
export function FarBrowser({ thread, state, search, may, onError }: { thread: Thread; /** Whether it may be used from here, or only looked at. */ may: boolean; state?: BrowserState; search: string; onError(e: unknown): void }) {
  const [there, setThere] = useState(false), [address, setAddress] = useState(''), [text, setText] = useState(''), [chosen, setChosen] = useState(''), url = state?.tabs.find((t) => t.id === state.active)?.url ?? ''
  const empty = !url || url === 'about:blank', id = thread.id, canvas = useRef<HTMLCanvasElement>(null)
  /** The finger is ahead of the picture by as much as the computer has not shown yet. The picture is moved by that, so that it follows at once. */
  const way = useRef<{ as: string; n: number; to: Point; done: Point; /** Requests on their way. */ open: number; sent?: Point; at: Point }>({ at: { x: .5, y: .5 }, as: '', n: 0, to: { x: 0, y: 0 }, done: { x: 0, y: 0 }, open: 0 })
  const look = useRef<Look>({ by: 1, x: 0, y: 0 })
  const place = () => {
    const c = canvas.current, { to, done } = way.current
    if (!c?.width) return
    const by = Math.min(c.clientWidth / c.width, c.clientHeight / c.height), ahead = (a: number, b: number) => Math.max(-1, Math.min(1, b - a))
    const l = look.current, x = l.x + ahead(to.x, done.x) * c.width * by * l.by, y = l.y + ahead(to.y, done.y) * c.height * by * l.by
    c.style.transform = l.by === 1 && !x && !y ? '' : `translate(${x}px, ${y}px) scale(${l.by})`
  }
  useEffect(() => {
    let next: Frame | undefined, drawing = false, seen = 0, told = 0, telling = 0, over = false
    /** One says it for all before, so a few at once are enough. A browser has six connections for all of this. */
    const tell = async () => { if (telling >= 2) return; telling++; while (told !== seen && !over) { const n = told = seen; await api.browserSeen(way.current.as, n).catch(() => new Promise((r) => setTimeout(r, 1000)).then(() => { if (told === n) told = 0 })) } telling-- }
    const draw = async () => {
      if (drawing) return
      drawing = true
      while (next && !over) {
        const f = next, as = way.current.as; next = undefined
        const picture = f.data.size ? await createImageBitmap(f.data).catch(() => undefined) : undefined, c = canvas.current
        if (!f.data.size && !over && as === way.current.as) { way.current.done = f.done; place() }
        if (picture && c && !over && as === way.current.as) {
          if (c.width !== picture.width || c.height !== picture.height) { c.width = picture.width; c.height = picture.height }
          c.getContext('2d')!.drawImage(picture, 0, 0); picture.close(); c.dataset.n = String(f.n)
          way.current.done = f.done; place(); setThere(true)
        }
        seen = f.n; void tell()
      }
      drawing = false
    }
    const stop = watchPage(id, () => { seen = told = 0; next = undefined; way.current = { at: { x: .5, y: .5 }, as: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''), n: 0, to: { x: 0, y: 0 }, done: { x: 0, y: 0 }, open: 0 }; return way.current.as }, innerWidth * devicePixelRatio, (f) => { next = f.data.size || !next ? f : { ...f, data: next.data }; void draw() })
    return () => { over = true; stop() }
  }, [id])
  useEffect(() => { look.current = { by: 1, x: 0, y: 0 }; place() }, [url, state?.active])
  useEffect(() => setAddress(url === 'about:blank' ? '' : url), [url])
  const touch = (what: Parameters<typeof api.browserTouch>[1]) => { setChosen(''); void api.browserTouch(id, what).catch(onError) }
  const go = (a: Parameters<typeof api.browserNavigate>[1]) => { setChosen(''); void api.browserNavigate(id, a).catch(onError) }
  /** The whole way is sent each time, so a few may be on their way at once. */
  const drag = (at: Point) => {
    const w = way.current
    w.at = at
    if (w.open >= 2) return
    w.open++; const n = ++w.n
    void api.browserTouch(id, { drag: { ...w.to }, at, as: w.as, n }).catch((e) => { w.to = { ...w.done }; place(); onError(e) }).finally(() => { if (w !== way.current) return; w.open--; if (w.sent !== undefined && (w.sent.x !== w.to.x || w.sent.y !== w.to.y)) drag(at) })
    w.sent = { ...w.to }
  }
  /** What is still to be scrolled comes before anything that is done at a place of the picture. */
  const after = () => { const w = way.current; return { drag: { ...w.to }, at: w.at, as: w.as, n: ++w.n } }
  const marking = useRef<{ next?: { from: Point; to: Point; done: boolean }; on?: boolean }>({})
  const select = async (from: Point, to: Point, done: boolean) => {
    const m = marking.current
    m.next = { from, to, done }
    if (m.on) return
    m.on = true
    try { while (m.next) { const { done, ...select } = m.next; m.next = undefined; const said = await api.browserTouch(id, { select, done, after: after() }); if (done) setChosen(said ?? '') } } catch (e) { m.next = undefined; onError(e) } finally { m.on = false }
  }
  const finger = useFinger(look, { look: place, tap: (click) => touch({ click, after: after() }), scroll: (by, at) => { const w = way.current; w.to = { x: w.to.x + by.x, y: w.to.y + by.y }; place(); drag(at) }, select: (from, to, done) => void select(from, to, done) })
  return <div className="far">
    {may && <form className="bar" onSubmit={(e) => { e.preventDefault(); if (address.trim()) go({ url: addressOf(address.trim(), search) }) }}>
      <button type="button" className="icon" aria-label="Back" title="Back" onClick={() => go('back')}><ArrowLeft /></button><button type="button" className="icon" aria-label="Forward" title="Forward" onClick={() => go('forward')}><ArrowRight /></button><button type="button" className="icon" aria-label="Reload" title="Reload" onClick={() => go('reload')}><RotateCw /></button>
      <input className="grow" aria-label="Address" inputMode="url" autoCapitalize="off" value={address} onChange={(e) => setAddress(e.target.value)} /></form>}
    <div className="sight"><canvas ref={canvas} hidden={empty} width={0} height={0} role="img" aria-label="The page on the computer" {...(may && finger)} />{(!there || empty) && <p className="hint">{empty ? may ? 'Nothing to see yet. Give an address above.' : 'No page is open.' : 'One moment…'}</p>}</div>
    {chosen && <div className="bar chosen"><span className="grow" translate="no">{chosen}</span><Button kind="primary" onClick={() => void navigator.clipboard.writeText(chosen).then(() => setChosen(''), onError)}>Copy</Button><button type="button" className="icon" aria-label="Close" title="Close" onClick={() => setChosen('')}><X /></button></div>}
    {!may ? <p className="hint">You can only watch from here. To use pages too, switch on "The browser" on the computer, in Settings, Connections.</p> : <form className="bar" onSubmit={(e) => { e.preventDefault(); touch(text ? { type: text } : { key: 'Enter' }); setText('') }}>
      <input className="grow" aria-label="Text to type into the page" placeholder="Tap a field above, then type here" value={text} onChange={(e) => setText(e.target.value)} />
      <Button>{text ? 'Type' : 'Enter'}</Button><button type="button" className="icon" aria-label="Scroll up" title="Scroll up" onClick={() => touch({ scroll: -500 })}><ChevronUp /></button><button type="button" className="icon" aria-label="Scroll down" title="Scroll down" onClick={() => touch({ scroll: 500 })}><ChevronDown /></button></form>}
  </div>
}
