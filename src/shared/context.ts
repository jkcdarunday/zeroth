import type { ModelInfo, ModelRef, Settings } from './types'

/** How many tokens a thread may hold with a model: what the server offers, unless the user wants less. */
export function contextOf(ref: ModelRef, info: Pick<ModelInfo, 'contextWindow' | 'usualContext'> | undefined, s: Pick<Settings, 'contextLimit' | 'modelSettings'>): number {
  const own = s.modelSettings[`${ref.providerId}/${ref.model}`]?.contextWindow
  if (own) return Math.min(own, info?.contextWindow ?? own)
  const there = info?.usualContext ?? info?.contextWindow ?? 32_768
  return s.contextLimit ? Math.min(there, s.contextLimit) : there
}
