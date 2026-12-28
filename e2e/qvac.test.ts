import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, closeSettings, launch, newThread, openSettings, send, startDisplay, stopDisplay } from './harness'

let a: App
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(() => a?.close())

/** Fetches 2 GB of packages, and a small model unless ~/.qvac has it. */
it.skipIf(!process.env.LIVE_QVAC)('installs QVAC from the settings and talks to its model', async () => {
  a = await launch({ defaultModel: undefined })
  const { page } = a
  await openSettings(page, 'Model providers')
  await page.getByRole('button', { name: /^Install \(/ }).click()
  await page.getByText('It is ready, and is listed under Servers.').waitFor({ timeout: 120_000 })
  await page.screenshot({ path: '.artifacts/tour/qvac-1.png' })
  await page.getByRole('button', { name: 'Settings of QVAC' }).click()
  await page.getByText('QWEN3_600M_INST_Q4 (33k)').waitFor()
  await page.screenshot({ path: '.artifacts/tour/qvac-2.png' })
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await closeSettings(page)
  await newThread(page)
  await page.locator('.composer').getByRole('button', { name: /[Mm]odel/ }).first().click()
  await page.getByRole('menuitemradio', { name: /Qwen 3 0.6B/ }).click()
  await send(page, 'Write the word pineapple, nothing else.')
  // So small a model may go on in circles; its first answer is enough.
  await expect.poll(() => page.locator('.chat').innerText(), { timeout: 90_000 }).toMatch(/pineapple[\s\S]*pineapple/i)
  await page.screenshot({ path: '.artifacts/tour/qvac-3.png' })
}, 260_000)
