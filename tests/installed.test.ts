import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Installed, versionIn } from '../src/main/installed'

/** An archive as Electron packs them: sizes, a list of files, then the files. */
const archive = (version: string, before = 'x'.repeat(9)) => {
  const body = JSON.stringify({ name: 'zeroth', version }), list = Buffer.from(JSON.stringify({ files: { a: { size: before.length, offset: '0' }, 'package.json': { size: body.length, offset: String(before.length) } } }))
  const padded = Math.ceil(list.length / 4) * 4, head = Buffer.alloc(16 + padded)
  head.writeUInt32LE(4, 0); head.writeUInt32LE(padded + 8, 4); head.writeUInt32LE(padded + 4, 8); head.writeUInt32LE(list.length, 12); list.copy(head, 16)
  return Buffer.concat([head, Buffer.from(before + body)])
}
let dir: string, file: string, told: number, started: number, working = { threads: 0, programs: 0 }, unwatched = true
// A package manager writes beside it, then renames.
const put = async (data: Buffer) => { await writeFile(`${file}.new`, data); await rename(`${file}.new`, file) }
const make = async () => { const i = new Installed({ file, version: '1.0.0', fs, found: () => { told++ }, working: () => working, unwatched: () => unwatched, restart: () => { started++ } }); await i.start(1e9); return i }
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'hk-installed-')); file = path.join(dir, 'app.asar'); told = started = 0; working = { threads: 0, programs: 0 }; unwatched = true; await put(archive('1.0.0')) })
afterEach(() => rm(dir, { recursive: true }))

it('notices another version once it is all there, and says so once', async () => {
  const i = await make(); await i.look(); await i.look(); expect(told).toBe(0)
  await put(archive('1.1.0', 'longer before it')); await i.look(); expect(i.info().version).toBeUndefined()
  await i.look(); await i.look(); expect(i.info().version).toBe('1.1.0'); expect(told).toBe(1)
  await put(archive('1.0.0')); await i.look(); await i.look(); expect(i.info().version).toBeUndefined()
})
it('says nothing of the same version, a broken archive or none', async () => {
  const i = await make()
  for (const data of [archive('1.0.0', 'other'), Buffer.from('short'), archive('1.1.0').subarray(0, 60)]) { await put(data); await i.look(); await i.look() }
  await rm(file); await i.look(); await i.look()
  expect(told).toBe(0); await put(archive('2.0.0')); expect(await versionIn(file, fs)).toBe('2.0.0')
})
it('restarts when all is done and nobody is busy in the window, unless told not to', async () => {
  const i = await make(), rest = (n: number) => { for (let k = 0; k < n; k++) i.rest() }
  rest(9); expect(started).toBe(0)
  working = { threads: 1, programs: 0 }; i.restart('idle'); rest(9); expect(started).toBe(0)
  working = { threads: 0, programs: 1 }; rest(2); working = { threads: 1, programs: 1 }; rest(1); working = { threads: 0, programs: 1 }; unwatched = false; rest(9); expect(started).toBe(0)
  unwatched = true; i.restart('never'); rest(9); expect(started).toBe(0)
  i.restart('idle'); rest(9); expect(started).toBe(1)
})
