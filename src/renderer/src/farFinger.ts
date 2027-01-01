import { type PointerEvent, useEffect, useRef } from 'react'

export interface Point { x: number; y: number }

/** Where in the picture that is, from 0 to 1. It stands at the top of its box, in the middle, and seldom fills it. */
function within(img: HTMLCanvasElement, e: { clientX: number; clientY: number }) {
  const { left, top, width, height } = img.parentElement!.getBoundingClientRect(), by = Math.min(width / img.width, height / img.height), w = img.width * by, h = img.height * by
  return { x: (e.clientX - left - (width - w) / 2) / w, y: (e.clientY - top) / h, w, h }
}
const inside = (p: Point) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1

/** What a finger does on the picture of a page: a tap, scrolling that glides on, or holding to select. All in parts of the picture. */
export function useFinger(does: { tap(at: Point): void; scroll(by: Point, at: Point): void; select(from: Point, to: Point, done: boolean): void }) {
  const now = useRef(does)
  now.current = does
  const finger = useRef<{ id: number; from: Point; x: number; y: number; at: number; speed: Point; what?: 'scroll' | 'select'; /** Only up and down, or only sideways. */ along?: 'x' | 'y'; hold: number }>(undefined), glide = useRef(0)
  const still = () => { cancelAnimationFrame(glide.current); glide.current = 0 }
  useEffect(() => () => { still(); clearTimeout(finger.current?.hold) }, [])
  const end = (e: PointerEvent<HTMLCanvasElement>, lifted: boolean) => {
    const f = finger.current
    if (!f || f.id !== e.pointerId) return
    clearTimeout(f.hold); finger.current = undefined
    const p = within(e.currentTarget, e)
    if (f.what === 'select') return now.current.select(f.from, p, true)
    if (!lifted) return
    if (!f.what) return now.current.tap(f.from)
    // Held still before it was lifted: nothing glides.
    if (e.timeStamp - f.at > 80) return
    let { x, y } = f.speed, last = performance.now()
    const step = (t: number) => {
      const ms = Math.min(50, t - last); last = t
      now.current.scroll({ x: x * ms, y: y * ms }, f.from)
      const less = Math.exp(-ms / 325); x *= less; y *= less
      glide.current = Math.hypot(x * p.w, y * p.h) > .03 ? requestAnimationFrame(step) : 0
    }
    glide.current = requestAnimationFrame(step)
  }
  return {
    onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => {
      if (finger.current) return
      const gliding = !!glide.current, p = within(e.currentTarget, e)
      still()
      if (!inside(p)) return
      e.currentTarget.setPointerCapture(e.pointerId)
      // A finger that stops the gliding does not press anything.
      const f = { id: e.pointerId, from: p, x: e.clientX, y: e.clientY, at: e.timeStamp, speed: { x: 0, y: 0 }, what: gliding ? 'scroll' as const : undefined, hold: 0 }
      finger.current = f
      if (!gliding) f.hold = window.setTimeout(() => { finger.current!.what = 'select'; navigator.vibrate?.(12); now.current.select(p, p, false) }, 450)
    },
    onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => {
      const f = finger.current
      if (!f || f.id !== e.pointerId) return
      const p = within(e.currentTarget, e), x = f.x - e.clientX, y = f.y - e.clientY
      if (f.what === 'select') return now.current.select(f.from, p, false)
      if (!f.what) { if (Math.hypot(x, y) < 9) return; clearTimeout(f.hold); f.what = 'scroll'; f.along = Math.abs(y) > Math.abs(x) * 1.5 ? 'y' : Math.abs(x) > Math.abs(y) * 1.5 ? 'x' : undefined }
      const by = { x: f.along === 'y' ? 0 : x / p.w, y: f.along === 'x' ? 0 : y / p.h }, ms = Math.max(1, e.timeStamp - f.at)
      f.speed = { x: f.speed.x * .4 + by.x / ms * .6, y: f.speed.y * .4 + by.y / ms * .6 }
      f.x = e.clientX; f.y = e.clientY; f.at = e.timeStamp
      now.current.scroll(by, f.from)
    },
    onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => end(e, true),
    onPointerCancel: (e: PointerEvent<HTMLCanvasElement>) => end(e, false),
    onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
  }
}
