import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'
import { useGiveBack } from './focus'

const STOPS = 'button, input, select, textarea, a[href], summary, [tabindex]:not([tabindex="-1"])'

/** What lies over the rest until it is closed. It has the keyboard as long as it is there: Escape and a click beside it close it, and Tab stays inside. */
export function Overlay({ className = '', beside = true, onClose, children }: { className?: string; /** Whether a click beside it closes it as well. */ beside?: boolean; onClose(): void; children: ReactNode }) {
  useGiveBack()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (box.current!.contains(document.activeElement)) return
    // One that begins with a field to fill in is ready for typing.
    const first = box.current!.querySelector<HTMLElement>(STOPS), text = first?.matches('input:not([type=checkbox], [type=range], [type=radio]), textarea') && !window.matchMedia('(pointer: coarse)').matches;
    (text ? first! : box.current!).focus()
  }, [])
  const key = (e: KeyboardEvent) => {
    // An open list closes by itself.
    if ((e.target as Element).closest('select')?.matches(':open')) return
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    if (e.key !== 'Tab' || !box.current!.contains(e.target as Element)) return
    const all = [...box.current!.querySelectorAll<HTMLElement>(STOPS)].filter((x) => !x.matches(':disabled') && x.checkVisibility()), at = document.activeElement
    const to = e.shiftKey ? (at === all[0] || at === box.current) && all.at(-1) : at === all.at(-1) && all[0]
    if (to) { e.preventDefault(); to.focus() }
  }
  return <div ref={box} tabIndex={-1} className={`overlay ${className}`} onMouseDown={(e) => { if (beside && e.target === e.currentTarget) onClose() }} onKeyDown={key}>{children}</div>
}
