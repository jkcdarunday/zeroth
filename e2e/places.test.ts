import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('makes another folder the main one, and looks for files in a chosen project', async () => {
  const other = path.join(execFileSync('mktemp', ['-d']).toString().trim(), 'second'); mkdirSync(other); writeFileSync(path.join(other, 'heron.txt'), 'a grey bird\n')
  a = await launch({ ...model.settings() }, { 'a.txt': 'x\n' }, undefined, [], (data) => { const f = path.join(data, 'settings.json'), s = JSON.parse(readFileSync(f, 'utf8')); writeFileSync(f, JSON.stringify({ ...s, projects: { [s.recentWorkspaces[0]]: { actions: [], folders: [other] } } })) }); const { page } = a; page.setDefaultTimeout(5000)
  const state = () => page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value)
  await newThread(page); model.script = ['Here.']; await send(page, 'hi'); await waitIdle(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Projects', exact: true }).click()
  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: 'Make main', exact: true }).click()
  await page.getByLabel(`Remove ${a.workspace}`).waitFor(); snap('main-folder')
  const s = await state()
  expect(s.settings.projects[other]).toMatchObject({ folders: [a.workspace] })
  expect(s.threads.filter((t: any) => t.project === other).length).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Back to Zeroth' }).click()
  // The thread that has begun still works where it was.
  model.script = [[{ tool: 'read_file', args: { path: 'a.txt' } }], 'Read.']; await send(page, 'read'); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages.at(-1))).toContain('x')
  await page.keyboard.press('Control+k'); await page.getByRole('button', { name: 'Where to look' }).click(); await page.getByRole('menuitemradio', { name: 'second' }).or(page.getByRole('menuitemradio').nth(1)).first().click()
  await page.getByRole('textbox', { name: 'Command' }).fill('heron'); await page.getByRole('option', { name: /heron\.txt/ }).first().waitFor(); snap('search-one-project')
  await page.getByRole('option', { name: /heron\.txt/ }).first().click()
  await page.getByText('a grey bird').waitFor()
})
