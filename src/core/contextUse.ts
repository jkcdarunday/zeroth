import type { ContextKind, ContextUse, Message, Thread } from '../shared/types'
import type { ToolSpec } from '../extension-api'

const CHARS = 3.5, PICTURE = 1200
const TOOLS: [RegExp, ContextKind][] = [
  [/^(read_file|write_file|edit_file|list_dir|search|make_document|code_navigation)$/, 'files'], [/^(shell$|terminal_)/, 'commands'], [/^(browser_|web_)/, 'web'],
]
const kindOf = (tool = '') => TOOLS.find(([r]) => r.test(tool))?.[1] ?? 'other'

/**
 * What fills the context of a thread. Servers tell only how much a whole request took, so the parts are
 * estimated from their length and then scaled until they add up to that.
 */
export function contextUse(t: Thread, tools: ToolSpec[]): ContextUse {
  const u = t.usage, last = t.messages.findLastIndex((m) => m.role === 'assistant')
  // What came after the last reply is not in the server's count yet.
  const live = t.messages.slice(t.compactedUpTo, u && last >= t.compactedUpTo ? last + 1 : undefined)
  const sums = new Map<ContextKind, number>(), sizes = new Map<string, number>()
  const add = (kind: ContextKind, tokens: number, id?: string) => { if (!tokens) return; sums.set(kind, (sums.get(kind) ?? 0) + tokens); if (id) sizes.set(id, (sizes.get(id) ?? 0) + tokens) }
  const p = t.systemPrompt, offers = p?.sizes?.offers ?? 0, yours = p?.sizes?.yours ?? 0
  add('own', Math.max(0, (p?.text.length ?? 0) - offers - yours) / CHARS); add('offers', offers / CHARS); add('yours', yours / CHARS)
  add('tools', JSON.stringify(tools).length / CHARS)
  add('summary', (t.summary?.length ?? 0) / CHARS)
  const asked = live.findLastIndex((m) => m.role === 'user' && !m.synthetic), old: Message[] = []
  live.forEach((m, i) => {
    const text = (m.text.length + (m.context?.length ?? 0)) / CHARS
    if (m.role === 'tool') add(kindOf(m.toolName), text, m.id)
    else if (m.role === 'assistant') add('answers', text, m.id)
    else add(!m.synthetic ? 'messages' : m.synthetic === 'command' ? 'commands' : 'notes', text, m.id)
    add('pictures', (m.images?.length ?? 0) * PICTURE, m.id)
    for (const c of m.toolCalls ?? []) add(kindOf(c.name), (c.name.length + JSON.stringify(c.args).length) / CHARS, m.id)
    if (m.reasoning) { if (i < asked) old.push(m); else add('thinking', m.reasoning.length / CHARS, m.id) }
  })
  const sum = () => [...sums.values()].reduce((a, b) => a + b, 0)
  // Most models are not shown what they thought before the last question, but some are. The count tells which.
  const total = u && u.promptTokens + u.outputTokens, without = sum(), before = old.reduce((n, m) => n + m.reasoning!.length / CHARS, 0)
  if (total && Math.abs(total - without - before) < Math.abs(total - without)) for (const m of old) add('thinking', m.reasoning!.length / CHARS, m.id)
  const all = sum(), scale = total ? total / all : 1
  return {
    total: Math.round(total || all), counted: !!total,
    parts: [...sums].map(([kind, n]) => ({ kind, tokens: Math.round(n * scale) })),
    // A hundredth of it all is not worth a line.
    largest: [...sizes].filter(([, n]) => n > all / 100).map(([id, n]) => ({ id, tokens: Math.round(n * scale) })).sort((a, b) => b.tokens - a.tokens).slice(0, 5),
  }
}
