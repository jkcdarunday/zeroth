import { expect, it } from 'vitest'
import { contextUse } from '../src/core/contextUse'
import type { Message, Thread } from '../src/shared/types'

const say = (id: string, role: Message['role'], o: Partial<Message> = {}): Message => ({ id, role, text: '', createdAt: 0, ...o })
const thread = (o: Partial<Thread>) => ({ messages: [], compactedUpTo: 0, systemPrompt: { key: '', text: 'x'.repeat(3500), sizes: { offers: 350, yours: 700 } }, ...o }) as Thread
const talk = [
  say('q1', 'user', { text: 'a'.repeat(350) }), say('a1', 'assistant', { reasoning: 't'.repeat(7000), toolCalls: [{ id: 'c', name: 'read_file', args: { path: 'big' } }] }),
  say('r1', 'tool', { text: 'f'.repeat(35_000), toolCallId: 'c', toolName: 'read_file' }), say('a2', 'assistant', { text: 'b'.repeat(350) }),
  say('q2', 'user', { text: 'a'.repeat(350) }), say('a3', 'assistant', { text: 'b'.repeat(350) }),
]
const of = (u: ReturnType<typeof contextUse>, kind: string) => u.parts.find((p) => p.kind === kind)?.tokens ?? 0

it('adds up to what the server counted, and names the largest', () => {
  const u = contextUse(thread({ messages: talk, usage: { promptTokens: 22_000, outputTokens: 800 } }), [])
  expect(u).toMatchObject({ total: 22_800, counted: true }); expect(Math.abs(u.parts.reduce((n, p) => n + p.tokens, 0) - 22_800)).toBeLessThan(10)
  expect(u.largest[0]!.id).toBe('r1'); expect(of(u, 'files')).toBeGreaterThan(of(u, 'own'))
})
it('leaves out old thinking unless the count shows that the model got it', () => {
  expect(of(contextUse(thread({ messages: talk, usage: { promptTokens: 11_400, outputTokens: 0 } }), []), 'thinking')).toBe(0)
  expect(of(contextUse(thread({ messages: talk, usage: { promptTokens: 13_400, outputTokens: 0 } }), []), 'thinking')).toBeGreaterThan(1500)
})
it('estimates after condensing, with the summary and without what it replaced', () => {
  const u = contextUse(thread({ messages: talk, compactedUpTo: 4, summary: 's'.repeat(3500) }), [])
  expect(u.counted).toBe(false); expect(of(u, 'summary')).toBe(1000); expect(of(u, 'files')).toBe(0); expect([of(u, 'own'), of(u, 'offers'), of(u, 'yours')]).toEqual([700, 100, 200])
})
