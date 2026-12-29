import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, startDisplay, stopDisplay } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('has settings for one model, gives it fewer tools, and opens a page through the short list', async () => {
  a = await launch(model.settings())
  const { page } = a
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click(); await page.getByRole('button', { name: 'Model providers' }).click()
  const temperature = page.getByLabel('Temperature'); await temperature.fill('0,6'); await temperature.press('Enter')
  const context = page.getByLabel('Context', { exact: true }); await context.fill('32000'); await context.press('Enter')
  await context.scrollIntoViewIfNeeded(); await page.screenshot({ path: '.artifacts/tour/local-1.png' })
  await page.getByLabel('Code navigation').scrollIntoViewIfNeeded(); await page.screenshot({ path: '.artifacts/tour/local-2.png' })
  await page.getByRole('switch', { name: 'Terminals' }).click()
  await page.getByRole('button', { name: 'Back to Zeroth' }).click()
  await newThread(page)
  const site = createServer((_, res) => res.end('<title>Hello</title><button>Press</button>')); await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  model.script = [[{ tool: 'more_tools', args: { group: 'browser' } }], [{ tool: 'use_tool', args: { name: 'browser_open', arguments: { url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/` } } }], 'I opened it.']
  await send(page, 'Open the page'); await page.getByText('I opened it.').waitFor({ timeout: 12_000 }); site.close()
  const [first] = model.requests, names = first.tools.map((t: any) => t.function.name)
  expect(first.temperature).toBe(.6); expect(names).toContain('use_tool'); expect(names).toContain('browser_open'); expect(names).not.toContain('browser_key')
  expect(names.length).toBeLessThan(20); expect(model.requests[1].messages.at(-1).content).toContain('browser_select'); expect(model.requests[1].messages.at(-1).content).not.toContain('terminal_start')
  expect(model.requests[2].messages.at(-2).tool_calls[0].function.name).toBe('use_tool'); expect(model.requests[2].messages.at(-1).content).toContain('Press')
  writeFileSync('/workspace/.artifacts/request-light.json', JSON.stringify(first)); await page.screenshot({ path: '.artifacts/tour/local-3.png' })
})

it('shows how far the server has read, and edits a file in spite of wrong indentation', async () => {
  a = await launch(model.settings(), { 'app.py': 'def a():\n    if x:\n        return 1\n' })
  const { page } = a; await newThread(page)
  model.slowly = true; model.reading = [.1, .42]; model.script = [[{ tool: 'edit_file', args: { path: 'app.py', old_text: 'if x:\n    return 1', new_text: 'if x:\n    return 2' } }], 'Changed.']
  await send(page, 'Change it'); await page.getByText('Reading 42%').waitFor({ timeout: 8000 }); await page.screenshot({ path: '.artifacts/tour/local-4.png' })
  await page.getByText('Writing app.py').waitFor({ timeout: 8000 }); expect(await page.getByText(/^Reading/).count()).toBe(0); model.slowly = false
  await page.getByText('Changed.', { exact: true }).waitFor({ timeout: 12_000 }); expect(await page.getByText(/^Reading/).count()).toBe(0)
  expect(readFileSync(path.join(a.workspace, 'app.py'), 'utf8')).toBe('def a():\n    if x:\n        return 2\n')
})

it('lists models under the names of their servers, and says in words what is missing', async () => {
  const own = model.settings() as { providers: object[] }
  a = await launch({ ...own, providers: [{ id: 'pmy3n6gji', name: 'Attic', kind: 'llama-server', options: { baseUrl: 'http://127.0.0.1:47999' } }, ...own.providers] })
  const { page } = a, pick = page.locator('.composer').getByRole('button', { name: 'Model', exact: true })
  await newThread(page); await pick.click()
  const menu = page.getByRole('menu', { name: 'Model' }); await menu.getByText('Nothing is running at 127.0.0.1:47999').waitFor({ timeout: 6000 })
  await page.screenshot({ path: '.artifacts/tour/models-1.png' })
  const text = await menu.innerText(); expect(text).not.toContain('pmy3n6gji'); expect(text).not.toContain('ECONN'); expect(text.indexOf('Attic')).toBeGreaterThan(text.indexOf('Not available'))
  await menu.getByRole('menuitem', { name: 'Look again' }).click()
})
