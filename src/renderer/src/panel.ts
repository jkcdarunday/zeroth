/** What the side panel of a thread holds: one tab per item, as in a browser. */
export type PaneKind = 'new' | 'changes' | 'files' | 'file' | 'terminal' | 'browser' | 'plan' | 'side' | 'board' | 'app' | 'desktop' | 'android'
/** `of` is the file, the terminal, the page, the thread or the call that the tab shows. */
export interface PaneItem { id: string; kind: PaneKind; of?: string; /** Stands first, and stays when others are closed. */ pin?: boolean }
export interface Panel { items: PaneItem[]; at?: string; open: boolean; closed: PaneItem[]; /** The tab shown in a second part, and where that is. */ low?: string; beside?: boolean }

export const EMPTY: Panel = { items: [], open: false, closed: [] }
/** These come and go with something outside the panel. */
const LIVE = new Set<PaneKind>(['terminal', 'browser', 'desktop', 'android'])
export const itemOf = (kind: PaneKind, of?: string): PaneItem => ({ id: kind === 'new' ? `new:${Math.random().toString(36).slice(2, 8)}` : of === undefined ? kind : `${kind}:${of}`, kind, ...(of !== undefined && { of }) })
export const itemAt = (p: Panel) => p.items.find((x) => x.id === p.at)

/** Opens an item or goes to it. It takes the place of a page that only offers choices. */
export function show(p: Panel, item: PaneItem): Panel {
  if (p.items.some((x) => x.id === item.id)) return { ...p, items: p.items.filter((x) => x.id === item.id || x.id !== p.at || x.kind !== 'new'), at: item.id, open: true }
  const at = p.items.findIndex((x) => x.id === p.at), items = [...p.items]
  if (items[at]?.kind === 'new' && item.kind !== 'new') items.splice(at, 1, item)
  else items.splice(at < 0 ? items.length : at + 1, 0, item)
  return { ...p, items, at: item.id, open: true }
}
export const select = (p: Panel, id: string): Panel => (p.at === id && p.open ? p : { ...p, at: id, open: true })
function without(p: Panel, gone: (x: PaneItem) => boolean): Panel {
  const items = p.items.filter((x) => !gone(x))
  if (items.length === p.items.length) return p
  const was = p.items.findIndex((x) => x.id === p.at), left = p.items.slice(0, was).filter((x) => !gone(x)).length
  const at = items.some((x) => x.id === p.at) ? p.at : items[Math.min(left, items.length - 1)]?.id
  return { ...p, items, at, open: p.open && items.length > 0 }
}
export function close(p: Panel, id: string): Panel {
  const item = p.items.find((x) => x.id === id)
  if (!item) return p
  const next = without(p, (x) => x.id === id)
  return LIVE.has(item.kind) || item.kind === 'new' ? next : { ...next, closed: [...p.closed.filter((x) => x.id !== id), item].slice(-10) }
}
export function reopen(p: Panel): Panel {
  const item = p.closed.at(-1)
  return item ? show({ ...p, closed: p.closed.slice(0, -1) }, item) : p
}
export function move(p: Panel, id: string, to: string): Panel {
  const from = p.items.findIndex((x) => x.id === id), at = p.items.findIndex((x) => x.id === to)
  if (from < 0 || at < 0 || from === at) return p
  const items = [...p.items]
  items.splice(at, 0, items.splice(from, 1)[0]!)
  return { ...p, items }
}
export function pin(p: Panel, id: string): Panel {
  const items = p.items.map((x) => (x.id === id ? { ...x, pin: !x.pin || undefined } : x))
  return { ...p, items: [...items.filter((x) => x.pin), ...items.filter((x) => !x.pin)] }
}
/** What the keys for tabs do while the panel has the keyboard. A number is the place of a tab. */
export type PaneKey = 'close' | 'others' | 'reopen' | 'next' | 'previous' | number
export const paneKey = (what: PaneKey) => window.dispatchEvent(new CustomEvent('pane-key', { detail: what }))
let last = false
// What had the keyboard can go away with its tab, and then nothing has it. Where it was last still counts.
if (typeof window !== 'undefined') for (const e of ['focusin', 'pointerdown']) window.addEventListener(e, (x) => { last = !!(x.target as Element).closest?.('.pane') }, true)
export const inPane = () => (document.activeElement === document.body ? last : !!document.activeElement?.closest('.pane'))
export function step(p: Panel, by: number): Panel {
  const n = p.items.length, at = p.items.findIndex((x) => x.id === p.at)
  return n ? { ...p, at: p.items[(at + by + n) % n]!.id } : p
}
/**
 * Brings the tabs of terminals or pages in line with those that exist. A browser without a page yet
 * has a tab with an empty `of`, which the first page takes over. While a page is shown, the active one is.
 */
export function sync(p: Panel, kind: 'terminal' | 'browser', ids: string[], active?: string): Panel {
  let next = p
  const blank = p.items.find((x) => x.kind === kind && x.of === ''), fresh = ids.filter((id) => !p.items.some((x) => x.kind === kind && x.of === id))
  if (blank && fresh.length) {
    const first = itemOf(kind, fresh.shift())
    next = { ...next, items: next.items.map((x) => (x === blank ? first : x)), at: next.at === blank.id ? first.id : next.at }
  }
  const showing = itemAt(next)?.kind === kind
  next = without(next, (x) => x.kind === kind && x.of !== '' && !ids.includes(x.of!))
  if (fresh.length) {
    const last = next.items.findLastIndex((x) => x.kind === kind), items = [...next.items]
    items.splice(last < 0 ? items.length : last + 1, 0, ...fresh.map((id) => itemOf(kind, id)))
    next = { ...next, items, at: next.at ?? items[0]?.id }
  }
  return showing && active && ids.includes(active) ? { ...next, at: itemOf(kind, active).id, open: p.open } : next
}
/** What can be shown again after a restart. */
export function lasting(p: Panel): Panel {
  const kept = without(p, (x) => LIVE.has(x.kind) || x.kind === 'new')
  return { ...kept, closed: [] }
}
