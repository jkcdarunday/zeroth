/** What was typed, as an address, or as a search. */
export function addressOf(text: string, search: string): string {
  const t = text.trim()
  if (/^[a-z][\w+.-]*:\/\//i.test(t) || t === 'about:blank') return t
  if (!/\s/.test(t) && (/^(localhost|\[[\da-f:]+\]|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#]|$)/i.test(t) || /^[\w-]+:\d+([/?#]|$)/.test(t))) return t
  return search.replace('%s', encodeURIComponent(t))
}
