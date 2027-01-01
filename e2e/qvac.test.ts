import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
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
  await page.getByRole('button', { name: 'Enter its address' }).waitFor(); expect(await page.getByText('No answer').count()).toBe(0); snap('welcome-qvac')
  // Nothing to bring along here, so that step is left out.
  await page.getByRole('button', { name: 'Continue' }).click(); await page.getByRole('heading', { name: 'What shall we start with?' }).waitFor()
  await page.getByText('There is no model yet.').waitFor()
  // It asks once more, as nothing would answer.
  page.once('dialog', (d) => void d.accept()); await page.getByRole('button', { name: 'Skip' }).click()
  await newThread(page)
  // The first chat goes on where the setup was left.
  await page.locator('.greeting').getByRole('button', { name: 'Install' }).waitFor(); snap('chat-without-a-model')
  await page.locator('.composer').getByRole('button', { name: /[Mm]odel/ }).first().click()
  await page.getByRole('menuitem', { name: /Let Zeroth run models/ }).click()
  const models = page.getByRole('dialog', { name: 'Models' })
  await models.getByText('Suggested', { exact: true }).waitFor(); await models.getByRole('button', { name: 'Install' }).waitFor(); snap('models-qvac')
}, 60_000)

it('takes the address of a server without leaving the setup', async () => {
  const model = new FakeModel(); await model.start()
  try {
    a = await launch({ ...nothing, providers: [], welcomed: false })
    const { page } = a, own = page.getByRole('group', { name: 'Your own servers' }), box = own.getByRole('textbox', { name: 'Address of the server' })
    await page.getByRole('button', { name: 'Continue' }).click()
    await own.getByRole('button', { name: 'Enter its address' }).click()
    await box.fill('127.0.0.1:9'); await box.press('Enter')
    await own.getByText('No model server answers at 127.0.0.1:9.').waitFor()
    await box.fill(`${model.url.replace('http://', '')}/v1/`); await own.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('heading', { name: 'Your models are ready' }).waitFor({ timeout: 10_000 }); snap('welcome-own-server')
    expect(await box.count()).toBe(0)
  } finally { model.stop() }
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
  // Closing that page leads back to the same step.
  await models.getByRole('searchbox').waitFor()
  expect(await page.locator('.sidebar').count() + await page.getByRole('button', { name: 'Start a thread' }).count()).toBe(0)
  await page.keyboard.press('Control+n'); await models.getByRole('button', { name: 'Back to the setup' }).click()
  await here.getByRole('button', { name: 'See all models' }).click()
  await models.getByRole('searchbox').fill('qwen3 0.6b'); await shot(3)
  await models.locator('.offer', { hasText: /Qwen ?3 0\.6B/ }).first().getByRole('button', { name: /^Get / }).click()
  await models.getByRole('button', { name: 'Use', exact: true }).first().waitFor({ timeout: 90_000 }); await shot(4)
  // Back to the setup and through to its end, which saves settings after the model was added to them.
  await models.getByRole('button', { name: 'Use', exact: true }).first().click()
  await page.getByRole('heading', { name: 'Your models are ready' }).waitFor()
  await page.getByRole('button', { name: 'Continue' }).click(); await page.getByRole('button', { name: 'Just chat' }).click()
  await page.locator('.chat.fresh .composer', { hasText: 'Qwen 3 0.6B' }).waitFor(); await page.waitForTimeout(500)
  expect(JSON.parse(readFileSync(path.join(a.data, 'settings.json'), 'utf8')).providers[0].options.model).toBe('QWEN3_600M_INST_Q4')
  await send(page, 'Write the word pineapple, nothing else.')
  // So small a model may go on in circles; that it begins is enough. The question itself has the word twice on the page, with the title.
  await expect.poll(async () => (await page.locator('.chat .timeline-box').innerText()).match(/pineapple/gi)?.length ?? 0, { timeout: 90_000 }).toBeGreaterThan(1)
  expect(await page.getByRole('button', { name: 'Try again' }).count()).toBe(0)
  await shot(5)
}, 400_000)
