import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { jobs } from '../src/core/trial'
import { FakeModel } from './fake-model'
import { type App, launch, send, snap, startDisplay, stopDisplay } from './harness'

const model = new FakeModel(), other = new FakeModel()
let a: App
beforeAll(async () => { await startDisplay(); await model.start(); await other.start() })
afterAll(async () => { model.stop(); other.stop(); await stopDisplay() })
afterEach(async () => { await a?.close(); model.script = [] })

it('tries a model out, and says what it is good for', async () => {
  a = await launch(model.settings())
  const { page } = a
  const lines = jobs().split('\n'), at = lines.findIndex((l) => l.includes('archiveReports')), old = lines.slice(at, at + 7).join('\n')
  model.script = [[{ tool: 'read_file', args: { path: 'src/jobs.ts' } }], [{ tool: 'edit_file', args: { path: 'src/jobs.ts', old_text: old, new_text: old.replace('5000', '8000') } }], 'The timeout of archiveRefunds is 12500 ms.', [{ tool: 'click', args: { x: 750, y: 250 } }]]
  await page.getByRole('button', { name: 'More places' }).click(); await page.getByRole('menuitem', { name: 'Models', exact: true }).click()
  await page.getByRole('button', { name: 'More for fake-model' }).click(); await page.getByRole('menuitem', { name: 'Try it out' }).click()
  const sheet = page.getByRole('dialog', { name: 'Try it out' })
  await sheet.getByText('Good for agent work').waitFor({ timeout: 10_000 }); expect(await sheet.getByText('It counts on a grid from 0 to 1000').count()).toBe(1)
  await snap('try-a-model'); await sheet.getByRole('button', { name: 'Close' }).click()
  await page.locator('.model-row', { hasText: 'Good for agent work' }).waitFor()
})

it('finds servers on this computer, adds them, and moves one that went elsewhere', async () => {
  a = await launch({ providers: [{ id: 'l', name: 'My llama', kind: 'llama-server', options: { baseUrl: 'http://127.0.0.1:9' } }], welcomed: false })
  const { page } = a, port = new URL(model.url).port
  await page.getByRole('button', { name: 'Continue' }).click()
  const here = page.getByRole('group', { name: 'Your own servers' }); await here.getByText(model.url.replace('http://', '')).waitFor({ timeout: 10_000 }); await snap('found-at-first-start')
  await here.locator('.row', { hasText: port }).getByRole('button', { name: /^Use / }).click()
  await page.getByRole('heading', { name: 'Your models are ready' }).waitFor({ timeout: 10_000 }); await page.getByRole('button', { name: 'Skip' }).click()
  // The chat behind the setup was there before any model, and takes the first one.
  await expect.poll(() => page.locator('.composer').getByRole('button', { name: 'Model' }).first().innerText(), { timeout: 10_000 }).not.toBe('Pick a model')
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Model providers' }).click()
  const row = page.locator('.server', { hasText: other.url }); await row.getByRole('button', { name: 'Add' }).waitFor({ timeout: 10_000 }); await snap('found-in-settings')
  await row.getByRole('button', { name: 'Add' }).click(); await page.getByText('No others.').or(row.getByText('1 model')).first().waitFor({ timeout: 10_000 }); await row.getByRole('button', { name: /^Settings of/ }).waitFor()
})

it('stops a model that goes in circles, and pauses its goal', async () => {
  a = await launch(model.settings())
  const { page } = a; model.script = Array(8).fill([{ tool: 'list_dir', args: {} }]); model.requests = []
  await send(page, '/goal Tidy up this folder')
  await page.getByText(/went in circles: it called list_dir 5 times/).first().waitFor({ timeout: 15_000 }); await page.getByRole('button', { name: 'Resume' }).waitFor()
  expect(model.requests).toHaveLength(5); await snap('stopped-in-circles')
})
