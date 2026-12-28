import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay } from './harness'

let a: App
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a?.page.screenshot({ path: '.artifacts/fail-qvac.png' }); await a?.close() })

/** Nothing answers at these, like on a computer without a server. */
const nothing = { defaultModel: undefined, providers: [{ id: 'l', name: 'llama-server', kind: 'llama-server', options: { baseUrl: 'http://127.0.0.1:9' } }] }

it('suggests QVAC to those without a server', async () => {
  a = await launch({ ...nothing, welcomed: false })
  const { page } = a
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('heading', { name: 'Let Zeroth run your models' }).waitFor()
  const here = page.getByRole('group', { name: 'Run models in Zeroth' })
  await here.getByRole('button', { name: 'Install' }).waitFor()
  expect(await here.locator('.row').first().innerText()).toMatch(/QVAC\s+Suggested/)
  await page.getByText('No answer from http://127.0.0.1:9').waitFor(); snap('welcome-qvac')
  await page.getByRole('button', { name: 'Skip' }).click()
  await newThread(page)
  await page.locator('.composer').getByRole('button', { name: /[Mm]odel/ }).first().click()
  await page.getByRole('menuitem', { name: /Let Zeroth run models/ }).click()
  const models = page.getByRole('dialog', { name: 'Models' })
  await models.getByText('Suggested', { exact: true }).waitFor(); await models.getByRole('button', { name: 'Install' }).waitFor(); snap('models-qvac')
}, 60_000)

/** Fetches 2 GB of packages, and a small model unless ~/.qvac has it. */
it.skipIf(!process.env.LIVE_QVAC)('goes from nothing to an answer with QVAC', async () => {
  a = await launch({ ...nothing, welcomed: false })
  const { page } = a, shot = (n: number) => page.screenshot({ path: `.artifacts/tour/qvac-${n}.png` })
  await page.getByRole('button', { name: 'Continue' }).click()
  const here = page.getByRole('group', { name: 'Run models in Zeroth' })
  await here.getByRole('button', { name: 'Install' }).click()
  await here.getByText('Installing QVAC…').waitFor(); await shot(1)
  // Leaving the step does not disturb it.
  await page.getByRole('button', { name: 'Continue' }).click(); await page.getByRole('dialog', { name: 'Welcome' }).getByRole('button', { name: 'Back' }).click()
  await here.getByText('Best for this computer').waitFor({ timeout: 180_000 }); await shot(2)
  expect(await page.getByRole('heading', { name: 'Your models are ready' }).count()).toBe(0)
  // The best one is large, so this takes the smallest.
  await here.getByRole('button', { name: 'See all models' }).click()
  const models = page.getByRole('dialog', { name: 'Models' })
  await models.getByRole('searchbox').fill('qwen3 0.6b'); await shot(3)
  await models.locator('.offer', { hasText: /Qwen ?3 0\.6B/ }).first().getByRole('button', { name: /^Get / }).click()
  await models.getByRole('button', { name: 'New thread' }).first().waitFor({ timeout: 90_000 }); await shot(4)
  await models.getByRole('button', { name: 'New thread' }).first().click()
  await page.locator('.chat.fresh .composer', { hasText: 'Qwen 3 0.6B' }).waitFor(); await page.waitForTimeout(500)
  await send(page, 'Write the word pineapple, nothing else.')
  // So small a model may go on in circles; its first answer is enough.
  await expect.poll(() => page.locator('.chat').innerText(), { timeout: 90_000 }).toMatch(/pineapple[\s\S]*pineapple/i)
  await shot(5)
}, 400_000)
