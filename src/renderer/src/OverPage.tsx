import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from './api'

let view: Window | null = null, dressed: Promise<unknown> = Promise.resolve()

/** The view above the pages, with the styles and the theme of this window. */
function open(): Window | null {
  const fresh = !view || view.closed
  if (fresh) view = window.open('about:blank', 'over-page')
  if (!view) return null
  const { documentElement: html, head, body } = view.document
  for (const a of document.documentElement.attributes) html.setAttribute(a.name, a.value)
  body.className = 'over'
  // Links are loaded once; what themes write into the page can change.
  for (const s of head.querySelectorAll('style')) s.remove()
  for (const s of document.head.querySelectorAll('style')) head.append(s.cloneNode(true))
  if (fresh) dressed = Promise.all([...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map((l) => new Promise((done) => {
    const copy = view!.document.createElement('link')
    copy.rel = 'stylesheet'; copy.href = l.href; copy.onload = copy.onerror = done
    head.prepend(copy)
  })))
  return view
}

/** Menus of the browser. Over a page, which is a view of its own above this window, they are drawn in another view above that. */
export function OverPage({ on, above, focus, onClose, children }: { on: boolean; above: boolean; focus: boolean; onClose(): void; children: ReactNode }) {
  const [into, setInto] = useState<HTMLElement>(), spot = useRef<HTMLDivElement>(null), close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const w = on && above ? open() : null
    if (!w) return
    let gone = false
    const place = () => {
      const a = spot.current!.getBoundingClientRect(), b = spot.current!.closest('.browser')!.getBoundingClientRect()
      if (!gone) void api.browserOver({ x: b.x, y: a.y, width: b.width, height: b.bottom - a.y }, focus)
    }
    setInto(w.document.body)
    void dressed.then(place)
    const watch = new ResizeObserver(place)
    watch.observe(spot.current!.closest('.browser')!)
    return () => { gone = true; watch.disconnect(); setInto(undefined); void api.browserOver() }
  }, [on, above, focus])
  useEffect(() => {
    if (!on) return
    const press = (e: MouseEvent) => { if (!(e.target as Element).closest?.('.floats > *, [data-panel], .address input')) close.current() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current() }
    const docs = [document, ...(into ? [into.ownerDocument] : [])]
    for (const d of docs) { d.addEventListener('mousedown', press); d.addEventListener('keydown', key) }
    return () => { for (const d of docs) { d.removeEventListener('mousedown', press); d.removeEventListener('keydown', key) } }
  }, [on, into])
  const box = <div className="floats">{children}</div>
  return <><div ref={spot} />{into ? createPortal(box, into) : !(on && above) && box}</>
}
