const SIGNS: Record<string, string> = { '->': '→', '<-': '←', '=>': '⇒', '<=': '≤', '>=': '≥', '!=': '≠', '+-': '±', '~=': '≈' }
/** Proper signs for what was just typed at the cursor. Leaves code and commands alone. */
export function smarten(text: string, at: number): { text: string; at: number } | undefined {
  const before = text.slice(0, at), line = before.slice(before.lastIndexOf('\n') + 1)
  if (text.startsWith('/') || text.startsWith('!') || (before.match(/```/g)?.length ?? 0) % 2 || (line.match(/`/g)?.length ?? 0) % 2) return
  const swap = (n: number, sign: string) => ({ text: before.slice(0, -n) + sign + text.slice(at), at: at - n + sign.length })
  if (before.endsWith('...')) return swap(3, '…')
  // Standing alone only, so that code written without marks stays.
  const sign = /(?:^|\s)(->|<-|=>|<=|>=|!=|\+-|~=) $/.exec(before)?.[1]
  if (sign) return swap(3, `${SIGNS[sign]} `)
  // Two dashes after a word; an option such as --help starts after a space.
  if (/[\p{L}\d]--$/u.test(before)) return swap(2, '—')
  const opens = !before.slice(0, -1) || /[\s([{—“‘]$/.test(before.slice(0, -1))
  if (before.endsWith('"')) return swap(1, opens ? '“' : '”')
  if (before.endsWith("'")) return swap(1, opens ? '‘' : '’')
}

export interface Piece { text: string; kind?: 'code' | 'mark' | 'strong' | 'quote' }
/** Cuts a message into parts to colour while it is written. Nothing is added or left out. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [], rule = /(```[\s\S]*?(?:```|(?![\s\S]))|`[^`\n]+`)|((?:^|(?<=\s))(?:@[\w./-]+|\$[a-z][\w-]*)|^\/[\w-]+)|(\*\*[^*\n]+\*\*|^#{1,6} .*$)|(^> .*$)/gm
  let at = 0
  for (const m of text.matchAll(rule)) {
    // A slash is a command only at the very beginning.
    if (m[2]?.startsWith('/') && m.index) continue
    if (m.index > at) out.push({ text: text.slice(at, m.index) })
    out.push({ text: m[0], kind: m[1] ? 'code' : m[2] ? 'mark' : m[3] ? 'strong' : 'quote' })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}
