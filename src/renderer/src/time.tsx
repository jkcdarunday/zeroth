import { useEffect, useState } from 'react'

/** As short as it can be: 8s, 2m 5s, 3h 10m, 2d 4h. */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000)), two = (a: number, x: string, b: number, y: string) => `${a}${x}${b ? ` ${b}${y}` : ''}`
  return s < 60 ? `${s}s` : s < 3600 ? two(Math.floor(s / 60), 'm', s % 60, 's') : s < 86_400 ? two(Math.floor(s / 3600), 'h', Math.floor((s % 3600) / 60), 'm') : two(Math.floor(s / 86_400), 'd', Math.floor((s % 86_400) / 3600), 'h')
}
/** Time that goes on. `before` is what came before `since`. */
export function Ticking({ since, before = 0 }: { since: number; before?: number }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t) }, [])
  return <>{span(before + Date.now() - since)}</>
}
