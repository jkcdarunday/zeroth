import { expect, it, vi } from 'vitest'
import { MergeLater } from '../src/core/mergeLater'

const pull = { state: 'OPEN', head: 'a1', checks: [{ state: 'failed' }] as { state: string }[] }, merged: string[] = []
let refuse = false
vi.mock('../src/core/forge', () => ({ forgeOf: async () => ({ viewPull: async () => structuredClone(pull), mergePull: async (_: string, n: number, how: string, head: string) => { if (refuse) throw new Error('A review is missing'); merged.push(`${n} ${how} ${head}`) } }) }))

it('merges only once every check has passed, and only what was looked at', async () => {
  const m = new MergeLater([], () => {})
  m.set('/p', 7, { method: 'squash', head: 'a1' })
  await m.look(); await m.look(); pull.checks = []; await m.look(); await m.look()
  pull.checks = [{ state: 'passed' }, { state: 'running' }]; await m.look(); await m.look(); expect(merged).toEqual([])
  // Another check begins after the first ones have passed.
  pull.checks = [{ state: 'passed' }]; await m.look(); pull.checks.push({ state: 'passed' }); await m.look(); expect(merged).toEqual([])
  refuse = true; await m.look(); expect(m.get('/p', 7)?.trouble).toBe('A review is missing')
  refuse = false; await m.look(); expect(merged).toEqual(['7 squash a1']); expect(m.get('/p', 7)).toBeUndefined()
  m.set('/p', 7, { method: 'merge', head: 'a1' }); pull.head = 'b2'; await m.look(); await m.look(); expect(merged).toHaveLength(1); expect(m.get('/p', 7)).toBeUndefined()
})
