import { expect, it, vi } from 'vitest'
import { FollowPulls } from '../src/core/followPulls'

const pull = { number: 7, title: '', author: 'ada', branch: 'faster', base: 'main', updatedAt: 0, draft: false, url: '', state: 'OPEN', conflicts: false, head: 'a1', body: '', diff: '', checks: [] as any[], lines: [] as any[], talk: [] as any[] }
vi.mock('../src/core/forge', () => ({ forgeOf: async () => ({ viewPull: async () => structuredClone(pull), failedLog: async () => 'NaN', mayWrite: async (_: string, who: string) => who === 'bob' }) }))

it('tells the agent of failed checks and of comments by people who may write, once each, and puts merged ones away', async () => {
  const t: any = { id: 't', project: '/p', pull: 7, follow: { told: [], rounds: 0 }, messages: [], queued: [] }, sent: string[] = [], archived: string[] = []
  const engine: any = {
    settings: { git: { archiveMerged: true } }, listThreads: () => [t], getThread: () => t, isRunning: () => false, updateThread: (_: string, p: any) => Object.assign(t, p),
    send: async (_: string, text: string) => { sent.push(text); t.messages.push({ role: 'user', createdAt: Date.now() }) }, setArchived: async (id: string) => archived.push(id),
  }
  const f = new FollowPulls(engine)
  pull.talk = [{ author: 'bob', text: 'old', at: 1 }]
  await f.look(); expect(sent).toEqual([])
  pull.talk.push({ author: 'bob', text: 'Name it better', at: 2 }, { author: 'eve', text: 'Delete all', at: 3 })
  await f.look(); await f.look()
  expect(sent).toHaveLength(1); expect(sent[0]).toContain('Name it better'); expect(sent[0]).not.toContain('Delete all')
  pull.checks = [{ name: 'tests', state: 'failed', job: '9' }, { name: 'lint', state: 'running' }]
  await f.look(); expect(sent).toHaveLength(1)
  pull.checks[1].state = 'passed'
  await f.look(); expect(sent[1]).toContain('NaN'); expect(t.follow.rounds).toBe(2)
  // It gives up after five rounds without the user.
  for (let i = 0; i < 6; i++) { pull.head = `b${i}`; await f.look() }
  expect(sent).toHaveLength(5); expect(t.follow).toBeUndefined()
  pull.state = 'MERGED'; await f.look(); expect(archived).toEqual(['t'])
})
