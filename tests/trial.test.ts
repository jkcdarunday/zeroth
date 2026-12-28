import type { CoordinateSpace } from '../src/shared/types'
import { expect, it } from 'vitest'
import type { StreamEvent } from '../src/extension-api'
import { jobs, squares, tryModel, type Turn } from '../src/core/trial'
import type { Trial } from '../src/shared/models'

type Reply = string | { tool: string; args: Record<string, unknown> } | Error
const ref = { providerId: 'p', model: 'm' }, read = { tool: 'read_file', args: { path: 'src/jobs.ts' } }
const reports = jobs().split('\n').findIndex((l) => l.includes('archiveReports')), lines = jobs().split('\n').slice(reports, reports + 7), old = lines.join('\n')
const edit = { tool: 'edit_file', args: { path: './src/jobs.ts', old_text: old, new_text: old.replace('5000', '8000') } }
async function go(script: Reply[], o: { vision?: boolean; space?: CoordinateSpace } = {}, stop = new AbortController()) {
  const seen: Trial[] = [], asked: any[] = []
  const turn: Turn = async function* (_, req): AsyncGenerator<StreamEvent> {
    asked.push(structuredClone(req)); const r = script.shift() ?? 'Hm.'
    if (r instanceof Error) throw r
    if (typeof r === 'string') yield { type: 'text', delta: r }; else yield { type: 'tool_call', call: { id: `c${asked.length}`, name: r.tool, args: r.args } }
    yield { type: 'usage', promptTokens: 3000, outputTokens: 40, outputPerSecond: 33 }; yield { type: 'finish', reason: 'stop' }
  }
  const trial = await tryModel(turn, ref, { space: 'pixel', ...o }, (t) => seen.push(t), stop.signal)
  return { trial, seen, asked, states: trial.steps.map((s) => [s.state, s.why].filter(Boolean).join(' ')) }
}

it('tells good models from clumsy and chatty ones', async () => {
  const good = await go([read, edit, 'archiveRefunds waits 12,500 ms.', { tool: 'click', args: { x: 471, y: 130 } }])
  expect(good.states).toEqual(['good', 'good', 'good', 'good']); expect(good.trial).toMatchObject({ verdict: 'good', speed: 33, running: false })
  // Only ever appended to, so that the server keeps what it has read.
  expect(good.asked[2].messages.slice(0, good.asked[1].messages.length)).toEqual(good.asked[1].messages); expect(good.asked[3].messages[0].images[0].mime).toBe('image/png')

  const vague = { tool: 'edit_file', args: { path: 'src/jobs.ts', old_text: 'timeout: 5000', new_text: 'timeout: 8000' } }
  const fair = await go([read, vague, edit, 'It is 12500.', { tool: 'click', args: { x: 750, y: 250 } }]); expect(fair.states).toEqual(['good', 'fair tries', 'good', 'fair grid']); expect(fair.trial.verdict).toBe('fair')
  expect((await go([read, edit, '12500', { tool: 'click', args: { x: 750, y: 250 } }], { space: 'norm1000' })).states[3]).toBe('good')
  const all = await go([read, { tool: 'edit_file', args: { ...vague.args, replace_all: true } }, 'Refunds: 12500'], { vision: false }); expect(all.states).toEqual(['good', 'bad misplaced', 'good', 'skipped blind']); expect(all.trial.verdict).toBe('weak')
  const chatty = await go(['You could open the file and look for it.', new Error('no pictures here')]); expect(chatty.states).toEqual(['bad talked', 'skipped talked', 'skipped', 'skipped blind']); expect(chatty.trial.verdict).toBe('chat')
  expect((await go(Array(8).fill(read), { vision: false })).states).toEqual(['good', 'bad talked', 'bad endless', 'skipped blind'])
  const gone = await go([new Error('The server is away.')]); expect(gone.trial).toMatchObject({ error: 'The server is away.', running: false }); expect(gone.trial.verdict).toBeUndefined()
})
it('counts in a square of 1000 when told to', async () => {
  expect((await go([read, edit, '12500', { tool: 'click', args: { x: 480, y: 120 } }], { space: 'square' })).states[3]).toBe('good')
})
it('makes a real picture', () => { const b = Buffer.from(squares(640, 480), 'base64'); expect([b.readUInt32BE(16), b.readUInt32BE(20)]).toEqual([640, 480]); expect(b.length).toBeLessThan(20_000) })
