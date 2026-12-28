export interface DotLook { colour: string; shape: 'round' | 'square' | 'drop' | 'cloud'; eyes: 'dots' | 'wide' | 'lines' | 'sleepy'; glasses: 'none' | 'round' | 'square'; extra: 'none' | 'hat' | 'bow' | 'antenna' | 'scarf' }
export interface DotNote { at: number; kind: 'woke' | 'did' | 'needs' | 'note'; text: string; threadId?: string }
/** An assistant that stays: one conversation without an end, notes of its own, and times when it wakes. */
export interface Dot {
  id: string; name: string; look: DotLook; threadId: string
  /** What it is for and how it should be. */
  instructions: string
  /** What it may decide, in words. */
  rules: { alone: string; told: string; ask: string; never: string }
  /** Written by itself. */
  notes: string
  wakes: { id: string; at: number; why: string }[]
  /** Minutes between looks at whether something needs attention; 0 for none. */
  every: number
  /** Hours in which it does not wake by itself. */
  quiet: { on: boolean; from: number; to: number }
  paused: boolean; made: number; looked?: number
  activity: DotNote[]
  /** Threads that it began, and hears of when they end. */
  started: string[]
}
export type DotChange = Partial<Pick<Dot, 'name' | 'look' | 'instructions' | 'rules' | 'notes' | 'every' | 'quiet' | 'paused'>>
export const NEW_LOOK: DotLook = { colour: '#5b8def', shape: 'round', eyes: 'dots', glasses: 'none', extra: 'none' }
