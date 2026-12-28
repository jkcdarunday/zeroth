/** The part of YAML that small data files use: maps, lists, plain and quoted values, `|` and `>` text. No anchors or tags. */
export function parseYaml(source: string): unknown {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => !/^\s*(#.*)?$/.test(l) && !/^(---|\.\.\.)\s*$/.test(l)).slice(0, 2000)
  let at = 0
  const depth = (l: string) => l.length - l.trimStart().length
  const scalar = (raw: string): unknown => {
    const s = raw.trim()
    if (/^"(?:[^"\\]|\\.)*"/.test(s)) { try { return JSON.parse(/^"(?:[^"\\]|\\.)*"/.exec(s)![0]) } catch { return s.slice(1, -1) } }
    if (/^'(?:[^']|'')*'/.test(s)) return /^'((?:[^']|'')*)'/.exec(s)![1]!.replaceAll("''", "'")
    if (/^\[.*\]$/.test(s)) return (s.slice(1, -1).match(/"[^"]*"|'[^']*'|[^,]+/g) ?? []).map(scalar)
    const v = s.replace(/\s+#.*$/, '')
    if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true'
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v)
    return v === '' || v === '~' || v === 'null' ? undefined : v
  }
  const PAIR = /^("[^"]*"|'[^']*'|[^\s:#][^:]*?):(?:\s+(.*))?$/
  const value = (rest: string | undefined, indent: number): unknown => {
    if (rest && /^[|>][+-]?$/.test(rest.trim())) {
      const text: string[] = []
      const own = at < lines.length ? depth(lines[at]!) : 0
      while (at < lines.length && depth(lines[at]!) > indent) text.push(lines[at++]!.slice(own))
      return text.join(rest.trim()[0] === '|' ? '\n' : ' ')
    }
    if (rest?.trim()) return scalar(rest)
    // A list may stand as far left as its key.
    if (at < lines.length && (depth(lines[at]!) > indent || (depth(lines[at]!) === indent && /^\s*- /.test(lines[at]!)))) return block(depth(lines[at]!))
    return undefined
  }
  const block = (indent: number): unknown => {
    if (/^-(\s|$)/.test(lines[at]!.trimStart())) {
      const out: unknown[] = []
      while (at < lines.length && depth(lines[at]!) === indent && /^-(\s|$)/.test(lines[at]!.trimStart())) {
        const rest = lines[at]!.trimStart().slice(1), inner = indent + 1 + (rest.length - rest.trimStart().length)
        if (PAIR.test(rest.trim())) { lines[at] = ' '.repeat(inner) + rest.trim(); out.push(block(inner)) } else { at++; out.push(value(rest.trim(), indent)) }
      }
      return out
    }
    const out: Record<string, unknown> = Object.create(null)
    while (at < lines.length && depth(lines[at]!) === indent) {
      const m = PAIR.exec(lines[at]!.trim())
      if (!m) { at++; continue }
      at++
      out[m[1]!.replace(/^(["'])(.*)\1$/, '$2')] = value(m[2], indent)
    }
    while (at < lines.length && depth(lines[at]!) > indent) at++
    return out
  }
  return lines.length ? block(depth(lines[0]!)) : undefined
}
