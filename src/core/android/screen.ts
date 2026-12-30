/** What the helper says about the screen. */
export interface Node { b: [number, number, number, number]; c: string; t?: string; hint?: string; d?: string; id?: string; f?: string; secret?: boolean; k?: Node[] }
export interface Look { /** Of the screen. The windows do not tell it: while a dialog is open, Android names only that one. */ size: [number, number]; windows: { type: number; active: boolean; b: [number, number, number, number]; title?: string; app?: string; root?: Node }[] }
export interface Ref { n: number; x: number; y: number; b: Node['b']; app: string; name: string; edit: boolean; secret: boolean }

const MOST = 120
const has = (n: Node, f: string) => !!n.f?.includes(f)
const own = (n: Node) => [n.t, n.d && n.d !== n.t ? n.d : undefined].filter(Boolean).join(' · ').replace(/\s+/g, ' ')
/** Words inside, down to the next thing that can be tapped on its own. */
function words(n: Node): string[] { return (n.k ?? []).flatMap((k) => (acts(k) ? [] : [own(k), ...words(k)])).filter(Boolean) }
const acts = (n: Node) => has(n, 'c') || has(n, 'l') || has(n, 'e') || has(n, 'x') || has(n, 'X')
const kindOf = (n: Node) => (has(n, 'e') ? 'Field' : has(n, 'x') || has(n, 'X') ? (/switch/i.test(n.c) ? 'Switch' : /radio/i.test(n.c) ? 'Choice' : 'Checkbox') : /image/i.test(n.c) ? 'Picture' : /button/i.test(n.c) ? 'Button' : 'Item')

/** The screen as a short list: what can be tapped has a number, the rest is text. */
export function describe(look: Look, screen: { width: number; height: number }, from = 1): { text: string; refs: Ref[]; app?: string } {
  const refs: Ref[] = [], lines: string[] = [], app = look.windows.find((w) => w.active)?.app ?? look.windows.find((w) => w.type === 1)?.app
  let left = 0
  const add = (line: string) => { if (lines.length < MOST) lines.push(line); else left++ }
  for (const w of look.windows) {
    if (!w.root || !w.app) continue
    const [l, t, r, b] = w.b
    // The bars at the top and the bottom are always the same. Back and home are keys.
    if (!w.active && w.type !== 1 && (b - t < screen.height * .12 || r - l < screen.width * .12)) continue
    const walk = (n: Node, inside: boolean) => {
      const [x1, y1, x2, y2] = n.b, x = Math.round((Math.max(0, x1) + Math.min(screen.width, x2)) / 2), y = Math.round((Math.max(0, y1) + Math.min(screen.height, y2)) / 2)
      if (x2 <= x1 || y2 <= y1 || x < 0 || y < 0 || x >= screen.width || y >= screen.height) return
      // Something as large as the screen is only the ground under the rest, unless it says what it is.
      const ground = !own(n) && !n.hint && !n.secret && !has(n, 'e') && !!n.k?.length && (x2 - x1) * (y2 - y1) >= screen.width * screen.height * .4
      if (acts(n) && !ground) {
        const name = [own(n), ...words(n)].filter(Boolean).join(' · ') || (n.hint ? '' : n.id ?? ''), number = from + refs.length
        const notes = [n.secret && 'password', n.hint && !n.t && `hint: ${n.hint}`, has(n, 'X') && 'on', has(n, 'x') && 'off', has(n, 'a') && 'selected', has(n, 'f') && has(n, 'e') && 'active', has(n, 'd') && 'cannot be used now'].filter(Boolean)
        refs.push({ n: number, x, y, b: n.b, app: w.app!, name: name.slice(0, 80), edit: has(n, 'e'), secret: !!n.secret })
        add(`[${number}] ${kindOf(n)}${name ? ` "${name.slice(0, 300)}"` : ''}${notes.length ? ` (${notes.join(', ')})` : ''}`)
        for (const k of n.k ?? []) walk(k, true)
        return
      }
      if (!inside && own(n)) add(own(n).slice(0, 1000))
      if (has(n, 's') && (n.k?.length ?? 0) > 0) add('(a list that can be swiped)')
      for (const k of n.k ?? []) walk(k, inside)
    }
    walk(w.root, false)
  }
  return { text: [...lines, ...(left ? [`(${left} more; swipe to see them alone)`] : [])].join('\n') || '(Nothing on the screen describes itself. Look at the picture.)', refs: refs.slice(0, MOST), app }
}
