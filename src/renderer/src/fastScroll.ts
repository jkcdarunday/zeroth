/** How much further the wheel goes with Shift. */
export const FASTER = 5
/** In how many milliseconds about two thirds of the way are done. */
const GLIDE = 70
/** With Shift held, some systems turn the wheel sideways before we hear of it. */
export const wheelWay = (e: WheelEvent) => e.deltaY || e.deltaX

const scrolls = (style: string, room: number) => room > 1 && /auto|scroll/.test(style)

/** Shift makes the wheel go faster, except over what scrolls sideways: there it does that, as everywhere. */
export function scrollFaster() {
  // Moved by ourselves: every smooth scroll of the browser begins from a standstill, so that it would halt at each notch.
  let going: { el: Element; at: number; to: number; last: number } | undefined
  const move = (now: number) => {
    const g = going
    if (!g) return
    // What others have scrolled meanwhile, or what has grown above, counts as well.
    const moved = g.el.scrollTop - g.at
    if (Math.abs(moved) > 1) { g.at += moved; g.to += moved }
    g.to = Math.max(0, Math.min(g.el.scrollHeight - g.el.clientHeight, g.to))
    g.at += (g.to - g.at) * (1 - Math.exp(-Math.max(0, now - g.last) / GLIDE)); g.last = now
    if (Math.abs(g.to - g.at) < 1) { g.at = g.to; going = undefined }
    g.el.scrollTop = g.at
    if (going) requestAnimationFrame(move)
  }
  document.addEventListener('wheel', (e) => {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    for (let el = e.target as Element | null; el; el = el.parentElement) {
      const s = getComputedStyle(el), room = el.scrollHeight - el.clientHeight
      if (scrolls(s.overflowX, el.scrollWidth - el.clientWidth)) return
      if (!scrolls(s.overflowY, room)) continue
      const step = wheelWay(e) * FASTER * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1)
      e.preventDefault()
      const still = document.documentElement.dataset.motion === 'on' || (document.documentElement.dataset.motion !== 'off' && matchMedia('(prefers-reduced-motion: reduce)').matches)
      if (still) { el.scrollTop += step; return }
      if (going?.el === el) { going.to += step; return }
      const idle = !going
      going = { el, at: el.scrollTop, to: el.scrollTop + step, last: performance.now() }
      if (idle) requestAnimationFrame(move)
      return
    }
  }, { passive: false })
}
