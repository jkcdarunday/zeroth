import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, startDisplay, stopDisplay, waitIdle } from './harness'

/** The real OpenCode with the scripted model: OPENCODE=<its program>. It needs no account. */
const { OPENCODE } = process.env
let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a?.page.screenshot({ path: '.artifacts/fail-agent.png' }).catch(() => {}); await a?.close(); await model.stop() })

it.skipIf(!OPENCODE)('works with OpenCode', async () => {
  a = await launch({ providers: [{ id: 'oc', name: 'OpenCode', kind: 'agent', options: { command: `${OPENCODE} acp` } }], defaultModel: { providerId: 'oc', model: 'default' }, defaultApprovalMode: 'auto' }, {}, undefined, [], (dir) => {
    const config = { $schema: 'https://opencode.ai/config.json', model: 'scripted/fake-model', autoupdate: false, permission: { bash: 'ask' }, provider: { scripted: { npm: '@ai-sdk/openai-compatible', name: 'Scripted', options: { baseURL: `${model.url}/v1`, apiKey: 'x' }, models: { 'fake-model': { name: 'Scripted', limit: { context: 50_000, output: 4000 } } } } } }
    writeFileSync(path.join(dir, 'opencode.json'), JSON.stringify(config))
    Object.assign(process.env, { OPENCODE_CONFIG: path.join(dir, 'opencode.json'), XDG_DATA_HOME: path.join(dir, 'xdg'), XDG_CONFIG_HOME: path.join(dir, 'xdgc'), XDG_STATE_HOME: path.join(dir, 'xdgs'), XDG_CACHE_HOME: path.join(dir, 'xdgk') })
  })
  const { page } = a
  page.setDefaultTimeout(40_000)
  let asked = 0
  // It asks for titles and the like as well, without tools.
  const reply = (body: any) => { if (!body.tools?.length) return 'Title'; asked++; return asked === 1 ? [{ tool: 'bash', args: { command: 'echo heron > nest.txt && cat nest.txt', description: 'Write a nest' } }] : 'The nest is written.' }
  model.script = Array.from({ length: 12 }, () => reply)
  await newThread(page); await send(page, 'Write a nest')
  await page.getByText(/echo heron/).first().waitFor(); await page.screenshot({ path: '.artifacts/tour/opencode-asks.png' })
  await page.getByRole('button', { name: 'Allow once' }).click()
  await page.getByText('The nest is written.').waitFor(); await waitIdle(page); await page.screenshot({ path: '.artifacts/tour/opencode.png' })
  expect(asked).toBe(2)
})
