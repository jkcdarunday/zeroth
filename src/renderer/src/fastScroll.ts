/** How much further the wheel goes with Shift. */
export const FASTER = 5
/** With Shift held, some systems turn the wheel sideways before we hear of it. */
export const wheelWay = (e: WheelEvent) => e.deltaY || e.deltaX

const scrolls = (style: string, room: number) => room > 1 && /auto|scroll/.test(style)

/** Shift makes the wheel go faster, except over what scrolls sideways: there it does that, as everywhere. */
export function scrollFaster() {
  /** Where a smooth scroll is on its way to, so that the next notch adds to it. */
  let going: { el: Element; to: number } | undefined
  document.addEventListener('scrollend', () => { going = undefined }, true)
  document.addEventListener('wheel', (e) => {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    for (let el = e.target as Element | null; el; el = el.parentElement) {
      const s = getComputedStyle(el), room = el.scrollHeight - el.clientHeight
      if (scrolls(s.overflowX, el.scrollWidth - el.clientWidth)) return
      if (!scrolls(s.overflowY, room)) continue
      const step = wheelWay(e) * FASTER * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1)
      const to = Math.max(0, Math.min(room, (going?.el === el ? going.to : el.scrollTop) + step))
      e.preventDefault()
      if (Math.abs(to - el.scrollTop) < 1) return
      going = { el, to }
      const still = document.documentElement.dataset.motion === 'on' || (document.documentElement.dataset.motion !== 'off' && matchMedia('(prefers-reduced-motion: reduce)').matches)
      el.scrollTo({ top: to, behavior: still ? 'instant' : 'smooth' })
      return
    }
  }, { passive: false })
}
