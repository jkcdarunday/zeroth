import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChatRequest, ModelProvider, Options, StreamEvent } from '../src/extension-api'
import { ThinkSplitter, extractTextToolCalls, parseArgs } from '../src/extension-api/toolText'
import { builtinExtensions } from '../src/extensions'
import { acquireSlot } from '../src/core/providers/queue'
import { ProviderRegistry } from '../src/core/providers/registry'

const make = (kind: string, options: Options, timeoutMs = 5000) => {
  const r = new ProviderRegistry()
  for (const e of builtinExtensions) r.register(e)
  return r.get({ id: 'p', name: 'p', kind, options }, timeoutMs)
}

let server: Server | undefined
afterEach(() => void server?.close())
async function serve(chunks: string[]): Promise<{ url: string; bodies: any[] }> {
  const bodies: any[] = []
  server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    bodies.push(JSON.parse(body))
    for (const c of chunks) { res.write(c); await new Promise((r) => setTimeout(r, 2)) }
    res.end()
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies }
}
const request: ChatRequest = {
  model: 'm', system: 's', effort: 'low', contextWindow: 8192,
  messages: [
    { id: '1', role: 'user', text: 'look', createdAt: 0, images: [{ mime: 'image/png', base64: 'AAA' }] },
    { id: '2', role: 'assistant', text: '', reasoning: 'hm', createdAt: 0, toolCalls: [{ id: 'c1', name: 'read', args: { a: 1 } }] },
    { id: '3', role: 'tool', text: 'ok', createdAt: 0, toolCallId: 'c1', toolName: 'read' },
  ],
}
async function collect(p: ModelProvider) {
  const out: StreamEvent[] = []
  for await (const e of p.chat(request, new AbortController().signal)) out.push(e)
  return out
}
const joined = (events: StreamEvent[], type: string) => events.filter((e) => e.type === type).map((e: any) => e.delta).join('')

describe('openai provider', () => {
  it('reassembles split SSE lines and tool call fragments', async () => {
    const line = (d: unknown) => `data: ${JSON.stringify(d)}\n\n`
    const all = [
      line({ choices: [{ delta: { reasoning_content: 'think' } }] }),
      line({ choices: [{ delta: { content: 'héllo' } }] }),
      line({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'x', function: { name: 'read', arguments: '{"pa' } }] } }] }),
      line({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"f"}' } }] }, finish_reason: 'tool_calls' }] }),
      line({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } }), 'data: [DONE]\n\n',
    ].join('')
    const { url, bodies } = await serve(all.match(/[\s\S]{1,17}/g)!)
    const events = await collect(make('llama-server', { baseUrl: `${url}/v1/` }))
    expect(joined(events, 'reasoning')).toBe('think')
    expect(joined(events, 'text')).toBe('héllo')
    expect(events).toContainEqual({ type: 'tool_call', call: { id: 'x', name: 'read', args: { path: 'f' } } })
    expect(events).toContainEqual({ type: 'usage', promptTokens: 5, outputTokens: 2 })
    const [, user, assistant, tool] = bodies[0].messages
    expect(user.content[1].image_url.url).toBe('data:image/png;base64,AAA')
    expect(assistant).toMatchObject({ reasoning_content: 'hm', tool_calls: [{ id: 'c1', function: { arguments: '{"a":1}' } }] })
    expect(tool).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'ok' })
    expect(bodies[0].reasoning_effort).toBe('low')
  })
  it('fails when the server goes silent', async () => {
    server = createServer((_q, res) => { res.write('data: {"choices":[]}\n\n') })
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    await expect(collect(make('openai-compatible', { baseUrl: url }, 80))).rejects.toThrow()
    server.closeAllConnections()
  })
})

it('ollama provider streams NDJSON and sets the context size', async () => {
  const { url, bodies } = await serve([
    '{"message":{"thinking":"t"}}\n{"message":{"content":"hi"}}\n',
    '{"message":{"tool_calls":[{"function":{"name":"read","arguments":{"path":"f"}}}]}}\n',
    '{"done":true,"done_reason":"stop","prompt_eval_count":3,"eval_count":4}\n',
  ])
  const events = await collect(make('ollama', { baseUrl: url }))
  expect(joined(events, 'text')).toBe('hi')
  expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ call: { name: 'read', args: { path: 'f' } } })
  expect(bodies[0]).toMatchObject({ options: { num_ctx: 8192 }, think: 'low' })
  expect(bodies[0].messages[1].images).toEqual(['AAA'])
})

describe('tool text', () => {
  const known = new Set(['shell'])
  it('reads Hermes JSON and Qwen XML calls', () => {
    expect(extractTextToolCalls('ok <tool_call>{"name":"shell","arguments":{"command":"ls"}}</tool_call>', known)).toMatchObject({ text: 'ok', calls: [{ args: { command: 'ls' } }] })
    const xml = '<tool_call>\n<function=shell>\n<parameter=command>\necho "a"\nls\n</parameter>\n<parameter=timeout_seconds>5</parameter>\n</function>\n</tool_call>'
    expect(extractTextToolCalls(xml, known).calls[0]!.args).toEqual({ command: 'echo "a"\nls', timeout_seconds: 5 })
  })
  it('leaves unknown tools and prose alone', () => {
    const t = 'Use <tool_call>{"name":"nope"}</tool_call> like so'
    expect(extractTextToolCalls(t, known)).toEqual({ text: t, calls: [] })
  })
  it('repairs trailing commas and reports junk', () => {
    expect(parseArgs('{"a":1,}').args).toEqual({ a: 1 })
    expect(parseArgs('{"a":').parseError).toBeTruthy()
  })
  it('splits think tags across chunks', () => {
    const t = new ThinkSplitter()
    const out = ['<thi', 'nk>a</th', 'ink>b <', ' c'].flatMap((x) => t.push(x)).concat(t.flush())
    expect(out.filter((x) => x.type === 'reasoning').map((x) => x.delta).join('')).toBe('a')
    expect(out.filter((x) => x.type === 'text').map((x) => x.delta).join('')).toBe('b < c')
  })
})

it('runs requests to one server in order and survives an aborted waiter', async () => {
  const live = new AbortController().signal
  const first = await acquireSlot('u', live, () => {})
  const quitter = new AbortController()
  const second = acquireSlot('u', quitter.signal, () => {})
  let third = false
  const wait = acquireSlot('u', live, () => {}).then((r) => { third = true; r() })
  quitter.abort(new Error('stop'))
  await expect(second).rejects.toThrow('stop')
  expect(third).toBe(false)
  first()
  await wait
  expect(third).toBe(true)
})

it('passes on what is set for one model, before what is set for its server, and says how far the prompt is read', async () => {
  const { url, bodies } = await serve([`data: ${JSON.stringify({ choices: [{ delta: { role: 'assistant' } }], prompt_progress: { total: 1000, cache: 200, processed: 600, time_ms: 1 } })}\n\n`, 'data: [DONE]\n\n'])
  const registry = new ProviderRegistry()
  for (const x of builtinExtensions) registry.register(x)
  const p = registry.get({ id: 'x', name: 'x', kind: 'llama-server', options: { baseUrl: url }, request: { body: { temperature: .1, top_p: .5 } } }, 5000)
  const events: StreamEvent[] = []
  for await (const e of p.chat({ ...request, sampling: { temperature: .7, minP: 0 } }, new AbortController().signal)) events.push(e)
  expect(events).toContainEqual({ type: 'progress', done: 400, total: 800 })
  expect(bodies[0]).toMatchObject({ temperature: .7, top_p: .5, min_p: 0, return_progress: true }); expect(bodies[0]).not.toHaveProperty('top_k')
  // Other servers may refuse what they do not know.
  await collect(make('openai-compatible', { baseUrl: url })); expect(bodies[1]).not.toHaveProperty('return_progress'); expect(bodies[1]).not.toHaveProperty('temperature')
})
