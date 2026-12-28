/** What the user sent before, newest first, for the arrow keys and the search. */
const KEY = 'prompts', MAX = 300
export const prompts = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[] } catch { return [] } }
export function keepPrompt(text: string) {
  const t = text.trim()
  if (!t || t.length > 20_000) return
  try { localStorage.setItem(KEY, JSON.stringify([t, ...prompts().filter((p) => p !== t)].slice(0, MAX))) } catch { /* full */ }
}

/** The start of the next line of a list, or nothing when the list ends here. `cut` takes out an empty point. */
export function nextPoint(line: string): { add: string } | { cut: true } | undefined {
  const m = /^(\s*)(?:([-*+])|(\d{1,3})([.)]))(\s+\[[ xX]\])?\s+(.*)$/.exec(line)
  if (!m) return /^\s*(?:[-*+]|\d{1,3}[.)])(?:\s+\[[ xX]\])?\s*$/.test(line) ? { cut: true } : undefined
  if (!m[6]!.trim()) return { cut: true }
  return { add: `${m[1]}${m[2] ?? `${Number(m[3]) + 1}${m[4]}`}${m[5] ? ' [ ]' : ''} ` }
}
