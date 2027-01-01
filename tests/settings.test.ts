import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { DEFAULTS, unknownSettings, withDefaults } from '../src/core/defaults'
import { measure } from '../src/core/storage'
import { Store } from '../src/core/store'
import { styleText } from '../src/core/style'
import { Takes } from '../src/core/takes'
import { Worktrees } from '../src/core/worktrees'
import { check } from '../src/renderer/src/checkSettings'
import { PAGES, FIND } from '../src/renderer/src/settingsIndex'
import { SHORTCUTS, actionFor, clash, comboOf, combosOf } from '../src/renderer/src/shortcuts'
import { pieces, smarten } from '../src/renderer/src/typing'
import { cover, redact } from '../src/shared/secrets'
import type { Thread } from '../src/shared/types'

let dir: string
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'hk-set-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))

it('fills in what a settings file leaves out, and names what it does not know', () => {
  const s = withDefaults({ copies: { fetch: true } as never, theme: 'light' })
  expect(s.copies).toEqual({ ...DEFAULTS.copies, fetch: true })
  expect(s.theme).toBe('light')
  expect(unknownSettings({ theme: 'light', them: 'x', copies: { fetsch: true }, defaultModel: {}, speechServer: { language: 'de' }, projects: { '/a': {} } })).toEqual(['them', 'copies.fetsch'])
  expect(unknownSettings(DEFAULTS)).toEqual([])
  expect(check(DEFAULTS)).toBeUndefined()
  expect(check({ ...DEFAULTS, commandHosts: ['https://x.org'] })).toContain('not a host name')
})
it('packs quiet threads and reads them back', async () => {
  const store = new Store(dir), t = { id: 'abc', title: 'Kestrel', messages: [] } as unknown as Thread
  store.saveThread(t)
  await store.flush()
  await store.pack('abc')
  expect(await readdir(path.join(dir, 'threads'))).toEqual(['abc.json.gz'])
  expect(await new Store(dir).loadThreads()).toEqual([t])
  store.saveThread({ ...t, title: 'New' })
  await store.flush()
  await new Promise((r) => setTimeout(r, 50))
  expect(await readdir(path.join(dir, 'threads'))).toEqual(['abc.json'])
  await store.pack('abc')
  await store.deleteThread('abc')
  expect(await readdir(path.join(dir, 'threads'))).toEqual([])
})
it('keeps what was said, also when it could not be read', async () => {
  const takes = new Takes(path.join(dir, 'voice')), wav = Buffer.from('RIFF')
  expect(await takes.run(wav, false, async () => 'gone')).toBe('gone')
  expect(await takes.list()).toEqual([])
  await expect(takes.run(wav, true, async () => { throw new Error('server away') })).rejects.toThrow('server away')
  const [first] = await takes.list()
  expect(first!.error).toBe('server away')
  expect(await takes.again(first!.id, async (b) => `${b}!`)).toBe('RIFF!')
  expect(await takes.list()).toMatchObject([{ text: 'RIFF!' }])
  for (let i = 0; i < 22; i++) await takes.run(wav, true, async () => `take ${i}`)
  expect((await takes.list()).length).toBe(20)
  expect((await readdir(path.join(dir, 'voice'))).length).toBe(21)
  await expect(takes.sound('../../etc/passwd')).rejects.toThrow('no such')
  await takes.forget('all')
  expect(await readdir(path.join(dir, 'voice'))).toEqual(['index.json'])
})
it('starts a copy from the newer remote state, in the folder of the user', async () => {
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e.x', ...a], { cwd, encoding: 'utf8' }).trim()
  const there = path.join(dir, 'there'), here = path.join(dir, 'here'), folder = path.join(dir, 'copies')
  await mkdir(there)
  git(there, 'init', '-q', '-b', 'main'); git(there, 'commit', '-q', '--allow-empty', '-m', 'one')
  git(dir, 'clone', '-q', there, here)
  git(there, 'commit', '-q', '--allow-empty', '-m', 'two')
  const copies = (fetch: boolean) => new Worktrees(path.join(dir, 'usual'), () => ({ folder, fetch }))
  const old = await copies(false).create('aaaaaaaa', here, { withChanges: false })
  expect(git(old.workspace, 'log', '--format=%s')).toBe('one')
  expect(old.workspace.startsWith(folder)).toBe(true)
  const fresh = await copies(true).create('bbbbbbbb', here, { withChanges: false })
  expect(git(fresh.workspace, 'log', '--format=%s')).toBe('two\none')
  // Own commits are not thrown away for those of others.
  git(here, 'commit', '-q', '--allow-empty', '-m', 'mine')
  expect(git((await copies(true).create('cccccccc', here, { withChanges: false })).workspace, 'log', '-1', '--format=%s')).toBe('mine')
})
it('adds up what is on disk', async () => {
  await mkdir(path.join(dir, 'threads')); await mkdir(path.join(dir, 'voice'))
  await writeFile(path.join(dir, 'threads', 'a.json'), 'x'.repeat(100)); await writeFile(path.join(dir, 'voice', 'a.wav'), 'x'.repeat(50)); await writeFile(path.join(dir, 'odd'), 'x')
  const info = await measure(dir, [{ name: 'Outside', path: path.join(tmpdir(), 'hk-not-there'), kind: 'copies' }], [{ id: 'a' } as Thread], () => false)
  expect(info).toMatchObject({ total: 151, kinds: { chats: 100, recordings: 50, other: 1 }, threads: [{ id: 'a', size: 100 }], copies: [] })
  expect(info.folders).toHaveLength(1)
})
it('says how to talk only when something was chosen', () => {
  expect(styleText(DEFAULTS)).toBe('')
  const text = styleText({ verbosity: 'low', style: { ...DEFAULTS.style, tone: 'candid', emoji: 'less', writing: 'Short sentences.', useWriting: true } })
  expect(text).toContain('Use no emoji'); expect(text).toContain('few sentences'); expect(text).toContain('Short sentences.')
})
it('knows several keys for one action and no two actions for one key', () => {
  expect(clash({})).toBeUndefined()
  expect(clash({ new: 'Ctrl+K' })).toMatchObject({ keys: 'Ctrl+K' })
  expect(combosOf('new', {})).toEqual(['Ctrl+N', 'Ctrl+Shift+O'])
  expect(actionFor('Ctrl+Shift+O', {})).toBe('new')
  expect(actionFor('Ctrl+N', { new: '' })).toBeUndefined()
  const press = (key: string, code: string, m: object) => comboOf({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...m })
  expect(press('}', 'BracketRight', { ctrlKey: true, shiftKey: true })).toBe('Ctrl+Shift+]')
  expect(press('d', 'KeyD', { ctrlKey: true })).toBe('Ctrl+D')
  expect(press('A', 'KeyA', { shiftKey: true })).toBeUndefined()
  for (const [name, keys] of Object.values(SHORTCUTS)) for (const k of keys.split(' ').filter(Boolean)) expect(k, name).toMatch(/^(?:(?:Ctrl|Alt|Shift)\+)+\S+$|^F\d+$/)
  for (const p of Object.keys(FIND)) expect(Object.keys(PAGES)).toContain(p)
})
it('puts proper signs while typing, but not in code', () => {
  const type = (t: string) => smarten(t, t.length)?.text
  expect(type('so "')).toBe('so “'); expect(type('so “x"')).toBe('so “x”'); expect(type("don'")).toBe('don’'); expect(type('wait...')).toBe('wait…'); expect(type('one--')).toBe('one—')
  for (const t of ['run --', '`a"', '```\nb"', '/goal "', 'plain']) expect(type(t)).toBeUndefined()
  const text = '/plan see @src/a.ts and `x` **now**\n> quote\n```js\n@no\n```'
  expect(pieces(text).map((p) => p.text).join('')).toBe(text)
  expect(pieces(text).filter((p) => p.kind).map((p) => [p.kind, p.text])).toEqual([['mark', '/plan'], ['mark', '@src/a.ts'], ['code', '`x`'], ['strong', '**now**'], ['quote', '> quote'], ['code', '```js\n@no\n```']])
  expect(pieces('a /b').some((p) => p.kind)).toBe(false)
})
it('covers secrets on the screen and leaves paths and commits readable', () => {
  expect(cover('key sk-abcdefghijklmnop1234 ok')).toBe('key •••••••• ok')
  expect(cover('PASSWORD=hunter22 next')).not.toContain('hunter22')
  expect(cover('"apiKey": "abcd1234"')).toBe('"apiKey": "••••••••"')
  const fine = 'src/renderer/src/components/deeply/nested/SomeVeryLongFileName.tsx at 0123456789abcdef0123456789abcdef01234567, token count: ok'
  expect(cover(fine.replace(', token count: ok', ''))).toBe(fine.replace(', token count: ok', ''))
  expect(redact('token: abcdefgh')).toBe('[removed]')
  expect(cover('Ask ada.l@example.org at 192.168.1.20:80 or fe80::1a2b:3c4d')).toBe('Ask •••@••• at •.•.•.•:80 or •:•:•')
  expect(cover('call +49 30 1234567, (555) 123-4567 or 555-123-4567')).toBe('call ••• ••••, ••• •••• or ••• ••••')
  const plain = 'git@github.com:me/it.git icon@2x.png react@19.2.1 at 12:30:45 on 2027-01-01, 127.0.0.1:8084, build 20270101, 1.2.3, a::b, 10:20, 1,234,567'
  expect(cover(plain)).toBe(plain)
})
