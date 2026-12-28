/**
 * Local servers usually have a single slot, and interleaving two conversations throws away the
 * prompt cache, so requests with the same key wait their turn. `limit` is 1 unless the user says
 * the server has more slots.
 */
interface Line { active: number; waiting: { go(): void }[] }
const lines = new Map<string, Line>()

export async function acquireSlot(key: string, signal: AbortSignal, onQueued: () => void, limit = 1): Promise<() => void> {
  signal.throwIfAborted()
  let line = lines.get(key)
  if (!line) lines.set(key, (line = { active: 0, waiting: [] }))
  const mine = line
  if (mine.active < limit && !mine.waiting.length) mine.active++
  else {
    onQueued()
    // The slot is handed over directly, so `active` stays the same.
    await new Promise<void>((resolve, reject) => {
      const entry = { go: () => { signal.removeEventListener('abort', onAbort); resolve() } }
      const onAbort = () => { mine.waiting.splice(mine.waiting.indexOf(entry), 1); reject(signal.reason) }
      signal.addEventListener('abort', onAbort, { once: true })
      mine.waiting.push(entry)
    })
  }
  let released = false
  return () => {
    if (released) return
    released = true
    const next = mine.waiting.shift()
    if (next) next.go()
    else if (--mine.active === 0) lines.delete(key)
  }
}
