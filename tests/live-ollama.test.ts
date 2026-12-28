import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ProviderRegistry } from '../src/core/providers/registry'
import { builtinExtensions } from '../src/extensions'

/** LIVE_OLLAMA is the address of an Ollama for tests: it downloads and deletes the model all-minilm:22m there (46 MB). */
test.skipIf(!process.env.LIVE_OLLAMA)('finds, downloads, loads, unloads and deletes models of Ollama', async () => {
  const registry = new ProviderRegistry()
  for (const e of builtinExtensions) registry.register(e)
  const p = registry.get({ id: 'o', name: 'o', kind: 'ollama', options: { baseUrl: process.env.LIVE_OLLAMA } }, 60_000), m = p.manage!, name = 'all-minilm:22m'
  const before = await m.list(); console.log(JSON.stringify(before))
  const found = await m.find!('qwen3'); console.log(JSON.stringify(found.slice(0, 3)).slice(0, 700)); expect(found.length).toBeGreaterThan(1)
  const sizes = await m.sizes!(found.at(-1)!.id); console.log(JSON.stringify(sizes.slice(0, 2))); expect(sizes[0]!.id).toMatch(/^hf\.co\/.+:.+/)
  const steps: number[] = []
  await m.download!(name, (d) => steps.push(d), AbortSignal.timeout(60_000)); expect(steps.at(-1)).toBeGreaterThan(4e7)
  const state = async (id: string) => (await m.list()).find((x) => x.id === id)
  expect(await state(name)).toMatchObject({ state: 'stored', removable: true })
  const chat = before.find((x) => /qwen3/.test(x.id))
  if (chat) {
    await m.load!(chat.id, {}); const now = await state(chat.id); console.log(JSON.stringify(now)); expect(now).toMatchObject({ state: 'loaded' }); expect(now!.memory).toBeGreaterThan(3e8)
    await m.unload!(chat.id); await expect.poll(async () => (await state(chat.id))!.state, { timeout: 10_000 }).toBe('stored')
  }
  await m.remove!(name); expect(await state(name)).toBeUndefined()
  await expect(m.download!('no-such-model-at-all', () => {}, AbortSignal.timeout(30_000))).rejects.toThrow()
}, 120_000)

/** OLLAMA_BUILD is a program, OLLAMA_BUILD_MODELS its folder with qwen3:0.6b. */
test.skipIf(!process.env.OLLAMA_BUILD)('starts an Ollama of the user, talks to it, and ends it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-ollama-')), registry = new ProviderRegistry({ models: path.join(dir, 'm'), notes: path.join(dir, 'notes'), contexts: () => ({}) })
  for (const e of builtinExtensions) registry.register(e)
  const make = (more: object) => registry.get({ id: 'o', name: 'o', kind: 'ollama', options: { run: 'start', program: process.env.OLLAMA_BUILD, folder: process.env.OLLAMA_BUILD_MODELS, ...more } }, 60_000)
  await expect(make({ program: '/nowhere/ollama' }).listModels()).rejects.toThrow('does not exist')
  const p = make({ idle: 7, env: 'OLLAMA_DEBUG=1' }); expect((await p.listModels()).map((m) => m.id)).toContain('qwen3:0.6b')
  const all = []; for await (const e of p.chat({ model: 'qwen3:0.6b', system: 'Be terse.', messages: [{ id: 'u', role: 'user', text: 'Say hello.', createdAt: 0 }], effort: 'none', contextWindow: 4096, maxOutputTokens: 30 }, AbortSignal.timeout(60_000))) all.push(e)
  expect(all.some((e) => e.type === 'text')).toBe(true); expect((await p.manage!.list()).find((m) => m.id === 'qwen3:0.6b')).toMatchObject({ state: 'loaded' })
  expect(p.manage!.log!()).toMatch(/OLLAMA_KEEP_ALIVE:7m/)
  await registry.retain([]); expect(readdirSync(path.join(dir, 'notes'))).toEqual([])
}, 120_000)
