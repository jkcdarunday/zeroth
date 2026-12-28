import { expect, it } from 'vitest'
import { Memories, redact } from '../src/core/memories'
import type { Memory, Thread } from '../src/shared/types'

const thread = (over: Partial<Thread> = {}) => ({ id: 't1', title: 'T', project: '/p', workspace: '/p', createdAt: 0, updatedAt: 1, messages: [{ id: 'a', role: 'user', text: 'use pnpm', createdAt: 0 }, { id: 'b', role: 'user', text: 'my token is hunter2hunter2', createdAt: 0 }], ...over }) as unknown as Thread
const make = (reply: string, threads: Thread[], o: { busy?: boolean; list?: Memory[] } = {}) => {
  const asked: string[] = [], saved: Memory[][] = []
  const m = new Memories(o.list ?? [], { threads: () => threads, busy: () => !!o.busy, on: () => true, ask: async (_i, _s, p) => { asked.push(p); return reply }, mark: (t) => { t.remembered = Date.now() }, save: (l) => saved.push(l) })
  return { m, asked, saved }
}

it('leaves out what looks like a secret', () => {
  expect(redact('key sk-abcdefghijklmnop1234 and password: hunter2 end')).toBe('key [removed] and [removed] end')
  expect(redact('run pnpm test in packages/core')).toBe('run pnpm test in packages/core')
})
it('makes notes once from a quiet thread, and tells later threads of the same project', async () => {
  const t = thread(), { m, asked } = make('- Uses pnpm, never npm\n- always: Answer in short sentences\n- Uses pnpm, never npm\nchatter', [t])
  await m.tick(10 * 60_000)
  expect(asked).toHaveLength(0)
  await m.tick(30 * 60_000)
  expect(asked[0]).toContain('use pnpm')
  expect(asked[0]).not.toContain('hunter2')
  await m.tick(31 * 60_000)
  expect(asked).toHaveLength(1)
  expect(m.all().map((x) => [x.text, x.project])).toEqual([['Uses pnpm, never npm', '/p'], ['Answer in short sentences', undefined]])
  expect(m.context(thread({ id: 'x' }))).toContain('- Uses pnpm')
  const other = m.context(thread({ id: 'y', project: '/q' }))!
  expect(other).not.toContain('pnpm')
  expect(other).toContain('short sentences')
})
it('waits while an agent works, and leaves alone threads that want none', async () => {
  const busy = make('- x', [thread()], { busy: true }), off = make('- x', [thread({ memories: 'off' })])
  await busy.m.tick(30 * 60_000); await off.m.tick(30 * 60_000)
  expect([...busy.asked, ...off.asked]).toHaveLength(0)
})
it('changes and removes notes', () => {
  const { m } = make('', [])
  m.change({ add: { text: 'one', project: '/p' } }); m.change({ add: { text: 'two' } })
  m.change({ edit: { id: m.all()[0]!.id, text: 'three' } }); m.change({ remove: m.all()[1]!.id })
  expect(m.all().map((x) => x.text)).toEqual(['three'])
  m.change({ clear: true })
  expect(m.context(thread())).toBeUndefined()
})
