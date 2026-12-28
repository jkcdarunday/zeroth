import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { installExtension, prune, shippedExtensions } from '../src/core/providers/install'
import { ProviderRegistry } from '../src/core/providers/registry'
import { builtinExtensions } from '../src/extensions'

let dir: string
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'hk-ext-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))

const code = (id: string, apiVersion = 1) => `
globalThis.loaded = [...(globalThis.loaded ?? []), '${id}']
export default { apiVersion: ${apiVersion}, id: '${id}', name: 'Echo', options: [{ key: 'word', label: 'Word', type: 'text', default: 'hi' }],
  create: (options) => ({ listModels: async () => [{ id: options.word }], async *chat() {}, dispose() { globalThis.loaded.push('disposed') } }) }`
async function install(name: string, manifest: object, source: string) {
  await mkdir(path.join(dir, name))
  await writeFile(path.join(dir, name, 'zeroth.json'), JSON.stringify({ name, version: '1.0.0', apiVersion: 1, main: 'index.mjs', ...manifest }))
  await writeFile(path.join(dir, name, 'index.mjs'), source)
}
const loaded = () => (globalThis as any).loaded ?? []

it('lists external extensions without running them until they are enabled', async () => {
  await install('echo', { id: 'echo' }, code('echo'))
  const off = new ProviderRegistry()
  await off.loadExternal(dir, [])
  expect(off.list()).toMatchObject([{ id: 'echo', enabled: false, source: 'external' }])
  expect(loaded()).toEqual([])
  expect(() => off.get({ id: 'a', name: 'a', kind: 'echo', options: {} }, 1)).toThrow('not enabled')

  const on = new ProviderRegistry()
  await on.loadExternal(dir, ['echo'])
  const config = { id: 'a', name: 'a', kind: 'echo', options: {} }
  const p = on.get(config, 1)
  expect(await p.listModels()).toEqual([{ id: 'hi' }])
  expect(on.get({ ...config }, 1)).toBe(p)
  expect(await on.get({ ...config, options: { word: 'yo' } }, 1).listModels()).toEqual([{ id: 'yo' }])
  await on.retain([])
  expect(loaded()).toEqual(['echo', 'disposed', 'disposed'])
})

it('reports broken extensions without affecting others', async () => {
  await install('future', { id: 'future' }, code('future', 99))
  await install('escape', { id: 'escape', main: '../x.mjs' }, '')
  await install('impostor', { id: 'ollama' }, code('ollama'))
  const r = new ProviderRegistry()
  for (const e of builtinExtensions) r.register(e)
  await r.loadExternal(dir, ['future', 'escape', 'ollama'])
  const info = Object.fromEntries(r.list().map((x) => [x.id, x]))
  expect(info.future!.error).toContain('extension API 99')
  expect(info.escape!.error).toContain('outside')
  expect(info.ollama!.source).toBe('builtin')
})

it('installs an extension that comes along, and keeps the old one when that fails', async () => {
  const from = path.join(dir, 'shipped'), to = path.join(dir, 'own')
  await mkdir(path.join(from, 'echo'), { recursive: true })
  await writeFile(path.join(from, 'echo', 'zeroth.json'), JSON.stringify({ id: 'echo', name: 'Echo', version: '1.0.0', apiVersion: 1, main: 'index.mjs', size: '1 KB' }))
  await writeFile(path.join(from, 'echo', 'index.mjs'), code('echo'))
  expect(await shippedExtensions(from)).toEqual([{ id: 'echo', name: 'Echo', size: '1 KB', description: undefined, runs: true }])
  await installExtension(from, to, 'echo')
  const r = new ProviderRegistry()
  await r.loadExternal(to, []); expect(r.list()).toMatchObject([{ id: 'echo', enabled: false }])
  await r.loadExternal(to, ['echo']); expect(r.list()).toMatchObject([{ id: 'echo', enabled: true }])
  await writeFile(path.join(from, 'echo', 'package-lock.json'), 'broken')
  await expect(installExtension(from, to, 'echo')).rejects.toThrow('npm')
  expect((await readdir(to))).toEqual(['echo'])
  await r.forget('echo'); expect(r.list()).toEqual([])

  const pre = path.join(dir, 'm', 'a', 'prebuilds')
  for (const p of ['linux-x64', 'linux-arm64', 'win32-x64', 'ios-arm64-simulator', 'shared']) await mkdir(path.join(pre, p), { recursive: true })
  await prune(path.join(dir, 'm'), 'linux-x64')
  expect((await readdir(pre)).sort()).toEqual(['linux-x64', 'shared'])
})
