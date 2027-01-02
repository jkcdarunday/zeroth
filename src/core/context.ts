import { wordsOf } from './fromThread'
import type { Message, Thread } from '../shared/types'
import { wrap } from './tools/light'

/** Rough token counts, used only until the server reports real usage. */
export function estimateTokens(messages: Message[]): number {
  let total = 0
  for (const m of messages) {
    const calls = m.toolCalls ? JSON.stringify(m.toolCalls).length : 0
    total += (m.text.length + (m.reasoning?.length ?? 0) + calls) / 3.5 + (m.images?.length ?? 0) * 1200 + 8
  }
  return Math.ceil(total)
}

/** What the model sees: append-only between compactions, so prompt caches stay valid. */
export function modelMessages(thread: Thread): Message[] {
  const via = new Set<string>()
  const live = thread.messages.slice(thread.compactedUpTo).map((m) => {
    if (m.toolCalls?.some((c) => c.via)) return { ...m, toolCalls: m.toolCalls.map((c) => { if (!c.via) return c; via.add(c.id); return wrap(c) }) }
    if (m.toolCallId && via.has(m.toolCallId)) return { ...m, toolName: 'use_tool' }
    return m.context || m.from ? { ...m, text: wordsOf(m) } : m
  })
  if (!thread.summary) return live
  return [
    {
      id: 'summary', role: 'user', synthetic: 'summary', createdAt: 0,
      text: `Earlier parts of this conversation were condensed. Summary:\n\n${thread.summary}`,
    },
    ...live,
  ]
}

/**
 * Where to cut when compacting: keeps about `keepTokens` of recent messages, and never starts on a
 * tool result, whose call would then be missing.
 */
export function compactionCut(messages: Message[], from: number, keepTokens: number): number {
  let cut = messages.length
  let kept = 0
  while (cut > from) {
    kept += estimateTokens([messages[cut - 1]!])
    if (kept > keepTokens) break
    cut--
  }
  while (cut < messages.length && messages[cut]!.role === 'tool') cut++
  return cut
}

export const COMPACT_PROMPT = `Condense this conversation so the work can continue without it. Do not call tools. Write a compact summary with: the user's requests and constraints (quote important wording); what was done, with file paths; key findings and decisions; what was checked and the results; what remains, and the exact next step.`
