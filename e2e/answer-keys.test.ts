import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('allows with Enter and denies with Escape, but not while a message is written', async () => {
  a = await launch({ ...model.settings(), defaultApprovalMode: 'ask' }); const { page } = a
  await newThread(page)
  const write = (path: string) => [{ tool: 'write_file', args: { path, content: 'x' } }], card = page.locator('.approval'), box = page.locator('.composer textarea')
  const result = () => JSON.stringify(model.requests.at(-1).messages.at(-1))
  model.script = [write('one.txt'), 'Written.']
  await send(page, 'one'); await card.waitFor()
  // At once it may have been meant for something else.
  await box.press('Enter'); expect(await card.count()).toBe(1)
  await page.waitForTimeout(700); snap('answer-keys')
  await box.fill('later'); await box.press('Escape'); expect(await card.count()).toBe(1)
  await box.fill(''); await box.press('Enter')
  await card.waitFor({ state: 'detached' }); await waitIdle(page)
  expect(result()).not.toMatch(/denied|refused/i)
  model.script = [write('two.txt'), 'Fine.']
  await send(page, 'two'); await card.waitFor(); await page.waitForTimeout(700)
  await box.press('Escape'); await card.waitFor({ state: 'detached' }); await waitIdle(page)
  expect(result()).toMatch(/denied|refused|declined/i)
})
