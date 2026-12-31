import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { losses, refusal } from '../src/core/removal'

let base: string
beforeEach(() => { base = mkdtempSync(path.join(tmpdir(), 'hk-removal-')) })
afterEach(() => rmSync(base, { recursive: true, force: true }))
const make = (...p: string[]) => { const f = path.join(base, ...p); mkdirSync(f, { recursive: true }); return f }
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...a], { cwd, stdio: 'pipe' })

it('refuses folders that others need', async () => {
  const home = make('home'), shop = make('home/shop'), docs = make('home/shop/docs'), none = { keep: [home], others: [] }
  expect(await refusal(shop, none)).toBeUndefined()
  expect(await refusal(home, none)).toMatch(/need this folder/)
  expect(await refusal(base, none)).toMatch(/has to stay/)
  expect(await refusal('/', none)).toMatch(/whole disk/)
  expect(await refusal(shop, { keep: [], others: [docs] })).toMatch(/Another project is in it/)
  expect(await refusal(docs, { keep: [], others: [shop] })).toBeUndefined()
  expect(await refusal(make('home/shop-2'), { keep: [], others: [shop] })).toBeUndefined()
  // A link leads to the same folder.
  symlinkSync(home, path.join(base, 'link')); expect(await refusal(path.join(base, 'link'), none)).toMatch(/need this folder/)
  expect(await refusal(path.join(base, 'gone'), none)).toMatch(/not there/)
  expect(await refusal('shop', none)).toMatch(/not on this computer/)
})

it('tells what is saved nowhere else', async () => {
  const shop = make('shop'), far = make('far.git'), around = { keep: [], others: [] }
  writeFileSync(path.join(shop, 'a.txt'), 'abc'); expect(await losses(shop, around)).toMatchObject({ files: 1, bytes: 3, repos: 0, more: false, git: undefined })
  git(shop, 'init', '-q', '-b', 'main'); expect((await losses(shop, around)).git).toEqual({ changes: 1, commits: 0, stashes: 0, remote: false })
  git(shop, 'add', '-A'); git(shop, 'commit', '-qm', 'one'); expect((await losses(shop, around)).git).toMatchObject({ changes: 0, commits: 1, remote: false })
  git(far, 'init', '-q', '--bare'); git(shop, 'remote', 'add', 'origin', far); git(shop, 'push', '-q', 'origin', 'main'); expect((await losses(shop, around)).git).toMatchObject({ commits: 0, remote: true })
  // Also what is on another branch, or put aside.
  git(shop, 'switch', '-qc', 'idea'); git(shop, 'commit', '-qm', 'two', '--allow-empty'); git(shop, 'switch', '-q', 'main'); writeFileSync(path.join(shop, 'a.txt'), 'abcd'); git(shop, 'stash')
  expect((await losses(shop, around)).git).toEqual({ changes: 0, commits: 1, stashes: 1, remote: true })
  git(make('shop/part'), 'init', '-q'); expect((await losses(shop, around)).repos).toBe(1)
  rmSync(path.join(shop, '.git/HEAD')); expect((await losses(shop, around)).git).toBe('unknown')
})
