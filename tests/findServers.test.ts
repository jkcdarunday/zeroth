import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { findServers, fragileIds, fromList, openPorts } from '../src/core/findServers'
import { ProviderRegistry } from '../src/core/providers/registry'
import { builtinExtensions } from '../src/extensions'

const up: Server[] = [], asked: string[] = []
afterEach(() => { for (const s of up.splice(0)) { s.close(); s.closeAllConnections() } asked.length = 0 })
const serve = async (answers: Record<string, object | number>, o: { server?: string; hang?: boolean } = {}) => {
  const on: RequestListener = (q, r) => {
    asked.push(`${q.method} ${q.url}${q.headers.authorization ? ' with a key' : ''}`)
    if (o.hang) return
    const a = answers[q.url!]
    if (o.server) r.setHeader('server', o.server)
    if (typeof a === 'object') return void r.setHeader('content-type', 'application/json').end(JSON.stringify(a))
    r.statusCode = a ?? 404; r.end('no')
  }
  const s = createServer(on); up.push(s); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); return (s.address() as AddressInfo).port
}

it('knows model servers by what they say, and leaves out those it has', async () => {
  const registry = new ProviderRegistry(); for (const e of builtinExtensions) registry.register(e)
  const llama = await serve({ '/props': { default_generation_settings: {} }, '/v1/models': { data: [{ id: 'q' }] }, '/api/tags': { models: [] } }), locked = await serve({ '/props': 401, '/v1/models': 401 }, { server: 'llama.cpp' })
  const ollama = await serve({ '/api/version': { version: '1' }, '/api/tags': { models: [{}, {}] }, '/v1/models': { data: [{ id: 'a' }, { id: 'b' }] } }), vllm = await serve({ '/v1/models': { data: [{ id: 'x', owned_by: 'vllm' }] } })
  const other = await serve({ '/api/version': { version: '7' }, '/v1/models': 401 }), slow = await serve({}, { hang: true }), added = await serve({ '/props': { default_generation_settings: {} } }), tunnel = await serve({ '/api/version': { version: '1' }, '/api/tags': { models: [] } })
  const began = Date.now(), open = async () => new Map([llama, locked, ollama, vllm, other, slow, added, tunnel, 5432].map((p) => [p, '127.0.0.1'] as [number, string]))
  const found = await findServers(registry, [{ id: 'a', name: 'A', kind: 'llama-server', options: { baseUrl: `http://localhost:${added}/v1` } }], [tunnel], open)
  expect(Object.fromEntries(found.map((f) => [new URL(f.address).port, [f.kind, f.name, f.models, f.needsKey]]))).toEqual({
    [llama]: ['llama-server', 'llama-server', 1, undefined], [locked]: ['llama-server', 'llama-server', undefined, true], [ollama]: ['ollama', 'Ollama', 2, undefined], [vllm]: ['openai-compatible', 'vLLM', 1, undefined],
  })
  expect(Date.now() - began).toBeLessThan(4000); expect(asked.every((a) => /^GET \/[\w/]+$/.test(a)), asked.join()).toBe(true)
  // The real list of this computer has them too.
  const all = await openPorts(); for (const p of [llama, ollama]) expect(all.get(p)).toBe('127.0.0.1')
})

it('reads the lists of a Mac and of Windows, in any language', () => {
  expect([...fromList('p1\nf3\nn127.0.0.1:8080\nn*:11434\nn[::1]:5000\nn192.168.1.4:9999\nn127.0.0.1:50000->127.0.0.1:8080')]).toEqual([[8080, '127.0.0.1'], [11434, '127.0.0.1'], [5000, '::1']])
  // The emulator for Android crashes when its ports are asked.
  expect([...fromList('p1\ncqemu-syst\nn127.0.0.1:5554\np2\ncllama-se\nn127.0.0.1:8080').keys()]).toEqual([8080])
  const ids = fragileIds('"qemu-system-x86_64-headless.exe","77","Console","1","9 K"\r\n"ollama.exe","8","Console","1","9 K"\r\n')
  expect([...fromList('  TCP    127.0.0.1:5554   0.0.0.0:0   LISTENING  77\r\n  TCP    127.0.0.1:11434   0.0.0.0:0   LISTENING  8\r\n', ids).keys()]).toEqual([11434])
  expect([...fromList('  TCP    0.0.0.0:135      0.0.0.0:0        ABHÖREN         1068\r\n  TCP    127.0.0.1:8084   0.0.0.0:0   ABHÖREN  5\r\n  TCP    10.0.0.2:50001   20.1.1.1:443  HERGESTELLT  7\r\n  TCP    [::1]:1234  [::]:0  LISTENING 4\r\n')]).toEqual([[135, '127.0.0.1'], [8084, '127.0.0.1'], [1234, '::1']])
})
