import { useEffect, useRef } from 'react'
import { onPhone } from './phoneApp'

/** What a swipe leads to. With `moves` that part of the page goes along with the finger. */
export interface Swipe { moves?: string; /** Shows what lies under it meanwhile. */ over?: boolean; run(): void }
export type Way = 'left' | 'right'

/** Whether something between the finger and the page can still be scrolled that way, or needs the finger for itself. */
function taken(from: Element, way: Way): boolean {
  if (from.closest('textarea, input, select, .far img, canvas, .overlay, .menu-box, .menu-veil, .viewer, [role=dialog], .settings')) return true
  for (let e: Element | null = from; e && e !== document.body; e = e.parentElement) {
    if (e.scrollWidth <= e.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(e).overflowX)) continue
    if (way === 'right' ? e.scrollLeft > 0 : e.scrollLeft < e.scrollWidth - e.clientWidth - 1) return true
  }
  return false
}

/** Swipes across the page of a phone. `to` says what one of them does right now, if anything. */
export function useSwipes(to: (way: Way) => Swipe | undefined) {
  const find = useRef(to)
  find.current = to
  useEffect(() => {
    let start: { x: number; y: number; at: number; on: Element } | undefined, swipe: Swipe | undefined, part: HTMLElement | null = null, way: Way = 'right', by = 0
    const app = () => document.querySelector<HTMLElement>('.app')
    const clean = () => { part?.style.removeProperty('transform'); part?.style.removeProperty('transition'); app()?.removeAttribute('data-swipe') }
    const begin = (e: TouchEvent) => {
      const t = e.touches[0]!
      start = e.touches.length === 1 && !swipe && onPhone() && getSelection()?.isCollapsed !== false ? { x: t.clientX, y: t.clientY, at: e.timeStamp, on: e.target as Element } : undefined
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
        swipe = Math.abs(x) > Math.abs(y) * 1.4 && !taken(start.on, way) ? find.current(way) : undefined
        if (!swipe) { start = undefined; return }
        part = swipe.moves ? document.querySelector<HTMLElement>(swipe.moves) : null
        if (part && swipe.over) app()?.setAttribute('data-swipe', '')
      }
      e.preventDefault()
      by = way === 'right' ? Math.max(0, x) : Math.min(0, x)
      if (part) { part.style.transition = 'none'; part.style.transform = `translateX(${by}px)` }
    }
    const end = (e: TouchEvent) => {
      const s = swipe, from = start
      start = undefined
      if (!s || !from) return
      const fast = Math.abs(by) / Math.max(1, e.timeStamp - from.at) > .45 && Math.abs(by) > 30
      const go = e.type === 'touchend' && (fast || Math.abs(by) > (part ? innerWidth * .35 : 70))
      const done = () => { swipe = undefined; if (go) s.run(); requestAnimationFrame(() => { if (!swipe) clean() }) }
      if (!part) return done()
      part.style.transition = 'transform .18s ease-out'; part.style.transform = go ? `translateX(${way === 'right' ? '100%' : '-100%'})` : 'translateX(0)'
      setTimeout(done, 190)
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
