import { type ReactNode, useEffect, useRef } from 'react'
import { useGiveBack } from './focus'

/** A page of its own next to the sidebar, in the place of the thread: library, scheduled tasks and so on. */
export function Place({ label, className = '', onClose, children }: { label: string; className?: string; onClose(): void; children: ReactNode }) {
  useGiveBack()
  const box = useRef<HTMLDivElement>(null)
  // Without the focus, Escape would not reach it.
  useEffect(() => { if (!box.current!.contains(document.activeElement)) box.current!.focus() }, [])
  return (
    <div ref={box} tabIndex={-1} className="overlay whole" onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <div className={`dialog ${className}`} role="dialog" aria-label={label}>{children}</div>
    </div>
  )
}
