import { expect, it } from 'vitest'
import { Circles, stuckAt } from '../src/core/circles'

const ok = { text: 'same' }
it('tells a model that repeats steps, then stops it', () => {
  const c = new Circles(), go = (name: string, args: unknown = {}, r: object = ok, ms = 10) => c.call(name, args, r as typeof ok, ms)
  expect([go('a'), go('a')]).toEqual([{}, {}]); expect(go('a').tell).toMatch(/3 times in a row/); expect(go('a').tell).toBeTruthy()
  expect(go('a').stop).toBe('it called a 5 times in a row with the same result')
  c.fresh(); expect(go('a')).toEqual({})
  // Two steps in turn, such as an edit and its opposite.
  c.fresh(); const all = Array.from({ length: 10 }, (_, i) => go(i % 2 ? 'edit' : 'test', { i: i % 2 }))
  expect(all.findIndex((x) => x.tell)).toBe(5); expect(all[9]!.stop).toContain('the same 2 steps 5 times (test, edit)')
  // Other results mean progress, other pictures too, and long calls are waiting for something.
  c.fresh(); for (let i = 0; i < 20; i++) expect(go('test', {}, { text: `${i} left` })).toEqual({})
  for (let i = 0; i < 20; i++) expect(go('look', {}, { text: 'seen', images: [{ mime: 'image/png', base64: `${i}` }] })).toEqual({})
  for (let i = 0; i < 20; i++) expect(go('wait', {}, ok, 6000)).toEqual({})
  // Different calls that all fail.
  c.fresh(); const bad = Array.from({ length: 10 }, (_, i) => go('edit', { i }, { text: `not found ${i}`, isError: true }))
  expect(bad.map((x) => (x.stop ? 'stop' : x.tell ? 'tell' : ''))).toEqual(['', '', '', 'tell', '', 'tell', '', 'tell', '', 'stop'])
})

it('sees when a text is stuck in the same words, and leaves ordinary ones alone', () => {
  const start = 'Let me look at the file first. ', piece = 'Wait, I should check the import again. ', at = stuckAt(start + piece.repeat(60))!
  expect((start + piece.repeat(60)).slice(0, at).length).toBeLessThan(start.length + piece.length * 2 + 1); expect(at).toBeGreaterThanOrEqual(start.length)
  expect(stuckAt(start + piece.repeat(5))).toBeUndefined()
  expect(stuckAt(`${'-'.repeat(3000)}\n`)).toBeUndefined(); expect(stuckAt(`a${' '.repeat(5000)}`)).toBeUndefined()
  expect(stuckAt(Array.from({ length: 200 }, (_, i) => `| ${i} | row | yes |`).join('\n'))).toBeUndefined()
  expect(stuckAt(Array.from({ length: 200 }, (_, i) => `<li>${(i * 7919) % 1000}</li>`).join('\n'))).toBeUndefined()
  expect(stuckAt('ha'.repeat(1500))).toBeDefined()
})
