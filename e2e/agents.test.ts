import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-agents.png' }); await a?.close(); model.stop() })

it('works by an agent file, runs a workflow with a board, and schedules a task', async () => {
  model = new FakeModel(); await model.start()
  a = await launch(model.settings(), { '.agents/agents/tester.md': '---\nname: tester\ndescription: Writes tests\ntools: Read, Bash\n---\nYou write tests.\n', 'AGENTS.md': 'Be brief.\n@more.md\n', 'more.md': 'Use tabs.\n' })
  const { page } = a
  await newThread(page)
  model.script = [
    [{ tool: 'run_workflow', args: { script: "phase('Look'); const all = await parallel(['one', 'two'].map((n) => () => agent('Look at ' + n, { role: 'research', label: n }))); log('both looked'); return all" } }],
    [{ tool: 'board', args: { text: 'I take the first half', to: 'main' } }], 'Looked, all fine.', 'Looked, all fine.', 'Looked, all fine.',
  ]
  await send(page, 'look at both')
  await page.getByText('Looked, all fine.').first().waitFor(); await waitIdle(page)
  await send(page, '/board')
  await page.locator('.board').getByText('I take the first half').waitFor()
  snap('board')
  await page.getByRole('tab', { name: /Members/ }).click()
  await page.locator('.board .member').nth(1).waitFor()
  await send(page, '/agent tester')
  await page.getByText('now works as "tester"').waitFor()
  model.script = ['Fine.']
  await send(page, 'hello')
  await page.getByText('Fine.', { exact: true }).waitFor(); await waitIdle(page)
  const last = model.requests.at(-1)
  expect(last.messages[0].content).toContain('You write tests.')
  expect(last.messages[0].content).toContain('Use tabs.')
  expect(last.tools.map((t: any) => t.function.name)).toEqual(expect.arrayContaining(['read_file', 'shell', 'ask_user']))
  expect(last.tools.map((t: any) => t.function.name)).not.toContain('write_file')
  await send(page, '/ps')
  await page.locator('.summary').getByText('more.md').waitFor()
  snap('summary-agent')
  await openSettings(page, 'Hooks')
  await page.getByRole('button', { name: 'Add hook' }).click()
  await page.getByText('Written for').waitFor()
  snap('hook-settings')
})
