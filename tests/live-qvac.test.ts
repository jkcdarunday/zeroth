import { cpSync, mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import type { ChatRequest, StreamEvent } from '../src/extension-api'
import { ProviderRegistry } from '../src/core/providers/registry'

/** QVAC_MODULES is a node_modules folder with @qvac/sdk. Downloads a small model on first use. */
test.skipIf(!process.env.QVAC_MODULES)('runs a model inside the process with QVAC', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-qvac-')), ext = path.join(dir, 'qvac')
  mkdirSync(ext)
  for (const f of ['index.mjs', 'zeroth.json', 'package.json']) cpSync(path.join('extensions/qvac', f), path.join(ext, f))
  symlinkSync(process.env.QVAC_MODULES!, path.join(ext, 'node_modules'))
  const registry = new ProviderRegistry()
  await registry.loadExternal(dir, ['qvac'])
  expect(registry.list()[0]?.error).toBeUndefined()
  const provider = registry.get({ id: 'q', name: 'QVAC', kind: 'qvac', options: { context: 8192 } }, 600_000)
  const [model] = await provider.listModels()
  const ask = async (messages: ChatRequest['messages'], signal = new AbortController().signal, effort: ChatRequest['effort'] = 'default') => {
    const events: StreamEvent[] = []
    for await (const e of provider.chat({ model: model!.id, system: 'You are terse. Use the tools.', messages, effort, contextWindow: 8192, tools: [{ name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }] }, signal)) events.push(e)
    return events
  }
  const question = { id: 'u', role: 'user' as const, text: 'Read the file notes.txt with the read_file tool and tell me the secret word in it.', createdAt: 0 }
  const first = await ask([question])
  const call = first.find((e) => e.type === 'tool_call')
  expect(call).toMatchObject({ call: { name: 'read_file', args: { path: expect.stringContaining('notes.txt') } } })
  const second = await ask([question, { id: 'a', role: 'assistant', text: '', createdAt: 0, toolCalls: [(call as any).call] }, { id: 't', role: 'tool', toolCallId: (call as any).call.id, toolName: 'read_file', text: 'The secret word is: marmalade', createdAt: 0 }])
  const text = second.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('')
  console.log(JSON.stringify({ text, usage: second.filter((e) => e.type === 'usage'), last: second.at(-1) }))
  expect(text.toLowerCase()).toContain('marmalade')
  expect(second.find((e) => e.type === 'usage')).toMatchObject({ promptTokens: expect.any(Number) })
  const quick = await ask([{ ...question, id: 'q', text: 'Say hello.' }], undefined, 'none')
  expect(quick.filter((e) => e.type === 'reasoning')).toEqual([])
  expect((await ask([{ ...question, id: 'l', text: 'Say hello.' }], undefined, 'low')).at(-1)).toMatchObject({ type: 'finish' })
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 1500)
  const t = Date.now()
  await expect(ask([{ ...question, id: 'x', text: 'Count from 1 to 5000 in words, without tools.' }], stop.signal)).rejects.toThrow()
  expect(Date.now() - t).toBeLessThan(6000)
  await registry.retain([])
}, 900_000)

test.skipIf(!process.env.QVAC_MODULES || !process.env.QVAC_MANAGE)('fetches, loads, unloads and deletes a model of QVAC', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-qvac-')), ext = path.join(dir, 'qvac'), name = process.env.QVAC_MANAGE!
  mkdirSync(ext)
  for (const f of ['index.mjs', 'zeroth.json', 'package.json']) cpSync(path.join('extensions/qvac', f), path.join(ext, f))
  symlinkSync(process.env.QVAC_MODULES!, path.join(ext, 'node_modules'))
  const registry = new ProviderRegistry()
  await registry.loadExternal(dir, ['qvac'])
  const at = (model: string) => registry.get({ id: 'q', name: 'QVAC', kind: 'qvac', options: { context: 4096, model } }, 600_000).manage!
  const found = await at('QWEN3_600M_INST_Q4').find!('qwen3.5 0.8'), usual = await at('QWEN3_600M_INST_Q4').find!('')
  console.log(JSON.stringify({ found: found.map((f) => [f.id, f.name, f.sizes]), usual: usual.length }))
  const steps: [number, number | undefined][] = []
  const next = (await at('QWEN3_600M_INST_Q4').download!(name, (d, t) => steps.push([d, t]), new AbortController().signal)) as { model: string }
  expect(next.model).toBe(`QWEN3_600M_INST_Q4,${name}`); console.log(steps.length, steps.at(-1))
  const m = at(next.model), state = async () => (await m.list()).find((x) => x.id === name)
  expect(await state()).toMatchObject({ state: 'stored', removable: true })
  await m.load!(name, {}); expect(await state()).toMatchObject({ state: 'loaded' })
  await m.unload!(name); expect(await state()).toMatchObject({ state: 'stored' })
  expect(await m.remove!(name)).toEqual({ model: 'QWEN3_600M_INST_Q4' })
  expect(await state()).toMatchObject({ removable: false, note: 'not downloaded yet' })
  await registry.retain([])
}, 300_000)

/** Run this after changing the version of QVAC: it names what the hand-written parts of the extension do not know. Downloads nothing. */
test.skipIf(!process.env.QVAC_MODULES)('knows the models in the list of QVAC', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-qvac-')); cpSync('extensions/qvac/index.mjs', path.join(dir, 'index.mjs')); symlinkSync(process.env.QVAC_MODULES!, path.join(dir, 'node_modules'))
  const ext = await import(path.join(dir, 'index.mjs')), sdk = await import(path.join(process.env.QVAC_MODULES!, '@qvac/sdk/dist/src/index.js')).catch(() => import(path.join(dir, 'node_modules/@qvac/sdk')))
  const all = Object.values(sdk as Record<string, any>).filter((v) => v?.src && v.addon === 'llm' && !ext.NO_CHAT.test(v.name)); expect(all.length).toBeGreaterThan(50)
  expect([...ext.MODELS.map((m: string[]) => m[0]), ...ext.LARGE].filter((n: string) => !(sdk as any)[n]), 'suggested, but gone from the list').toEqual([])
  // These have no image part in the list, so they are used for text only.
  const blind = /^(SWIFT_QWEN4|TERNARY_BONSAI_2_5)_/
  expect(all.filter((v) => /_MULTIMODAL/.test(v.name) && !blind.test(v.name) && !ext.partner(sdk, v.name)).map((v) => v.name), 'no image part found').toEqual([])
  expect([...new Set(all.map((v) => ext.titleFrom(v)))].filter((t) => /(^[a-z](?!pt-oss))|\b(I?Q\d|B?F16|UD|imat|gguf)\b|_/.test(t)), 'names that look like files').toEqual([])
}, 60_000)
