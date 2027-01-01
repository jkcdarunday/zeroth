import { expect, it } from 'vitest'
import { siteRule } from '../src/core/hosts'
import { Stats, streaks } from '../src/core/stats'
import { readPasswordCsv, siteOf } from '../src/main/browserData'
import { addressOf } from '../src/renderer/src/address'
import { localCommand } from '../src/renderer/src/commands'
import { lookStyles, readTheme } from '../src/renderer/src/look'
import { vi } from 'vitest'

vi.mock('electron', () => ({ safeStorage: {} }))

it('takes only sound parts of a shared theme', () => {
  expect(readTheme('zeroth-theme:{"base":"light","accent":"#a4552d","background":"url(x)","contrast":900}')).toEqual({ base: 'light', accent: '#a4552d', background: undefined, text: undefined })
  expect(() => readTheme('{"accent":"red;}"}')).toThrow('not a theme')
  expect(() => readTheme('hello')).toThrow('not a theme')
  expect(lookStyles({}, 'dark')['--bg']).toBeUndefined()
  expect(lookStyles({ background: '#1a1b26' }, 'dark')['--line']).toContain('#1a1b26')
})
it('uses the strictest rule for a site', () => {
  const rules = { defaults: { browse: 'ask', download: 'ask', upload: 'block', tools: 'ask' } as const, sites: [{ host: '*.example.com', browse: 'allow' as const }, { host: 'bad.example.com', browse: 'block' as const, upload: 'allow' as const }] }
  expect(siteRule(rules, 'https://a.example.com', 'browse')).toBe('allow')
  expect(siteRule(rules, 'https://bad.example.com', 'browse')).toBe('block')
  expect(siteRule(rules, 'https://a.example.com', 'upload')).toBe('block')
  expect(siteRule(rules, 'https://other.org', 'browse')).toBe('ask')
})
it('counts days in a row', () => {
  const at = (d: string) => new Date(`${d}T10:00`).getTime(), s = new Stats({ days: {} }, () => {})
  for (const d of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06']) s.ran('x', 1000, at(d))
  s.used(10, 5, at('2026-12-07'))
  expect(streaks(s.get().days, at('2026-12-06'))).toEqual({ current: 2, best: 3 })
  expect(streaks(s.get().days, at('2026-12-07'))).toEqual({ current: 2, best: 3 })
  expect(streaks(s.get().days, at('2026-12-09')).current).toBe(0)
})
it('tells addresses from searches', () => {
  const search = 'https://s.example/?q=%s'
  for (const a of ['example.com', 'localhost:3000/x', 'http://x', '127.0.0.1:80', 'nas:8080']) expect(addressOf(a, search)).toBe(a)
  expect(addressOf('what is 1+1?', search)).toBe('https://s.example/?q=what%20is%201%2B1%3F')
  expect(addressOf('kestrel', search)).toBe('https://s.example/?q=kestrel')
})
it('reads exported passwords', () => {
  expect(readPasswordCsv('name,url,username,password,note\r\nA,https://a.example/login,ada,"p,""1",\r\nB,android://x,b,c,\r\n')).toEqual([{ origin: 'https://a.example', username: 'ada', password: 'p,"1' }])
  expect(() => readPasswordCsv('a,b\n1,2')).toThrow('no columns')
  expect(siteOf('.www.example.co.uk')).toBe('example.co.uk')
  expect(siteOf('127.0.0.1')).toBe('127.0.0.1')
})
it('knows its own commands', () => {
  expect(localCommand('/rename  My thread')).toEqual({ name: 'rename', rest: 'My thread' })
  expect(localCommand('/plan x')).toBeUndefined()
})
