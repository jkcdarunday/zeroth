import type { Settings } from '../shared/types'

export const TONES: Record<string, string> = {
  professional: 'Write in a polished and precise tone.',
  friendly: 'Write in a warm, conversational tone.',
  candid: 'Be direct and encouraging, and say plainly when something is a bad idea.',
  quirky: 'Write playfully and with imagination.',
  efficient: 'Be short and plain. Leave out pleasantries.',
  nerdy: 'Be curious and enthusiastic about how things work, and explain the interesting parts.',
  cynical: 'Be dry and a little sarcastic, but always helpful.',
}
const PARTS: Record<'warmth' | 'enthusiasm' | 'emoji' | 'lists', Record<'more' | 'less', string>> = {
  warmth: { more: 'Be friendlier than usual.', less: 'Keep a matter-of-fact distance.' },
  enthusiasm: { more: 'Show energy and excitement.', less: 'Stay calm and even.' },
  emoji: { more: 'Use emoji where they fit.', less: 'Use no emoji.' },
  lists: { more: 'Use headings and lists to structure answers.', less: 'Write in paragraphs, with few headings and lists.' },
}

/** How the user wants to be talked to, for the system prompt. Empty when nothing is chosen. */
export function styleText({ style, verbosity }: Pick<Settings, 'style' | 'verbosity'>): string {
  const lines = [
    TONES[style.tone],
    ...(Object.keys(PARTS) as (keyof typeof PARTS)[]).map((k) => style[k] && PARTS[k][style[k]]),
    verbosity === 'low' && 'Keep final answers to a few sentences unless asked for more.',
    verbosity === 'high' && 'Give thorough final answers that explain what was done, why, and what else was considered.',
  ].filter(Boolean)
  const writing = style.useWriting && style.writing.trim() ? `When you write a text for the user to send or publish, write it the way they do:\n${style.writing.trim().slice(0, 3000)}` : ''
  return [lines.length ? `How to talk to the user: ${lines.join(' ')}` : '', writing].filter(Boolean).join('\n\n')
}
