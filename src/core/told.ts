import type { Message } from '../shared/types'

const said = (m: Message) => [m.text, m.context].filter(Boolean).join('\n\n')
/** Messages as one text, for an agent that was not there. What only the user wrote goes as it is. */
export function toldTo(messages: Message[]): string {
  const mine = messages.filter((m) => m.role === 'user' && m.synthetic !== 'image'), last = mine.at(-1)
  if (messages.every((m) => m.role === 'user')) return mine.map(said).join('\n\n')
  const before = messages.slice(0, last ? messages.indexOf(last) : undefined).filter((m) => m.role !== 'tool' && said(m).trim()).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${said(m)}`).join('\n\n')
  return `${before ? `What was said before in this conversation:\n\n${before.slice(-60_000)}\n\n---\n\n` : ''}${last ? said(last) : 'Go on.'}`
}
