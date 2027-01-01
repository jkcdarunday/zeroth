import { type PointerEvent, useEffect, useRef } from 'react'

export interface Point { x: number; y: number }

/** How the picture is looked at: how much larger, and how far it is moved then, in px. */
export interface Look { by: number; x: number; y: number }
const MOST = 5

/** Where in the picture that is, from 0 to 1, and how large the picture is now. It stands at the top of its box, in the middle, and seldom fills it. */
function within(img: HTMLCanvasElement, e: { clientX: number; clientY: number }, look: Look) {
  const { left, top, width, height } = img.parentElement!.getBoundingClientRect(), fit = Math.min(width / img.width, height / img.height), w = img.width * fit, h = img.height * fit
  return { x: ((e.clientX - left - look.x) / look.by - (width - w) / 2) / w, y: (e.clientY - top - look.y) / look.by / h, w: w * look.by, h: h * look.by, left, top, width, height }
}
const inside = (p: Point) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
const between = (n: number, least: number, most: number) => Math.max(least, Math.min(most, n))

interface Finger { id: number; from: Point; x: number; y: number; at: number; speed: Point; what?: 'scroll' | 'select'; /** Only up and down, or only sideways. */ along?: 'x' | 'y'; hold: number }
interface Pinch { a: Spot; b: Spot; wide: number; middle: Point; look: Look }
interface Spot extends Point { id: number }

/** What fingers do on the picture of a page: a tap, scrolling that glides on, holding to select, and two to look closer. Places and ways are parts of the picture. `look` is changed here, and `does.look` shows it. */
export function useFinger(look: { current: Look }, does: { tap(at: Point): void; scroll(by: Point, at: Point): void; select(from: Point, to: Point, done: boolean): void; look(): void }) {
  const now = useRef(does)
  now.current = does
  const finger = useRef<Finger>(undefined), pinch = useRef<Pinch>(undefined), glide = useRef(0)
  const still = () => { cancelAnimationFrame(glide.current); glide.current = 0 }
  useEffect(() => () => { still(); clearTimeout(finger.current?.hold) }, [])
  /** Never so far that there is nothing to see. */
  const keep = (img: HTMLCanvasElement, l: Look): Look => {
    const { width, height, h } = within(img, { clientX: 0, clientY: 0 }, { ...l, x: 0, y: 0 })
    return { by: l.by, x: between(l.x, width * (1 - l.by), 0), y: between(l.y, Math.min(0, height - h), 0) }
  }
  /** Moves by so many px: what is looked at closely first, and the page by what is left. */
  const move = (img: HTMLCanvasElement, x: number, y: number, at: Point) => {
    const was = look.current, l = look.current = was.by > 1 ? keep(img, { ...was, x: was.x - x, y: was.y - y }) : was, { w, h } = within(img, { clientX: 0, clientY: 0 }, l)
    if (l !== was) now.current.look()
    const left = { x: x - (was.x - l.x), y: y - (was.y - l.y) }
    if (Math.abs(left.x) > .01 || Math.abs(left.y) > .01) now.current.scroll({ x: left.x / w, y: left.y / h }, at)
  }
  const end = (e: PointerEvent<HTMLCanvasElement>, lifted: boolean) => {
    const two = pinch.current
    if (two && (two.a.id === e.pointerId || two.b.id === e.pointerId)) {
      const other = two.a.id === e.pointerId ? two.b : two.a, img = e.currentTarget
      pinch.current = undefined
      if (look.current.by < 1.06) { look.current = { by: 1, x: 0, y: 0 }; now.current.look() }
      // The one that is left goes on moving it.
      finger.current = { id: other.id, from: within(img, { clientX: other.x, clientY: other.y }, look.current), x: other.x, y: other.y, at: e.timeStamp, speed: { x: 0, y: 0 }, what: 'scroll', hold: 0 }
      return
    }
    const f = finger.current
    if (!f || f.id !== e.pointerId) return
    clearTimeout(f.hold); finger.current = undefined
    if (f.what === 'select') return now.current.select(f.from, within(e.currentTarget, e, look.current), true)
    if (!lifted) return
    if (!f.what) return now.current.tap(f.from)
    // Held still before it was lifted: nothing glides.
    if (e.timeStamp - f.at > 80) return
    const img = e.currentTarget
    let { x, y } = f.speed, last = performance.now()
    const step = (t: number) => {
      const ms = Math.min(50, t - last); last = t
      move(img, x * ms, y * ms, f.from)
      const less = Math.exp(-ms / 325); x *= less; y *= less
      glide.current = Math.hypot(x, y) > .03 ? requestAnimationFrame(step) : 0
    }
    glide.current = requestAnimationFrame(step)
  }
  return {
    onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => {
      const first = finger.current
      if (first) {
        if (pinch.current || first.what === 'select') return
        clearTimeout(first.hold); finger.current = undefined
        e.currentTarget.setPointerCapture(e.pointerId)
        const a = { id: first.id, x: first.x, y: first.y }, b = { id: e.pointerId, x: e.clientX, y: e.clientY }
        pinch.current = { a, b, wide: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, look: look.current }
        return
      }
      if (pinch.current) return
      const gliding = !!glide.current, p = within(e.currentTarget, e, look.current)
      still()
      if (!inside(p)) return
      e.currentTarget.setPointerCapture(e.pointerId)
      // A finger that stops the gliding does not press anything.
      const f: Finger = { id: e.pointerId, from: p, x: e.clientX, y: e.clientY, at: e.timeStamp, speed: { x: 0, y: 0 }, what: gliding ? 'scroll' : undefined, hold: 0 }
      finger.current = f
      if (!gliding) f.hold = window.setTimeout(() => { f.what = 'select'; navigator.vibrate?.(12); now.current.select(p, p, false) }, 450)
    },
    onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => {
      const two = pinch.current
      if (two) {
        const spot = two.a.id === e.pointerId ? two.a : two.b.id === e.pointerId ? two.b : undefined
        if (!spot) return
        spot.x = e.clientX; spot.y = e.clientY
        const { left, top } = within(e.currentTarget, e, look.current), by = between(two.look.by * Math.hypot(two.a.x - two.b.x, two.a.y - two.b.y) / two.wide, 1, MOST), more = by / two.look.by
        // What was between the fingers stays between them.
        look.current = keep(e.currentTarget, { by, x: (two.a.x + two.b.x) / 2 - left - (two.middle.x - left - two.look.x) * more, y: (two.a.y + two.b.y) / 2 - top - (two.middle.y - top - two.look.y) * more })
        return now.current.look()
      }
      const f = finger.current
      if (!f || f.id !== e.pointerId) return
      const x = f.x - e.clientX, y = f.y - e.clientY
      if (f.what === 'select') return now.current.select(f.from, within(e.currentTarget, e, look.current), false)
      if (!f.what) { if (Math.hypot(x, y) < 9) return; clearTimeout(f.hold); f.what = 'scroll'; f.along = look.current.by > 1 ? undefined : Math.abs(y) > Math.abs(x) * 1.5 ? 'y' : Math.abs(x) > Math.abs(y) * 1.5 ? 'x' : undefined }
      const by = { x: f.along === 'y' ? 0 : x, y: f.along === 'x' ? 0 : y }, ms = Math.max(1, e.timeStamp - f.at)
      f.speed = { x: f.speed.x * .4 + by.x / ms * .6, y: f.speed.y * .4 + by.y / ms * .6 }
      f.x = e.clientX; f.y = e.clientY; f.at = e.timeStamp
      move(e.currentTarget, by.x, by.y, f.from)
    },
    onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => end(e, true),
    onPointerCancel: (e: PointerEvent<HTMLCanvasElement>) => end(e, false),
    onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
  }
}
