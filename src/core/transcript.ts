import type { Thread } from '../shared/types'

const fence = (text: string, lang = '') => {
  const ticks = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)))
  return `${ticks}${lang}\n${text}\n${ticks}`
}

/** The conversation as Markdown. Tool output can hold private data, so it is left out unless asked for. */
export function toMarkdown(t: Thread, withOutput: boolean): string {
  const out = [`# ${t.title}`, `${new Date(t.createdAt).toISOString().slice(0, 10)}${t.model ? `, ${t.model.model}` : ''}`]
  for (const m of t.messages) {
    if (m.role === 'tool') { if (withOutput) out.push(fence(m.text)); continue }
    if (m.role === 'user') { if (!m.synthetic || m.synthetic === 'plan') out.push(`## User`, m.text); else if (m.from) out.push(`## From the thread "${m.from.title}"`, m.text) }
    else {
      if (m.text.trim()) out.push(`## Assistant`, m.text.trim())
      for (const c of m.toolCalls ?? []) out.push(withOutput ? fence(JSON.stringify(c.args, null, 2), `json ${c.name}`) : `*Used ${c.name}*`)
    }
  }
  return `${out.join('\n\n')}\n`
}
