import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, startDisplay, stopDisplay } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

const think = (words: number) => `<think>${'hm '.repeat(words)}</think>`
it('shows how long it thought, how long a goal is active, and a recap once it is quiet', async () => {
  a = await launch({ ...model.settings(), goalJudge: false, recap: { on: true, minutes: .05 } })
  const { page } = a, recap = page.getByRole('note', { name: 'Recap' })
  await newThread(page)
  model.script = [`${think(500)}It listens on port 8080.`]
  await send(page, 'Which port does the server use?')
  await page.getByText(/^Thinking… \ds$/).waitFor()
  await page.getByText(/^Thought for \d seconds$/).waitFor(); await page.getByText('It listens on port 8080.').waitFor()
  expect(await recap.count()).toBe(0)
  model.script = [[{ tool: 'shell', args: { command: 'sleep 2' } }], [{ tool: 'update_goal', args: { status: 'met', evidence: 'The tests pass.' } }], [{ tool: 'update_goal', args: { status: 'met', evidence: 'The tests pass.' } }], 'All tests pass.']
  await send(page, '/goal All tests pass')
  await expect.poll(() => page.locator('.goal .goal-time').innerText(), { timeout: 8000 }).toMatch(/^[12]s$/)
  await page.screenshot({ path: '.artifacts/tour/recap-1.png' })
  await page.getByText('Goal met', { exact: true }).waitFor({ timeout: 8000 })
  const took = await page.locator('.goal .goal-time').innerText(); await page.waitForTimeout(1300); expect(await page.locator('.goal .goal-time').innerText()).toBe(took)
  await send(page, 'And the docs?'); await page.getByText('Done.', { exact: true }).first().waitFor()
  model.script = ['You are welcome.', 'You wanted the server on port 8080 with passing tests, and both are done. The docs are still open.']
  await send(page, 'Thanks'); await recap.waitFor({ timeout: 15_000 })
  expect(await recap.innerText()).toContain('The docs are still open.'); await page.screenshot({ path: '.artifacts/tour/recap-2.png' })
  await send(page, 'Write them'); await expect.poll(() => recap.count()).toBe(0)
})
