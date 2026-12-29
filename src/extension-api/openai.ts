import type { Message } from '../shared/types'
import type { ChatRequest, OpenAIChatOptions, StreamEvent } from './index'
import { ThinkSplitter, newCallId, parseArgs } from './toolText'

interface Chunk {
  error?: { message?: string }
  choices?: {
    delta?: {
      content?: string | null
      reasoning_content?: string | null
      reasoning?: string | null
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
    }
    finish_reason?: string | null
  }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } | null } | null
  /** Of llama-server. */
  timings?: { cache_n?: number; predicted_per_second?: number }
  prompt_progress?: { total: number; cache: number; processed: number }
}

/** Accepts addresses with or without /v1. */
export const openaiRoot = (url: string) => url.trim().replace(/\/+$/, '').replace(/\/v1$/, '')

export const openaiHeaders = (apiKey?: string): Record<string, string> => ({
  'content-type': 'application/json',
  ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
})

export async function* openaiChat(
  options: OpenAIChatOptions, req: ChatRequest, signal: AbortSignal, streamLines: (url: string, init: RequestInit, signal: AbortSignal) => AsyncGenerator<string>,
): AsyncIterable<StreamEvent> {
  const s = req.sampling
  const body = {
    model: req.model,
    messages: [{ role: 'system', content: req.system }, ...req.messages.map(toWire)],
    stream: true,
    stream_options: { include_usage: true },
    ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: t })) } : {}),
    ...(req.effort !== 'default' ? { reasoning_effort: req.effort } : {}),
    // Templates of local models know a switch and not a level for this.
    ...(req.effort === 'none' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    ...(options.progress ? { return_progress: true } : {}),
    // The last three are not in OpenAI's own interface, but local servers know them.
    ...(s ? { temperature: s.temperature, top_p: s.topP, top_k: s.topK, min_p: s.minP, repeat_penalty: s.repeatPenalty } : {}),
    ...(req.maxOutputTokens ? { max_tokens: req.maxOutputTokens } : {}),
    ...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'result', schema: req.schema } } } : {}),
  }
  const partial = new Map<number, { id?: string; name: string; args: string }>()
  const think = new ThinkSplitter()
  let finish = 'stop'
  const init = { method: 'POST', headers: openaiHeaders(options.apiKey), body: JSON.stringify(body) }
  for await (const line of streamLines(`${openaiRoot(options.baseUrl)}/v1/chat/completions`, init, signal)) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (data === '[DONE]') break
    const chunk = JSON.parse(data) as Chunk
    if (chunk.error) throw new Error(chunk.error.message ?? 'Model server error')
    if (chunk.prompt_progress) { const { total, cache, processed } = chunk.prompt_progress; yield { type: 'progress', done: processed - cache, total: total - cache } }
    if (chunk.usage) {
      yield { type: 'usage', promptTokens: chunk.usage.prompt_tokens ?? 0, outputTokens: chunk.usage.completion_tokens ?? 0, cachedTokens: chunk.timings?.cache_n ?? chunk.usage.prompt_tokens_details?.cached_tokens, outputPerSecond: chunk.timings?.predicted_per_second }
    }
    const choice = chunk.choices?.[0]
    if (!choice) continue
    const reasoning = choice.delta?.reasoning_content ?? choice.delta?.reasoning
    if (reasoning) yield { type: 'reasoning', delta: reasoning }
    if (choice.delta?.content) yield* think.push(choice.delta.content)
    for (const tc of choice.delta?.tool_calls ?? []) {
      const index = tc.index ?? 0
      const entry = partial.get(index) ?? { name: '', args: '' }
      partial.set(index, entry)
      if (tc.id) entry.id = tc.id
      if (tc.function?.name) entry.name += tc.function.name
      if (tc.function?.arguments) entry.args += tc.function.arguments
      yield { type: 'writing', call: index, tool: entry.name, delta: tc.function?.arguments ?? '' }
    }
    if (choice.finish_reason) finish = choice.finish_reason
  }
  yield* think.flush()
  for (const [, c] of [...partial].sort((a, b) => a[0] - b[0])) {
    yield { type: 'tool_call', call: { id: c.id || newCallId(), name: c.name, ...parseArgs(c.args) } }
  }
  yield { type: 'finish', reason: finish }
}

function toWire(m: Message): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.text }
  if (m.role === 'assistant') {
    return {
      role: 'assistant',
      content: m.text,
      // Sent back so the rendered prompt matches what the server already has cached.
      ...(m.reasoning ? { reasoning_content: m.reasoning } : {}),
      ...(m.toolCalls?.length
        ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
        : {}),
    }
  }
  if (!m.images?.length) return { role: 'user', content: m.text }
  return {
    role: 'user',
    content: [
      { type: 'text', text: m.text },
      ...m.images.map((i) => (i.mime.startsWith('audio/') ? { type: 'input_audio', input_audio: { data: i.base64, format: /wav/.test(i.mime) ? 'wav' : /flac/.test(i.mime) ? 'flac' : 'mp3' } }
        : i.mime.startsWith('video/') ? { type: 'video_url', video_url: { url: `data:${i.mime};base64,${i.base64}` } } : { type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.base64}` } })),
    ],
  }
}
