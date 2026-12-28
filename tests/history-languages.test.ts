import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Languages } from '../src/core/languages'
import { ComputerHistory, dayOf } from '../src/main/computerHistory'
import { setWords, tr } from '../src/renderer/src/i18n/words'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'hk-hist-')) })
afterEach(() => { setWords(undefined); rmSync(dir, { recursive: true, force: true }) })

it('notes windows only while it is wanted, and leaves private ones out', async () => {
  const settings = { on: false, days: 2, exclude: ['Signal', ''], pictures: false, sumUp: false }
  let front = { id: '1', app: 'gedit', title: 'plan.txt' } as any, idle = 0
  const file = path.join(dir, 'h.json')
  const h = new ComputerHistory(file, { settings: () => settings, idle: () => idle, desktop: { active: async () => front.id, windows: async () => [front] } as any })
  const t = new Date('2026-03-04T10:00:00').getTime()
  await h.tick(t); expect(h.all()).toEqual([])
  settings.on = true
  await h.tick(t); await h.tick(t + 10_000)
  expect(h.all()).toMatchObject([{ app: 'gedit', title: 'plan.txt', from: t, to: t + 10_000 }])
  for (const w of [{ app: 'chromium', title: 'Bank - Chromium (Incognito)' }, { app: 'keepassxc', title: 'x' }, { app: 'signal', title: 'Ada' }, { app: 'zeroth', title: 'h', own: true }]) { front = { id: '2', ...w }; await h.tick(t + 20_000) }
  front = { id: '3', app: 'gimp', title: 'a.png' }
  idle = 500; await h.tick(t + 20_000); idle = 0
  h.paused = true; await h.tick(t + 20_000); h.paused = false
  expect(h.all()).toHaveLength(1)
  await h.tick(t + 86_400_000)
  let asked = 0
  const ctx = { remembered: () => false, approve: async () => { asked++ } } as any
  expect((await h.tool.run({ query: 'gimp' }, ctx)).text).toContain('2026-03-05 10:00-10:00 gimp: a.png')
  expect((await h.tool.run({ day: '2026-03-04' }, ctx)).text).toContain('gedit: plan.txt')
  expect(asked).toBe(2)
  h.forget({ day: dayOf(t) }); expect(h.all().map((e) => e.app)).toEqual(['gimp'])
  settings.on = false
  await h.tick(t + 5 * 86_400_000); expect(h.all()).toEqual([])
  await h.stop(); expect(readFileSync(file, 'utf8')).toBe('[]')
})

it('puts texts into another language, with gaps, and leaves the rest alone', () => {
  setWords({ Save: 'Sichern', 'Close the tab of {0}': 'Tab {0} schließen', 'Go on': 'Weiter' })
  expect(tr(' Save ')).toBe(' Sichern ')
  expect(tr('Close the tab of Go on')).toBe('Tab Go on schließen')
  expect(tr('constructor')).toBe('constructor')
  expect(tr('Unknown')).toBe('Unknown')
  setWords(undefined); expect(tr('Save')).toBe('Save')
})

it('has a model translate, drops lines that lost their gaps, and goes on later', async () => {
  const l = new Languages(dir)
  await expect(l.make('../x', 'X', async () => '', () => {})).rejects.toThrow('not a language code')
  let calls = 0
  const some = await l.make('fr', 'French', async (_, p) => { calls++; return calls === 1 ? p.split('\n').map((x) => x.replace(/^(\d+)\. /, '$1. fr ')).join('\n') : 'no numbers' }, () => {})
  expect(some).toBeGreaterThan(50)
  const first = calls
  const words = (await l.read('fr'))!
  const gap = Object.keys(words).length
  await l.make('fr', 'French', async (_, p) => { calls++; expect(p).not.toContain(`. ${Object.keys(words)[0]}\n`); return p.split('\n').map((x) => x.replace(/^(\d+)\. /, '$1. fr ').replace(/\{\d\}/g, '')).join('\n') }, () => {})
  const now = (await l.read('fr'))!
  expect(calls).toBeGreaterThan(first); expect(Object.keys(now).length).toBeGreaterThan(gap)
  for (const [k, v] of Object.entries(now)) expect((v.match(/\{\d\}/g) ?? []).length).toBe((k.match(/\{\d\}/g) ?? []).length)
  expect(await l.list()).toEqual(['fr'])
})
