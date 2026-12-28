import type { ToolCall } from '../shared/types'

let counter = 0
export const newCallId = () => `call_${Date.now().toString(36)}_${(counter++).toString(36)}`

/** Parses tool arguments leniently: objects pass through, strings are parsed, junk is reported. */
export function parseArgs(raw: unknown): { args: Record<string, unknown>; parseError?: string } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { args: raw as Record<string, unknown> }
  const text = String(raw ?? '').trim()
  if (!text) return { args: {} }
  // Small models often add trailing commas or code fences.
  const cleaned = text.replace(/^```(?:json)?\s*|\s*```$/g, '').replace(/,\s*([}\]])/g, '$1')
  for (const candidate of [text, cleaned]) {
    try {
      const value = JSON.parse(candidate)
      if (value && typeof value === 'object' && !Array.isArray(value)) return { args: value }
    } catch {}
  }
  return { args: {}, parseError: `Tool arguments were not a valid JSON object: ${text.slice(0, 200)}` }
}

const BLOCK = /<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g

/**
 * Finds tool calls a model wrote as plain text because the server did not parse them. Handles
 * Hermes JSON (`<tool_call>{"name":..,"arguments":..}</tool_call>`) and the Qwen XML form
 * (`<tool_call><function=name><parameter=key>value</parameter></function></tool_call>`).
 * Only known tool names count, so prose that mentions the syntax is left alone.
 */
export function extractTextToolCalls(text: string, known: Set<string>): { text: string; calls: ToolCall[] } {
  const calls: ToolCall[] = []
  const rest = text.replace(BLOCK, (whole, body: string) => {
    const fn = /<function=([^>\s]+)>([\s\S]*)/.exec(body)
    if (fn && known.has(fn[1]!)) {
      const args: Record<string, unknown> = {}
      for (const m of fn[2]!.matchAll(/<parameter=([^>\s]+)>\n?([\s\S]*?)\n?<\/parameter>/g)) {
        args[m[1]!] = coerce(m[2]!)
      }
      calls.push({ id: newCallId(), name: fn[1]!, args })
      return ''
    }
    const { args: obj, parseError } = parseArgs(body)
    if (!parseError && typeof obj.name === 'string' && known.has(obj.name)) {
      calls.push({ id: newCallId(), name: obj.name, ...parseArgs(obj.arguments ?? obj.parameters) })
      return ''
    }
    return whole
  })
  return { text: calls.length ? rest.trim() : text, calls }
}

function coerce(value: string): unknown {
  if (/^(true|false|null|-?\d+(\.\d+)?)$/.test(value) || /^[[{][\s\S]*[\]}]$/.test(value)) {
    try {
      return JSON.parse(value)
    } catch {}
  }
  return value
}

/** Splits inline <think> tags out of streamed text, for servers without a reasoning parser. */
export class ThinkSplitter {
  private buf = ''
  private inside = false

  push(delta: string): { type: 'text' | 'reasoning'; delta: string }[] {
    this.buf += delta
    const out: { type: 'text' | 'reasoning'; delta: string }[] = []
    for (;;) {
      const tag = this.inside ? '</think>' : '<think>'
      const at = this.buf.indexOf(tag)
      if (at >= 0) {
        this.emit(out, this.buf.slice(0, at))
        this.buf = this.buf.slice(at + tag.length)
        this.inside = !this.inside
        continue
      }
      // Hold back a tail that could be the start of the tag.
      let keep = 0
      for (let n = Math.min(tag.length - 1, this.buf.length); n > 0; n--) {
        if (tag.startsWith(this.buf.slice(-n))) { keep = n; break }
      }
      this.emit(out, this.buf.slice(0, this.buf.length - keep))
      this.buf = keep ? this.buf.slice(-keep) : ''
      return out
    }
  }

  flush() {
    const out: { type: 'text' | 'reasoning'; delta: string }[] = []
    this.emit(out, this.buf)
    this.buf = ''
    return out
  }

  private emit(out: { type: 'text' | 'reasoning'; delta: string }[], delta: string) {
    if (delta) out.push({ type: this.inside ? 'reasoning' : 'text', delta })
  }
}
