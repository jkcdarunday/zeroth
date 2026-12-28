import { useEffect, useRef } from 'react'

const COLOURS = ['#339cff', '#f0b45e', '#6cc18a', '#ee7a70', '#b98ae8']
/** A short burst over the whole window. */
export function Confetti({ onDone }: { onDone(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current!, c = el.getContext('2d')!, w = (el.width = innerWidth), h = (el.height = innerHeight)
    const bits = Array.from({ length: 160 }, (_, i) => ({ x: w * (i % 2 ? 0.2 : 0.8), y: h * 0.7, vx: (Math.random() - 0.5) * 14 + (i % 2 ? 6 : -6), vy: -9 - Math.random() * 11, turn: Math.random() * 6, spin: (Math.random() - 0.5) * 0.4, colour: COLOURS[i % COLOURS.length]! }))
    let frame = 0, n = 0
    const draw = () => {
      c.clearRect(0, 0, w, h)
      for (const b of bits) {
        b.x += b.vx; b.y += b.vy; b.vy += 0.35; b.vx *= 0.985; b.turn += b.spin
        c.save(); c.translate(b.x, b.y); c.rotate(b.turn); c.fillStyle = b.colour; c.fillRect(-4, -2.5 * Math.abs(Math.cos(b.turn * 2)) - 1, 8, 5 * Math.abs(Math.cos(b.turn * 2)) + 2); c.restore()
      }
      if (n++ < 180) frame = requestAnimationFrame(draw); else onDone()
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [])
  return <canvas ref={canvas} className="confetti" aria-hidden />
}
