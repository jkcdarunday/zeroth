import { expect, it } from 'vitest'
import { ProviderRegistry } from '../src/core/providers/registry'
import { builtinExtensions } from '../src/extensions'
import type { Message } from '../src/shared/types'

// Opt-in checks against real servers, for example:
//   LIVE_OLLAMA=http://ollama:11434 LIVE_LLAMA=http://127.0.0.1:8084 npx vitest run tests/live.test.ts
for (const [kind, baseUrl] of [['ollama', process.env.LIVE_OLLAMA], ['llama-server', process.env.LIVE_LLAMA]] as const) {
  it.skipIf(!baseUrl)(`${kind}: lists models, calls a tool and uses its result`, { timeout: 300_000 }, async () => {
    const registry = new ProviderRegistry()
    for (const e of builtinExtensions) registry.register(e)
    const p = registry.get({ id: 'x', name: 'x', kind, options: { baseUrl } }, 300_000)
    const [model] = await p.listModels()
    console.log(model)
    const tools = [{ name: 'get_code', description: 'Returns the secret code', parameters: { type: 'object' as const, properties: {} } }]
    const messages: Message[] = [{ id: '1', role: 'user', createdAt: 0, text: 'Call get_code, then tell me the code.' }]
    const ask = async () => {
      const m: Message = { id: 'a', role: 'assistant', createdAt: 0, text: '' }
      let usage = 0
      for await (const e of p.chat({ model: model!.id, system: 'Use tools.', messages, tools, effort: 'low', contextWindow: 8192 }, new AbortController().signal)) {
        if (e.type === 'text') m.text += e.delta
        if (e.type === 'reasoning') m.reasoning = (m.reasoning ?? '') + e.delta
        if (e.type === 'tool_call') (m.toolCalls ??= []).push(e.call)
        if (e.type === 'usage') usage = e.promptTokens
      }
      expect(usage).toBeGreaterThan(0)
      return m
    }
    const first = await ask()
    expect(first.toolCalls?.[0]?.name).toBe('get_code')
    messages.push(first, { id: 't', role: 'tool', createdAt: 0, toolCallId: first.toolCalls![0]!.id, toolName: 'get_code', text: 'QX-4417' })
    expect((await ask()).text).toContain('4417')
  })
}
