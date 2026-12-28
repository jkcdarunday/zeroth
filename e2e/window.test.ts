import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-window.png' }); await a?.close(); model.stop() })

it('welcomes, undoes, splits and helps', async () => {
  model = new FakeModel(); await model.start()
  a = await launch({ ...model.settings(), welcomed: false, terminals: 'bottom' })
  const { page } = a
  await page.getByRole('heading', { name: 'What will you use Zeroth for?' }).waitFor()
  snap('welcome-work')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByText('Your models are ready').waitFor()
  await page.getByRole('button', { name: 'Skip' }).click()
  await newThread(page)
  model.script = ['Hello.']
  await send(page, 'A thread to put away'); await page.getByText('Hello.').waitFor(); await waitIdle(page)
  const row = page.locator('.sidebar .thread').first()
  await row.hover(); await row.getByRole('button', { name: /^Archive/ }).click()
  await expect.poll(() => page.locator('.sidebar .thread').count()).toBe(0)
  await page.locator('body').press('Control+z')
  await expect.poll(() => page.locator('.sidebar .thread').count()).toBe(1)
  await row.getByRole('button').first().click()
  await page.locator('.chat .composer textarea').waitFor()
  await page.keyboard.press('Control+4')
  await page.getByRole('region', { name: 'Terminals' }).waitFor()
  await page.getByRole('button', { name: 'Split the terminal' }).click()
  await expect.poll(() => page.locator('.dock .term').count()).toBe(2)
  await page.keyboard.press('Control+3'); await page.keyboard.press('Control+2')
  await page.getByRole('tab', { name: 'Files' }).click({ button: 'right' })
  await page.getByText('Show below the others').click()
  await page.locator('.parts.below').waitFor()
  await page.waitForTimeout(500)
  snap('dock-and-parts')
  await page.keyboard.press('F1')
  await page.getByRole('tab', { name: 'Troubleshooting' }).click()
  await page.getByRole('button', { name: 'Make a report' }).click()
  await expect.poll(() => page.getByLabel('Report').inputValue().catch(() => '')).toContain('Model servers')
  snap('help-report')
})
