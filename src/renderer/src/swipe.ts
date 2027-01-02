import { useEffect, useRef } from 'react'
import { byTouch } from './phoneApp'

/** What a swipe leads to. `part` goes along with the finger, out of sight, or into it when it `enters`. */
export interface Swipe { part: string; enters?: boolean; /** Puts the part there, when the finger sets off. */ begin?(): void; /** It went back instead. */ cancel?(): void; run?(): void }
export type Way = 'left' | 'right'

/** Whether something between the finger and the page can still be scrolled that way, or needs the finger for itself. */
function taken(from: Element, way: Way): boolean {
  if (from.closest('textarea, input, select, .sight, canvas, .overlay:not(.whole), .menu-box, .menu-veil, .viewer, .settings')) return true
  for (let e: Element | null = from; e && e !== document.body; e = e.parentElement) {
    if (e.scrollWidth <= e.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(e).overflowX)) continue
    if (way === 'right' ? e.scrollLeft > 0 : e.scrollLeft < e.scrollWidth - e.clientWidth - 1) return true
  }
  return false
}

/** Swipes across the page of a phone or tablet. `to` says what one of them does right now, if anything, and is told where the finger began. */
export function useSwipes(to: (way: Way, on: Element) => Swipe | undefined) {
  const find = useRef(to)
  find.current = to
  useEffect(() => {
    let start: { x: number; y: number; at: number; on: Element } | undefined, swipe: Swipe | undefined, way: Way = 'right', by = 0, speed = 0, last = { x: 0, at: 0 }
    const app = () => document.querySelector<HTMLElement>('.app'), part = () => (swipe ? [...document.querySelectorAll<HTMLElement>(swipe.part)].at(-1) : undefined)
    /** What goes along can be narrower than the screen. */
    const width = () => part()?.offsetWidth || innerWidth
    const clean = (p?: HTMLElement) => { p?.style.removeProperty('transform'); p?.style.removeProperty('transition'); app()?.removeAttribute('data-swipe') }
    const put = (x: number, how = 'none') => { const p = part(); if (p) { p.style.transition = how; p.style.transform = `translateX(${x}px)` } }
    /** Where it is while the finger is there. */
    const at = () => (swipe?.enters ? (way === 'left' ? width() : -width()) : 0) + by
    /** Lets go: on to where the swipe leads, or back. */
    const leave = (go: boolean) => {
      const s = swipe
      start = undefined
      if (!s) return
      const out = (way === 'right' ? 1 : -1) * width() * (s.enters ? -1 : 1)
      put(go === !!s.enters ? 0 : out, 'transform .2s ease-out')
      setTimeout(() => { const p = part(); if (go) s.run?.(); else s.cancel?.(); swipe = undefined; requestAnimationFrame(() => { if (!swipe) clean(p) }) }, 200)
    }
    const begin = (e: TouchEvent) => {
      // A second finger, or a new one after the end of the last was never heard.
      if (swipe && start) return leave(false)
      const t = e.touches[0]!
      start = e.touches.length === 1 && !swipe && byTouch() && getSelection()?.isCollapsed !== false ? { x: t.clientX, y: t.clientY, at: e.timeStamp, on: e.target as Element } : undefined
      // What is replaced under the finger tells its end only itself.
      if (start) for (const k of ['touchend', 'touchcancel'] as const) e.target?.addEventListener(k, end as EventListener, { once: true })
    }
    const move = (e: TouchEvent) => {
      if (!start) return
      const t = e.touches[0]!, x = t.clientX - start.x, y = t.clientY - start.y
      if (!swipe) {
        // Held first: that selects text, and moving then extends it.
        if (e.timeStamp - start.at > 350 || getSelection()?.isCollapsed === false) { start = undefined; return }
        if (Math.hypot(x, y) < 9) return
        way = x > 0 ? 'right' : 'left'
        // Mostly up or down is scrolling.
        swipe = Math.abs(x) > Math.abs(y) * 1.4 && !taken(start.on, way) ? find.current(way, start.on) : undefined
        if (!swipe) { start = undefined; return }
        app()?.setAttribute('data-swipe', swipe.part.slice(1)); last = { x: t.clientX, at: e.timeStamp }; speed = 0
        // From here on, so that nothing jumps by the way that it took to tell.
        start.x = t.clientX
        swipe.begin?.()
      }
      e.preventDefault()
      by = way === 'right' ? Math.max(0, t.clientX - start.x) : Math.min(0, t.clientX - start.x)
      if (e.timeStamp > last.at) { speed = speed * .3 + (t.clientX - last.x) / (e.timeStamp - last.at) * .7; last = { x: t.clientX, at: e.timeStamp } }
      put(at())
    }
    const end = (e: TouchEvent) => {
      if (!swipe || !start) { start = undefined; return }
      const along = way === 'right' ? speed : -speed, still = e.timeStamp - last.at > 90
      // A flick is enough, and one back takes it back.
      leave(e.type === 'touchend' && (!still && Math.abs(along) > .35 ? along > 0 : Math.abs(by) > width() * .4))
    }
    window.addEventListener('touchstart', begin, { passive: true }); window.addEventListener('touchmove', move, { passive: false }); window.addEventListener('touchend', end); window.addEventListener('touchcancel', end)
    return () => { clean(); window.removeEventListener('touchstart', begin); window.removeEventListener('touchmove', move); window.removeEventListener('touchend', end); window.removeEventListener('touchcancel', end) }
  }, [])
}

/** Pulls down what came from below, until it is let go far enough to close. */
export function pullDown(box: HTMLElement, close: () => void): () => void {
  let from: { y: number; at: number } | undefined, by = 0, pulling = false
  const begin = (e: TouchEvent) => { from = box.scrollTop <= 0 && e.touches.length === 1 ? { y: e.touches[0]!.clientY, at: e.timeStamp } : undefined; by = 0; pulling = false }
  const move = (e: TouchEvent) => {
    if (!from) return
    by = e.touches[0]!.clientY - from.y
    if (!pulling && by < -4) { from = undefined; return }
    if (!pulling && by < 8) return
    pulling = true; e.preventDefault()
    box.style.transition = 'none'; box.style.transform = `translateY(${Math.max(0, by)}px)`
  }
  const end = (e: TouchEvent) => {
    if (!from || !pulling) return
    const go = by > box.offsetHeight * .3 || (by > 30 && by / Math.max(1, e.timeStamp - from.at) > .45)
    from = undefined
    box.style.transition = 'transform .16s ease-out'; box.style.transform = go ? 'translateY(110%)' : ''
    if (go) setTimeout(close, 150)
  }
  box.addEventListener('touchstart', begin, { passive: true }); box.addEventListener('touchmove', move, { passive: false }); box.addEventListener('touchend', end); box.addEventListener('touchcancel', end)
  return () => { box.removeEventListener('touchstart', begin); box.removeEventListener('touchmove', move); box.removeEventListener('touchend', end); box.removeEventListener('touchcancel', end) }
}
