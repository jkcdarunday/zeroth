import type { ImageData, TextFile } from '../../shared/types'
import { keptOnly } from './unkept'

/** What was typed but not sent, by thread. Words outlive a restart; attachments only a change of thread. */
export interface Draft { text: string; images: ImageData[]; texts: TextFile[] }

const KEY = 'drafts'
const MAX = 60
const words: Record<string, string> = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } })()
const attached = new Map<string, Pick<Draft, 'images' | 'texts'>>()
let timer: ReturnType<typeof setTimeout> | undefined

const write = () => {
  clearTimeout(timer)
  timer = undefined
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(keptOnly(words)).slice(-MAX)))) } catch { /* Full; the draft still lasts until the window closes. */ }
}
window.addEventListener('pagehide', write)

export const draftOf = (id: string): Draft => ({ text: words[id] ?? '', ...(attached.get(id) ?? { images: [], texts: [] }) })
export function keepDraft(id: string, d: Draft) {
  // Put at the end, so that the oldest are dropped first.
  delete words[id]
  if (d.text) words[id] = d.text.slice(0, 100_000)
  if (d.images.length || d.texts.length) attached.set(id, { images: d.images, texts: d.texts }); else attached.delete(id)
  timer ??= setTimeout(write, 400)
}
export const hasDraft = (id: string) => !!words[id]?.trim() || attached.has(id)
