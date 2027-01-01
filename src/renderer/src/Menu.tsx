import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { useGiveBack } from './focus'
import { onPhone } from './phoneApp'
import { pullDown } from './swipe'

export interface MenuItem {
  label: string; icon?: ReactNode; note?: string; /** A shortcut that works everywhere. */ keys?: string; /** A letter that picks it while the menu is open. */ letter?: string
  on?: boolean; bad?: boolean; off?: boolean; own?: boolean; items?: MenuEntry[]; run?(): void
}
/** A line between groups, a heading, or something to pick. */
export type MenuEntry = '-' | { title: string; /** A name, which is not translated. */ own?: boolean } | MenuItem | false | undefined
export type Anchor = { x: number; y: number } | Element
const real = (e: MenuEntry): e is MenuItem => !!e && e !== '-' && 'label' in e

// Pages of the browser float above everything, so they step aside for a menu that would lie under them.
const covers = new Map<object, DOMRect>()
const watching = new Set<() => void>()
const changed = () => watching.forEach((f) => f())
export const useCovered = (at: () => DOMRect | undefined) => useSyncExternalStore((f) => { watching.add(f); return () => watching.delete(f) }, () => {
  const b = covers.size ? at() : undefined
  return !!b && [...covers.values()].some((a) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
})

export function Menu({ items, at, label, search, above, onClose, onBack }: { items: MenuEntry[]; at: Anchor; label: string; /** Offers a field to narrow the list. */ search?: string; above?: boolean; onClose(): void; /** Closes only this one, when it hangs on another. */ onBack?(): void }) {
  const [query, setQuery] = useState(''), words = query.toLowerCase().trim()
  const shown = words ? items.filter((e) => real(e) && `${e.label} ${e.note ?? ''}`.toLowerCase().includes(words)) : items
  const list = shown.filter(real).filter((e) => !e.off)
  const [index, setIndex] = useState(search ? 0 : -1), [open, setOpen] = useState<number>()
  const box = useRef<HTMLDivElement>(null), [place, setPlace] = useState<{ left?: number; top?: number }>()
  const back = useRef(document.activeElement), [sheet] = useState(onPhone)
  useGiveBack()
  useLayoutEffect(() => {
    // There it comes from below, over the whole width; the style sheet says where.
    if (sheet) return setPlace({})
    const el = box.current!, w = el.offsetWidth, h = el.offsetHeight, a = at instanceof Element ? at.getBoundingClientRect() : new DOMRect(at.x, at.y, 0, 0)
    const sub = !!onBack
    const left = sub ? (a.right + w + 4 > innerWidth ? a.left - w - 2 : a.right + 2) : Math.min(a.left, innerWidth - w - 8)
    const under = sub ? a.top - 6 : a.bottom + 4
    const top = above || (under + h > innerHeight - 8 && a.top - h - 4 > 8 && !sub) ? a.top - h - 4 : Math.min(under, innerHeight - h - 8)
    setPlace({ left: Math.max(8, left), top: Math.max(8, top) })
  }, [shown.length])
  // What is hidden cannot take the keyboard, so this waits for the place.
  useEffect(() => { if (place) (search ? box.current!.querySelector('input') : box.current)?.focus({ preventScroll: true }) }, [!place])
  useEffect(() => {
    const key = {}
    if (place) { covers.set(key, box.current!.getBoundingClientRect()); changed() }
    return () => { covers.delete(key); changed() }
  }, [place])
  useEffect(() => {
    if (onBack) return
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest?.('.menu-box, .menu-veil') && !(at instanceof Element && at.contains(e.target as Node))) onClose() }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('blur', onClose)
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('blur', onClose) }
  }, [])
  useEffect(() => (sheet ? pullDown(box.current!, onBack ?? onClose) : undefined), [])
  const close = () => { (onBack ?? onClose)(); if (back.current instanceof HTMLElement && back.current.isConnected) back.current.focus({ preventScroll: true }) }
  const pick = (e: MenuItem) => { if (e.items) return setOpen(list.indexOf(e)); onClose(); e.run?.() }
  const key = (e: KeyboardEvent) => {
    e.stopPropagation()
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key], now = list[index]
    if (move) { e.preventDefault(); setOpen(undefined); return setIndex((index + move + list.length) % Math.max(1, list.length)) }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); return close() }
    if ((e.key === 'Enter' || (e.key === ' ' && !search)) && now) { e.preventDefault(); return pick(now) }
    if (e.key === 'ArrowRight' && now?.items) { e.preventDefault(); return setOpen(index) }
    if (e.key === 'ArrowLeft' && onBack) { e.preventDefault(); return close() }
    const hit = !search && !e.ctrlKey && !e.metaKey && !e.altKey && list.find((x) => x.letter?.toLowerCase() === e.key.toLowerCase())
    if (hit) { e.preventDefault(); pick(hit) }
  }
  return createPortal(
    <>{sheet && <div className="menu-veil" onClick={onBack ?? onClose} />}<div ref={box} className={`menu-box ${sheet ? 'below' : ''}`} role="menu" aria-label={label} tabIndex={-1} style={place ?? { visibility: 'hidden' }} onKeyDown={key} onContextMenu={(e) => e.preventDefault()}>
      {search && <label className="menu-search"><Search /><input aria-label={search} placeholder={search} value={query} onChange={(e) => { setQuery(e.target.value); setIndex(0) }} /></label>}
      {shown.map((e, i) => {
        if (!e) return null
        if (e === '-') return <hr key={i} />
        if ('title' in e) return <h3 key={i} translate={e.own ? 'no' : undefined}>{e.title}</h3>
        const n = list.indexOf(e)
        return (
          <div key={i} className="menu-row">
            <button type="button" role={e.on === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={e.on} aria-haspopup={e.items ? 'menu' : undefined} disabled={e.off} className={`${n === index && n >= 0 ? 'on' : ''} ${e.bad ? 'bad' : ''}`}
              onPointerEnter={(p) => { if (sheet || p.pointerType !== 'mouse') return; setIndex(n); setOpen(e.items ? n : undefined) }} onClick={() => pick(e)}>
              {e.icon}<span className="grow"><span translate={e.own ? 'no' : undefined}>{e.label}</span>{e.note && <small translate={e.own ? 'no' : undefined}>{e.note}</small>}</span>
              {e.keys && <kbd>{e.keys}</kbd>}{e.letter && <small className="letter">{e.letter}</small>}{e.on && <Check />}{e.items && <ChevronRight />}
            </button>
            {e.items && open === n && <SubMenu entry={e} onClose={onClose} onBack={() => { setOpen(undefined); box.current?.focus() }} />}
          </div>
        )
      })}
      {!list.length && <small className="none">Nothing found.</small>}
    </div></>, document.body)
}
function SubMenu({ entry, onClose, onBack }: { entry: MenuItem; onClose(): void; onBack(): void }) {
  const [from, setFrom] = useState<Element | null>(null)
  return <><i hidden ref={(e) => setFrom(e?.parentElement?.querySelector('button') ?? null)} />{from && <Menu items={entry.items!} at={from} label={entry.label} onClose={onClose} onBack={onBack} />}</>
}

/** A button that opens a menu. */
export function MenuButton({ items, label, search, above, className, title, onOpen, icon, arrow, children }: { items: () => MenuEntry[]; icon?: ReactNode; arrow?: boolean; label: string; onOpen?(): void; search?: string; above?: boolean; className?: string; title?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null)
  return <><Button ref={button} icon={icon} end={arrow && <ChevronDown />} type="button" className={`${className ?? ''} ${open ? 'pressed' : ''}`} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); if (!open) onOpen?.(); setOpen(!open) }}>{children}</Button>{open && <Menu items={items()} at={button.current!} label={label} search={search} above={above} onClose={() => setOpen(false)} />}</>
}
