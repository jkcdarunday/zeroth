import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { macFree } from '../src/core/memory'
import { hostOf } from '../src/core/models'
import { filesFor } from '../src/core/llamaCpp'
import { fetchFile } from '../src/core/providers/fetchFile'
import { sizesOf } from '../src/core/providers/hub'
import { endLeftovers, runProgram } from '../src/core/providers/program'
import { ProviderRegistry } from '../src/core/providers/registry'
import { builtinExtensions } from '../src/extensions'
import { tail, words } from '../src/extension-api/programs'
import { serveEnv } from '../src/extensions/ollama/own'
import { type MemoryInfo, best, fits, slow, suggest } from '../src/shared/models'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'hk-models-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('puts the files of a model together', () => {
  const f = (p: string, size: number) => ({ path: p, size: 100, lfs: { oid: `h${size}`, size } })
  const list = sizesOf('a/B-GGUF', [f('B-Q4_K_M.gguf', 40), f('B-UD-Q2_K_XL.gguf', 20), f('BF16/B-BF16-00002-of-00002.gguf', 90), f('BF16/B-BF16-00001-of-00002.gguf', 90), f('mmproj-BF16.gguf', 7), f('mmproj-F16.gguf', 5), f('imatrix.gguf', 1), f('B-MTP-Q8_0.gguf', 1), { path: 'README.md', size: 1 }])
  expect(list.map((x) => [x.name, x.bytes, x.vision, x.files.length])).toEqual([['UD-Q2_K_XL', 25, true, 2], ['Q4_K_M', 45, true, 2], ['BF16', 185, true, 3]])
  expect(list[2]!.files[0]).toMatchObject({ path: 'BF16/B-BF16-00001-of-00002.gguf', url: 'https://huggingface.co/a/B-GGUF/resolve/main/BF16/B-BF16-00001-of-00002.gguf', sha256: 'h90' })
  expect(sizesOf('a/B', [f('../x-Q4_0.gguf', 1)])).toEqual([])
})

it('picks the build of llama.cpp for this computer', () => {
  const names = ['cudart-llama-b9-bin-ubuntu-cuda-12.8-x64.tar.gz', 'cudart-llama-b9-bin-ubuntu-cuda-13.5-x64.tar.gz', 'cudart-llama-bin-win-cuda-13.5-x64.zip', 'llama-b9-bin-macos-arm64.tar.gz', 'llama-b9-bin-ubuntu-cuda-12.8-x64.tar.gz', 'llama-b9-bin-ubuntu-cuda-13.5-x64.tar.gz', 'llama-b9-bin-ubuntu-vulkan-x64.tar.gz', 'llama-b9-bin-ubuntu-vulkan-arm64.tar.gz', 'llama-b9-bin-ubuntu-x64.tar.gz', 'llama-b9-bin-win-cpu-x64.zip', 'llama-b9-bin-win-cuda-13.5-x64.zip', 'llama-b9-bin-win-vulkan-x64.zip']
  const assets = names.map((name) => ({ name, size: 1, browser_download_url: name })), of = (...a: [Parameters<typeof filesFor>[0], NodeJS.Platform, string]) => filesFor(a[0], assets, a[1], a[2]).map((x) => x.name)
  expect(of('vulkan', 'linux', 'arm64')).toEqual(['llama-b9-bin-ubuntu-vulkan-arm64.tar.gz']); expect(of('cpu', 'linux', 'x64')).toEqual(['llama-b9-bin-ubuntu-x64.tar.gz']); expect(of('cpu', 'win32', 'x64')).toEqual(['llama-b9-bin-win-cpu-x64.zip'])
  expect(of('cuda', 'linux', 'x64')).toEqual(['llama-b9-bin-ubuntu-cuda-13.5-x64.tar.gz', 'cudart-llama-b9-bin-ubuntu-cuda-13.5-x64.tar.gz']); expect(of('cuda', 'win32', 'x64')).toEqual(['llama-b9-bin-win-cuda-13.5-x64.zip', 'cudart-llama-bin-win-cuda-13.5-x64.zip'])
  expect(of('metal', 'darwin', 'arm64')).toEqual(['llama-b9-bin-macos-arm64.tar.gz']); expect(of('metal', 'darwin', 'x64')).toEqual([])
})

it('guesses what fits, splits options, and finds the reason in a log', () => {
  const m = (card: number, ram: number, shared = false): MemoryInfo => ({ graphics: card ? [{ name: '', total: card * 1e9 }] : [], shared, ram: { total: ram * 1e9, free: 0 }, disk: { total: 0, free: 0 } })
  expect([fits(18e9, m(24, 64)), fits(30e9, m(24, 64)), fits(90e9, m(24, 64)), fits(5e9, m(0, 16)), fits(20e9, m(0, 16)), fits(20e9, m(0, 32, true))]).toEqual(['graphics', 'partly', 'no', 'processor', 'no', 'graphics'])
  const sizes = (gbs: [string, number][]) => gbs.map(([name, n]) => ({ name, bytes: n * 1e9 })), qwen = sizes([['UD-IQ2_M', 11], ['IQ4_XS', 17], ['Q4_K_S', 18], ['Q4_K_M', 19], ['Q8_0', 32]]), small = sizes([['Q4_K_M', 2.7], ['Q8_0', 4.5], ['BF16', 8.8]])
  expect([best(qwen, m(24, 64)), best(qwen, m(16, 64)), best(small, m(24, 64)), best(small, m(0, 16)), best(qwen, m(0, 8))].map((x) => x?.name)).toEqual(['Q4_K_M', 'UD-IQ2_M', 'Q8_0', 'Q4_K_M', undefined])
  expect([slow(18e9, m(24, 64)), slow(30e9, m(24, 64)), slow(3e9, m(0, 16)), slow(9e9, m(0, 32))]).toEqual([false, true, false, true])
  expect(words('--a 1 --b "two words" --c=\'x y\'')).toEqual(['--a', '1', '--b', 'two words', '--c=x y'])
  expect(tail('0.00.1 I fine\n0.00.2 E error: invalid argument: --models-dir\n')).toBe('error: invalid argument: --models-dir')
})

it('suggests other models on other computers', () => {
  const gb = 1e9, of = (name: string, ...l: [string, number][]) => ({ id: name, name, suggested: true, sizes: l.map(([n, b]) => ({ id: name + n, name: n, bytes: b * gb })) })
  const all = [of('0.6B', ['Q4', .4]), of('2B', ['Q4_K_M', 1.9]), of('4B', ['Q4_K_M', 3.4], ['Q6_K', 4.2]), of('9B', ['Q4_K_M', 6.6], ['Q6_K', 8.4]), of('20B', ['Q4_K_M', 11.6]), of('27B', ['UD-Q4_K_XL', 18.9], ['UD-Q8_K_XL', 32.4]), of('35B', ['UD-Q4_K_M', 36]), of('120B', ['Q4_K_M', 62.8])]
  const pc = (ram: number, ...cards: number[]): MemoryInfo => ({ graphics: cards.map((c) => ({ name: '', total: c * gb })), shared: false, ram: { total: ram * gb, free: 0 }, disk: { total: 0, free: 0 } }), mac = (ram: number) => ({ ...pc(ram), shared: true })
  const names = (m?: MemoryInfo) => suggest(all, m).map((f) => f.name)
  expect(names(pc(16))).toEqual(['9B', '4B', '2B', '0.6B']); expect(names(pc(8))).toEqual(['2B', '0.6B'])
  expect(names(pc(32, 8.6))).toEqual(['4B', '2B', '0.6B']); expect(names(pc(64, 25.7))[0]).toBe('27B'); expect(names(pc(128, 25.7, 25.7))[0]).toBe('35B')
  expect(names(mac(16))[0]).toBe('9B'); expect(names(mac(137))[0]).toBe('120B'); expect(best(all[5]!.sizes, mac(137))!.name).toBe('UD-Q8_K_XL'); expect(names()).toEqual([])
  expect(['http://127.0.0.1:1', 'http://localhost:1', 'http://[::1]:1', undefined, 'http://box.lan:1'].map(hostOf)).toEqual([undefined, undefined, undefined, undefined, 'box.lan'])
  expect(macFree('Mach Virtual Memory Statistics: (page size of 4096 bytes)\nPages free:    100.\nPages active:   7.\nPages inactive:   50.\nPages speculative:   5.\nPages purgeable:   1.\n')).toBe(156 * 4096)
})

it('tells an own Ollama its settings', () => {
  expect(serveEnv({ idle: 5, folder: '/m', env: 'A=1 B="x y" OLLAMA_HOST=0.0.0.0' }, 47123)).toEqual({ OLLAMA_KEEP_ALIVE: '5m', OLLAMA_NOPRUNE: '1', OLLAMA_MODELS: '/m', A: '1', B: 'x y', OLLAMA_HOST: '127.0.0.1:47123' })
  expect(serveEnv({ idle: 0 }, 1)).toMatchObject({ OLLAMA_KEEP_ALIVE: '-1m' }); expect(() => serveEnv({ env: 'nonsense' }, 1)).toThrow('NAME=value')
})

it('goes on with a download where it stopped, and refuses a damaged one', async () => {
  const body = Buffer.alloc(300_000, 'zeroth'), sha256 = createHash('sha256').update(body).digest('hex'), asked: (string | undefined)[] = []
  const site = createServer((q, s) => {
    asked.push(q.headers.range)
    const from = Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0)
    s.writeHead(from ? 206 : 200, { 'content-length': body.length - from })
    if (asked.length === 1) { s.write(body.subarray(0, 100_000)); setTimeout(() => s.destroy(), 100) } else s.end(body.subarray(from))
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/m.gguf`, to = path.join(dir, 'a', 'm.gguf'), seen: number[] = []
  await expect(fetchFile(url, to, { bytes: body.length, sha256 })).rejects.toThrow()
  expect(existsSync(to)).toBe(false); expect(statSync(`${to}.part`).size).toBe(100_000)
  await fetchFile(url, to, { bytes: body.length, sha256, step: (d) => seen.push(d) })
  expect(asked).toEqual([undefined, 'bytes=100000-']); expect(seen[0]).toBe(100_000); expect(readFileSync(to).equals(body)).toBe(true)
  await expect(fetchFile(url, `${to}2`, { bytes: body.length, sha256: 'x' })).rejects.toThrow('damaged'); expect(readdirSync(path.dirname(to))).toEqual(['m.gguf'])
  await expect(fetchFile(url, `${to}3`, { bytes: 1e15 })).rejects.toThrow('not enough room')
  site.close()
})

it.skipIf(process.platform === 'win32')('ends programs of its own, and what a crash left behind', async () => {
  const p = runProgram(dir, 'sleep', ['60']); expect(p.running).toBe(true); expect(readdirSync(dir)).toHaveLength(1)
  await p.stop(); expect(p.running).toBe(false); expect(readdirSync(dir)).toHaveLength(0)
  const missing = runProgram(dir, '/nowhere/x', []); await missing.ended; expect(missing.log()).toContain('ENOENT')
  const left = runProgram(dir, 'sleep', ['61']), [note] = readdirSync(dir), of = JSON.parse(readFileSync(path.join(dir, note!), 'utf8'))
  await endLeftovers(dir); expect(left.running).toBe(true)
  writeFileSync(path.join(dir, note!), JSON.stringify({ ...of, owner: 4_190_000 }))
  await endLeftovers(dir); await left.ended; expect(readdirSync(dir)).toHaveLength(0)
})

/** LLAMA_SERVER is a llama-server, LLAMA_MODELS a folder with two small models. */
it.skipIf(!process.env.LLAMA_SERVER)('starts llama-server, switches models, sizes them, and ends it', async () => {
  const folder = path.join(dir, 'mine'), contexts: Record<string, number> = {}, drafts: Record<string, string> = {}; mkdirSync(folder)
  const files = readdirSync(process.env.LLAMA_MODELS!).filter((f) => f.endsWith('.gguf')).slice(0, 1); expect(files).toHaveLength(1)
  for (const n of ['One', 'Two']) copyFileSync(path.join(process.env.LLAMA_MODELS!, files[0]!), path.join(folder, `${n}.gguf`))
  const registry = new ProviderRegistry({ models: path.join(dir, 'models'), notes: path.join(dir, 'notes'), contexts: () => contexts, drafts: () => drafts })
  for (const e of builtinExtensions) registry.register(e)
  const p = registry.get({ id: 'x', name: 'x', kind: 'llama-server', options: { run: 'start', key: 'for-others', program: process.env.LLAMA_SERVER, folder, context: 4096 } }, 60_000), m = p.manage!
  expect((await p.listModels()).map((x) => [x.id, x.contextWindow])).toEqual([['One', 4096], ['Two', 4096]])
  const say = async (model: string) => { const all = []; for await (const e of p.chat({ model, system: 'Be terse.', messages: [{ id: 'u', role: 'user', text: 'Say hello. /no_think', createdAt: 0 }], effort: 'default', contextWindow: 4096, maxOutputTokens: 30 }, AbortSignal.timeout(60_000))) all.push(e); return all }
  const said = await say('One')
  expect(said[0]).toMatchObject({ type: 'progress', what: 'loading' }); expect(said.some((e) => e.type === 'text')).toBe(true)
  const states = async () => (await m.list()).map((x) => x.state)
  expect(await states()).toEqual(['loaded', 'stored']); expect((await m.list())[0]!.memory).toBeGreaterThan(3e8)
  await say('Two'); expect(await states()).toEqual(['stored', 'loaded'])
  contexts.Two = 8192; expect((await p.listModels()).map((x) => x.contextWindow)).toEqual([4096, 8192]); expect(await states()).toEqual(['stored', 'stored'])
  // With itself as the one that guesses, every guess is right.
  drafts.Two = 'One'; await p.listModels(); expect((await say('Two')).some((e) => e.type === 'text')).toBe(true); expect(m.log!()).toMatch(/draft/i)
  drafts.Two = 'text'; await p.listModels(); expect((await say('Two')).some((e) => e.type === 'text')).toBe(true)
  const open = await m.access!(); expect(open.key).toBe('for-others')
  expect((await fetch(`${open.url}/models`, { headers: { authorization: `Bearer ${open.key}` } })).status).toBe(200)
  await m.unload!('Two'); await m.load!('Two', {}); await m.unload!('Two'); expect(await states()).toEqual(['stored', 'stored'])
  await m.remove!('Two'); expect((await m.list()).map((x) => x.id)).toEqual(['One']); expect(readdirSync(folder)).toEqual(['One.gguf'])
  expect(m.log!()).toContain('One')
  await registry.retain([]); expect(readdirSync(path.join(dir, 'notes'))).toEqual([])
  const bad = registry.get({ id: 'y', name: 'y', kind: 'llama-server', options: { run: 'start', program: process.env.LLAMA_SERVER, folder, args: '--no-such-option' } }, 60_000)
  await expect(bad.listModels()).rejects.toThrow('no-such-option')
}, 120_000)

/** Fetches two builds from GitHub, together about 50 MB. */
it.skipIf(!process.env.LLAMA_FETCH)('fetches llama.cpp, changes the kind, goes back, and deletes it', async () => {
  process.env.XDG_CACHE_HOME = dir; vi.resetModules()
  const l = await import('../src/core/llamaCpp'), signal = AbortSignal.timeout(100_000); let cleared = 0
  const get = (v: 'cpu' | 'vulkan') => l.getLlama(v, () => {}, signal, async () => { cleared++ })
  await get('cpu'); expect(await l.llamaInfo()).toMatchObject({ variant: 'cpu', own: true })
  await get('vulkan'); const now = await l.llamaInfo(); expect(now).toMatchObject({ variant: 'vulkan', before: expect.stringMatching(/^b\d+/) }); console.log(now)
  await l.backLlama(); expect(await l.llamaInfo()).toMatchObject({ variant: 'cpu' })
  await l.removeLlama(); expect((await l.llamaInfo()).fetched).toBeFalsy(); expect(cleared).toBe(2)
}, 120_000)
