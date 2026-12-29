import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { DEFAULTS } from '../src/core/defaults'
import { fileOf } from '../src/core/engine'
import { Store } from '../src/core/store'
import { contextOf } from '../src/shared/context'

const ref = { providerId: 'p', model: 'm' }
it('uses what the server offers, unless the user wants less', () => {
  expect(contextOf(ref, { contextWindow: 262_144 }, DEFAULTS)).toBe(262_144)
  expect(contextOf(ref, { contextWindow: 262_144 }, { ...DEFAULTS, contextLimit: 50_000 })).toBe(50_000)
  expect(contextOf(ref, { contextWindow: 262_144, usualContext: 32_768 }, DEFAULTS)).toBe(32_768)
  expect(contextOf(ref, { contextWindow: 262_144, usualContext: 32_768 }, { ...DEFAULTS, contextLimit: 50_000, modelSettings: { 'p/m': { contextWindow: 200_000 } } })).toBe(200_000)
})
it('drops the limit that every old file had, and keeps one that was chosen', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hk-context-'))
  const read = async (kept: object) => { await writeFile(path.join(dir, 'settings.json'), JSON.stringify(kept)); return (await new Store(dir).loadSettings(DEFAULTS)).contextLimit }
  expect(await read({ maxContext: 131_072 })).toBe(0); expect(await read({ maxContext: 60_000 })).toBe(60_000); expect(await read({ maxContext: 60_000, contextLimit: 0 })).toBe(0)
  await rm(dir, { recursive: true })
})
it('names the file of a call that is still being written', () => {
  expect(fileOf('write_file', '{"path":"a \\"b\\".txt","content":"x')).toBe('a "b".txt'); expect(fileOf('write_file', '{"path":"inde')).toBeUndefined()
  expect(fileOf('shell', '{"path":"x"}')).toBeUndefined(); expect(fileOf('use_tool', '{"name":"edit_file","arguments":{"path":"c.ts"')).toBe('c.ts')
})
