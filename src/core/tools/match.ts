/** Finds the text a model means, when it is not exactly what stands in the file. */

export interface Found { /** Positions in the file. */ start: number; end: number; /** What goes there. */ text: string }
export type Match = { found: Found[]; /** What was overlooked, for the model. */ how?: string }

interface Line { text: string; start: number; end: number }
function linesOf(text: string): Line[] {
  const out: Line[] = []
  let at = 0
  for (const raw of text.split('\n')) { const text = raw.replace(/\r$/, ''); out.push({ text, start: at, end: at + text.length }); at += raw.length + 1 }
  return out
}
const plain = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u00a0/g, ' ').trimEnd()
const indent = (s: string) => /^[ \t]*/.exec(s)![0]
/** The numbers that read_file puts before each line. */
const unnumbered = (s: string) => { const l = s.split('\n'); return l.every((x) => /^\s*\d+(\t|: |\| ?)/.test(x)) ? l.map((x) => x.replace(/^\s*\d+(\t|: |\| ?)/, '')).join('\n') : undefined }

/** Exact places first. Then whole lines that differ only in what seldom matters; those never at the cost of doubt, which the caller sees as several places. */
export function find(file: string, old: string, fresh: string): Match {
  const exact: Found[] = []
  for (let at = file.indexOf(old); at >= 0; at = file.indexOf(old, at + old.length)) exact.push({ start: at, end: at + old.length, text: fresh })
  if (exact.length) return { found: exact }
  const crlf = file.includes('\r\n'), asFile = (s: string) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s)
  const bare = unnumbered(old), from = bare ?? old, to = bare ? unnumbered(fresh) ?? fresh : fresh
  const lines = linesOf(file), want = from.replace(/\r/g, '').split('\n'), put = to.replace(/\r/g, '').split('\n')
  // Empty lines around the text say nothing, as long as they go from both.
  while (want.length > 1 && !want[0]!.trim()) { want.shift(); if (put.length > 1 && !put[0]!.trim()) put.shift() }
  while (want.length > 1 && !want.at(-1)!.trim()) { want.pop(); if (put.length > 1 && !put.at(-1)!.trim()) put.pop() }
  if (!want.some((w) => w.trim())) return { found: [] }
  const places = (same: (a: string, b: string) => boolean) => {
    const at: number[] = []
    for (let i = 0; i + want.length <= lines.length; i++) if (want.every((w, j) => same(lines[i + j]!.text, w))) { at.push(i); i += want.length - 1 }
    return at
  }
  const span = (i: number, text: string[]): Found => ({ start: lines[i]!.start, end: lines[i + want.length - 1]!.end, text: asFile(text.join('\n')) })
  let at = places((a, b) => a === b)
  if (at.length) return { found: at.map((i) => span(i, put)), how: bare ? 'line numbers' : 'line endings' }
  at = places((a, b) => plain(a) === plain(b))
  if (at.length) return { found: at.map((i) => span(i, put)), how: 'spaces at the ends of lines, or the kind of quotes' }
  at = places((a, b) => plain(a).trim() === plain(b).trim())
  // A single short line without its indentation is found in too many places by chance.
  if (at.length && want.join('').replace(/\s/g, '').length >= 6) return { found: at.map((i) => span(i, shift(want, lines.slice(i, i + want.length).map((l) => l.text), put))), how: 'indentation' }
  return { found: [] }
}

/** Moves the new lines as far as the old ones were off. */
function shift(want: string[], have: string[], put: string[]): string[] {
  const map = new Map<string, string>()
  want.forEach((w, i) => { if (w.trim() && !map.has(indent(w))) map.set(indent(w), indent(have[i]!)) })
  const first = want.findIndex((w) => w.trim()), a = indent(want[first]!), b = indent(have[first]!)
  return put.map((l) => {
    if (!l.trim()) return l
    const own = indent(l), known = map.get(own)
    if (known !== undefined) return known + l.slice(own.length)
    return own.startsWith(a) ? b + own.slice(a.length) + l.slice(own.length) : l
  })
}

/** The lines most like the ones looked for, or nothing when none are. */
export function closest(file: string, old: string): { from: number; to: number; text: string } | undefined {
  const lines = file.split('\n').map((l) => l.replace(/\r$/, '')), want = (unnumbered(old) ?? old).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 60)
  if (!want.length || lines.length > 20_000) return undefined
  const pairs = (s: string) => { const m = new Map<string, number>(); const t = s.replace(/\s+/g, ' '); for (let i = 0; i < t.length - 1; i++) { const p = t.slice(i, i + 2); m.set(p, (m.get(p) ?? 0) + 1) } return m }
  const goal = want.map(pairs), sizes = goal.map((g) => [...g.values()].reduce((a, b) => a + b, 0))
  const memo = new Map<string, Map<string, number>>()
  const like = (i: number, j: number) => {
    const t = lines[i]!.trim()
    if (!t) return 0
    if (t === want[j]) return 1
    let have = memo.get(t)
    if (!have) memo.set(t, (have = pairs(t.slice(0, 400))))
    let both = 0, size = 0
    for (const [p, n] of have) { size += n; both += Math.min(n, goal[j]!.get(p) ?? 0) }
    return size + sizes[j]! ? (2 * both) / (size + sizes[j]!) : 0
  }
  let best = { score: 0, at: 0 }
  for (let i = 0; i < lines.length; i++) { let score = 0; for (let j = 0; j < want.length && i + j < lines.length; j++) score += like(i + j, j); if (score > best.score) best = { score, at: i } }
  if (best.score / want.length < .45) return undefined
  const from = Math.max(0, best.at - 1), to = Math.min(lines.length, best.at + want.length + 1)
  return { from: from + 1, to, text: lines.slice(from, to).join('\n') }
}
