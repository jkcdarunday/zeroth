export type Words = Record<string, string>
let exact: Words | undefined
let patterns: { re: RegExp; to: string }[] = []
const cache = new Map<string, string>()

/** Sets the language of everything drawn from now on; without words it is English. */
export function setWords(words: Words | undefined) {
  exact = words
  cache.clear()
  patterns = Object.entries(words ?? {}).filter(([k]) => /\{\d\}/.test(k)).map(([k, to]) => ({ to, re: new RegExp(`^${k.split(/\{\d\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([\\s\\S]+?)')}$`) }))
}

export const onMac = typeof navigator !== 'undefined' && /Macintosh/.test(navigator.userAgent)
const SIGNS: Record<string, string> = { Ctrl: '⌘', Alt: '⌥', Shift: '⇧' }
/** Keys the way a Mac writes them. */
const macKeys = (text: string) => text.replace(/\b(?:(?:Ctrl|Alt|Shift)\+)+(?:Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|[A-Z][a-z]+|F\d+|\S)/g, (k) => { const parts = k.match(/Ctrl(?=\+)|Alt(?=\+)|Shift(?=\+)/g)!, last = k.slice(parts.join('+').length + 1); return parts.map((p) => (p === 'Ctrl' && last === 'Tab' ? '⌃' : SIGNS[p])).join('') + last })
/** The text in the user's language, or as it is when there is no translation. */
export const tr = (text: string): string => (onMac && /(?:Ctrl|Alt|Shift)\+/.test(text) ? macKeys(translate(text)) : translate(text))
function translate(text: string): string {
  if (!exact || !/\p{L}/u.test(text)) return text
  const known = cache.get(text)
  if (known !== undefined) return known
  const [, before, middle, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) as unknown as [string, string, string, string]
  const key = middle.replace(/\s+/g, ' ')
  let out: string | undefined = Object.hasOwn(exact, key) ? exact[key] : undefined
  if (out === undefined && key.length < 400) for (const { re, to } of patterns) { const m = re.exec(key); if (m) { out = to.replace(/\{(\d)\}/g, (_, i) => m[Number(i) + 1] ?? ''); break } }
  const all = out === undefined ? text : before + out + after
  if (cache.size > 5000) cache.clear()
  cache.set(text, all)
  return all
}
