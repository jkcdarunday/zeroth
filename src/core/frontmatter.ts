/** Reads the small part of YAML that SKILL.md and agent files use: `key: value` and block text. */
export function parseFrontmatter(source: string): { data: Record<string, string>; body: string } {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(source)
  if (!m) return { data: {}, body: source }
  const data: Record<string, string> = {}
  let key: string | undefined
  for (const line of m[1]!.split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (pair) {
      key = pair[1]!
      const value = pair[2]!.trim()
      data[key] = /^[>|][+-]?$/.test(value) ? '' : value.replace(/^(["'])(.*)\1$/, '$2')
    } else if (key && /^\s+\S/.test(line)) data[key] = `${data[key]} ${line.trim()}`.trim()
  }
  return { data, body: m[2]! }
}
