export interface LineCount { adds: number; dels: number }

/** How many lines a change adds and takes away, as a diff would count them. */
export function countLines(before: string, after: string): LineCount {
  const split = (s: string) => (s ? s.replace(/\n$/, '').split('\n') : [])
  let a = split(before), b = split(after), start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  a = a.slice(start, a.length - end); b = b.slice(start, b.length - end)
  // Comparing every pair of lines is too slow for big rewrites; there the changed middle counts as a whole.
  if (a.length * b.length > 4_000_000) return { adds: b.length, dels: a.length }
  let row = new Uint32Array(b.length + 1)
  for (const line of a) {
    const next = new Uint32Array(b.length + 1)
    for (let j = 1; j <= b.length; j++) next[j] = line === b[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!)
    row = next
  }
  return { adds: b.length - row[b.length]!, dels: a.length - row[b.length]! }
}
