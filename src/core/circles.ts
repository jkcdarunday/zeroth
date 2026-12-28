import { createHash } from 'node:crypto'
import type { ImageData } from '../shared/types'

/** Small models repeat themselves. They are told so first, and stopped when that does not help. */
const TELL = 3, STOP = 5, SAME_TEXT = 4, TELL_FAILED = 4, STOP_FAILED = 10
/** Calls that take this long are waiting for something, which may well look the same each time. */
const WAITING_MS = 5000

export class Circles {
  private steps: { key: string; name: string }[] = []
  private failed = 0
  private lastText = ''
  private sameText = 0
  private cuts = 0

  /** After each call. `tell` goes to the model with the result, `stop` ends the run. */
  call(name: string, args: unknown, result: { text: string; images?: ImageData[]; isError?: boolean }, ms: number): { tell?: string; stop?: string } {
    if (ms > WAITING_MS) { this.steps = []; this.failed = 0; return {} }
    const hash = createHash('sha256').update(JSON.stringify([name, args, result.text]))
    for (const i of result.images ?? []) hash.update(i.base64)
    this.steps.push({ key: hash.digest('base64'), name }); this.steps = this.steps.slice(-40)
    this.failed = result.isError ? this.failed + 1 : 0
    const round = this.round()
    if (round && round.times >= STOP) return { stop: round.names.length === 1 ? `it called ${round.names[0]} ${round.times} times in a row with the same result` : `it went through the same ${round.names.length} steps ${round.times} times (${round.names.join(', ')})` }
    if (this.failed >= STOP_FAILED) return { stop: `its last ${this.failed} steps all failed` }
    if (round && round.times >= TELL) return { tell: round.names.length === 1 ? `Same call with the same result ${round.times} times in a row. Try a different approach.` : `These ${round.names.length} steps have now been repeated ${round.times} times with the same results: ${round.names.join(', ')}. Try a different approach.` }
    if (this.failed >= TELL_FAILED && this.failed % 2 === 0) return { tell: `The last ${this.failed} calls all failed. Stop and look at what is really there, for example by reading the file again, before the next try.` }
    return {}
  }
  /** The shortest row of steps, up to four, that the last ones repeat. */
  private round(): { times: number; names: string[] } | undefined {
    const s = this.steps
    for (let n = 1; n <= 4; n++) {
      let same = 0
      while (same < s.length - n && s[s.length - 1 - same]!.key === s[s.length - 1 - same - n]!.key) same++
      const times = Math.floor(same / n) + 1
      if (times >= TELL) return { times, names: s.slice(-n).map((x) => x.name) }
    }
    return undefined
  }

  /** After an answer without any call, when the work would go on by itself. */
  text(text: string): string | undefined {
    const now = text.replace(/\s+/g, ' ').trim()
    this.sameText = now && now === this.lastText ? this.sameText + 1 : 1
    this.lastText = now
    return this.sameText >= SAME_TEXT ? `it gave the same answer ${this.sameText} times` : undefined
  }
  /** After an answer that had to be cut. */
  cut = () => (++this.cuts >= TELL ? `it got stuck in the same words ${this.cuts} times` : undefined)
  /** The user has said something new. */
  fresh() { this.steps = []; this.failed = 0; this.sameText = 0; this.lastText = ''; this.cuts = 0 }
}

export const STUCK = 'You were repeating the same words, so your reply was cut off. Do not start over. Go on with the next step, or say in one sentence what is in the way.'

const WINDOW = 6000, LEAST = 1500, TIMES = 6
/** Where a text began to repeat itself, if its end is the same piece over and over. */
export function stuckAt(text: string): number | undefined {
  if (text.length < LEAST) return undefined
  // Read backwards, a text that ends in repetitions begins with them.
  const s = [...text.slice(-WINDOW)].reverse().join(''), border = new Int32Array(s.length)
  let found: number | undefined
  for (let i = 1, k = 0; i < s.length; i++) {
    while (k && s[i] !== s[k]) k = border[k - 1]!
    if (s[i] === s[k]) k++
    border[i] = k
    const length = i + 1, piece = length - k
    // Lines and spaces are drawn on purpose.
    if (length >= LEAST && length >= piece * TIMES && /[\p{L}\p{N}]/u.test(s.slice(0, piece))) found = text.length - length + piece
  }
  return found
}
