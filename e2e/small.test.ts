import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('starts threads with a profile, sends several lines only with Ctrl, and keeps sizes and fonts', async () => {
  a = await launch({ ...model.settings(), sendWith: 'lines', defaultProfile: 'p1', profiles: [{ id: 'p1', name: 'Careful', mode: 'ask', files: [], net: 'none', hosts: [] }] }); const { page } = a
  await newThread(page)
  await page.getByRole('button', { name: 'Permissions' }).getByText('Careful').waitFor()
  const box = page.locator('.composer textarea').first()
  await box.fill('one\ntwo'); await box.press('Enter')
  expect(await box.inputValue()).toBe('one\ntwo\n')
  model.script = ['Read both.']; await box.press('Control+Enter'); await page.getByText('Read both.').waitFor(); await waitIdle(page)
  // The box for editing follows the same rule.
  await page.locator('.user').hover(); await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const edit = page.getByLabel('Edit message'); await edit.fill('three\nfour'); await edit.press('Enter'); await edit.waitFor()
  model.script = ['Again.']; await edit.press('Control+Enter'); await page.getByText('Again.').waitFor(); await waitIdle(page)
  await openSettings(page, 'Appearance')
  const size = page.getByLabel('Size of the interface'); expect(await size.inputValue()).toBe('13.5')
  await size.fill('16'); await size.press('Enter')
  await expect.poll(() => page.locator('.user, .settings small').first().evaluate((e) => getComputedStyle(document.documentElement).getPropertyValue('--ui'))).toBe('16px')
  snap('larger-interface')
  await size.fill('13'); await size.press('Enter')
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui'))).toBe('13px')
  await page.getByRole('switch', { name: 'Separate light and dark modes' }).click()
  await page.getByText('Dark mode', { exact: true }).first().waitFor()
  await page.locator('.settings > nav').getByRole('button', { name: 'Quick chat and pets', exact: true }).click(); snap('more-pets')
})
