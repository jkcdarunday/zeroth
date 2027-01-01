import type { OfferedFamily, OfferedModel, StoredModel } from '../extension-api'
import type { ModelRef } from './types'

export type { OfferedFamily, OfferedModel, StoredModel }
export type LlamaVariant = 'vulkan' | 'cuda' | 'cpu' | 'metal'
export interface LlamaInfo {
  /** The llama-server that is used, and whether Zeroth fetched it. */ program?: string; own: boolean; build?: string; variant?: LlamaVariant
  /** Zeroth has one, even if the user's own goes first. */ fetched: boolean; /** The build that can come back. */ before?: string
  variants: LlamaVariant[]; /** Fits this computer best. */ usual: LlamaVariant
}
export interface ModelServer {
  id: string; name: string; kind: string; models: StoredModel[]; error?: string; /** Where new models come from. */ source?: string
  /** The computer it runs on, when that is another one: its memory and disk are unknown here. */ elsewhere?: string
  can: { load: boolean; unload: boolean; remove: boolean; find: boolean; log: boolean; access?: boolean }
  /** A llama-server started by Zeroth, so it needs llama.cpp. */ own: boolean
}
export interface MemoryInfo { graphics: { name: string; total: number; free?: number }[]; /** Graphics and programs share it. */ shared: boolean; ram: { total: number; free: number }; disk: { total: number; free: number } }
export interface Download { key: string; providerId?: string; id: string; name: string; done: number; total: number; state: 'running' | 'done' | 'failed'; error?: string }
export interface TrialStep {
  id: 'call' | 'edit' | 'answer' | 'picture'; state: 'waiting' | 'running' | 'good' | 'fair' | 'bad' | 'skipped'
  /** What happened; the words for it are in Trial.tsx. */ why?: 'tries' | 'wrong' | 'talked' | 'misplaced' | 'cut' | 'endless' | 'blind' | 'beside' | 'grid' | 'pixels'; n?: number
}
/** How a model did in a short piece of agent work. */
export interface Trial {
  ref: ModelRef; at: number; running: boolean; steps: TrialStep[]; error?: string
  /** Tokens per second, writing and reading. */ speed?: number; reading?: number
  verdict?: 'good' | 'fair' | 'weak' | 'chat'
}
export const trialKey = (r: ModelRef) => `${r.providerId}/${r.model}`
export interface ModelsState { servers: ModelServer[]; /** The last trial of each model. */ trials: Record<string, Trial>; memory: MemoryInfo; downloads: Download[]; llama: LlamaInfo }

export type Fit = 'graphics' | 'partly' | 'processor' | 'no'
/** A rough guess: the weights, room for a conversation of usual length, and what the system needs. */
export function fits(bytes: number, m: MemoryInfo): Fit {
  const need = bytes * 1.08 + 1.2e9, card = m.graphics.reduce((n, g) => n + g.total, 0) * .96, ram = Math.max(0, m.ram.total - 4e9)
  if (m.shared) return need < m.ram.total * .75 ? 'graphics' : need < ram ? 'partly' : 'no'
  if (card && need < card) return 'graphics'
  return need < card + ram ? (card > 2e9 ? 'partly' : 'processor') : 'no'
}

const usual = <T extends { name: string }>(l: T[]) => l.find((s) => /Q4_K_(M|XL)$/i.test(s.name)) ?? l.find((s) => /(Q4|MXFP4|NVFP4)/i.test(s.name) && !/^IQ/i.test(s.name))
/** The size to offer first: the usual middle way if it fits well, else the largest smaller one, or a finer one where there is plenty of room.
 *  Without knowing the computer, only the usual one. */
export function best<T extends { name: string; bytes: number }>(sizes: T[], m?: MemoryInfo): T | undefined {
  if (!m) return usual(sizes)
  const usable = sizes.filter((s) => s.bytes > 0 && fits(s.bytes, m) !== 'no').toSorted((a, b) => a.bytes - b.bytes), quick = usable.filter((s) => fits(s.bytes, m) === 'graphics')
  const room = m.shared ? m.ram.total * .75 : m.graphics.reduce((n, g) => n + g.total, 0)
  const fine = quick.findLast((s) => /Q[68](_|$)/i.test(s.name) && s.bytes < room * .35)
  return fine ?? usual(quick) ?? quick.at(-1) ?? usual(usable) ?? usable[0]
}
/** Slow enough to say so: a large file that the processor has to read all or part of. */
export const slow = (bytes: number, m?: MemoryInfo) => { const f = m && fits(bytes, m); return f === 'partly' || (f === 'processor' && bytes > 7e9) }
/** Of the suggested ones those that run well on this computer, the most capable first. */
export function suggest(all: OfferedFamily[], m?: MemoryInfo): OfferedFamily[] {
  if (!m) return []
  const size = (f: OfferedFamily) => { const s = f.suggested && f.sizes && best(f.sizes, m); return s && !slow(s.bytes, m) && fits(s.bytes, m) !== 'no' ? s.bytes : 0 }
  return all.filter((f) => size(f) > 0).toSorted((a, b) => size(b) - size(a)).slice(0, 5)
}
