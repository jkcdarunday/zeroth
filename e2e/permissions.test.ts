import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-permissions.png' }); await a?.close(); model.stop() })

it('asks about a new folder and about hosts, and works by a profile', async () => {
  model = new FakeModel(); await model.start()
  a = await launch({ ...model.settings(), trustNew: false, profiles: [{ id: 'p1', name: 'Careful', mode: 'ask', net: 'none', hosts: [], files: [{ path: 'docs', access: 'read' }] }] }, { 'AGENTS.md': 'Always sing.\n', 'docs/a.md': 'a\n' })
  const { page } = a
  await newThread(page)
  await page.getByRole('alertdialog', { name: 'Trust this folder' }).waitFor()
  snap('trust-folder')
  model.script = ['One.']
  await send(page, 'first'); await page.getByText('One.').waitFor(); await waitIdle(page)
  expect(model.requests.at(-1).messages[0].content).not.toContain('Always sing.')
  await page.getByRole('button', { name: 'Yes, I trust it' }).click()
  model.script = [[{ tool: 'shell', args: { command: 'curl -s -m 20 http://host.example/ || true' } }], 'Two.']
  await send(page, 'second')
  await page.getByRole('heading', { name: 'Let commands reach host.example' }).waitFor()
  snap('host-question')
  await page.getByRole('button', { name: 'Deny…' }).click(); await page.getByRole('button', { name: 'Deny', exact: true }).click()
  await page.getByText('Two.').waitFor(); await waitIdle(page)
  expect(model.requests.at(-1).messages[0].content).toContain('Always sing.')
  await page.getByRole('button', { name: 'Permissions', exact: true }).click()
  await page.getByRole('menuitemradio', { name: /Careful/ }).or(page.getByRole('menuitem', { name: /Careful/ })).first().click()
  model.script = [[{ tool: 'write_file', args: { path: 'docs/a.md', content: 'b' } }], 'Three.']
  await send(page, 'third'); await page.getByText('Three.').waitFor(); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('rules do not let you change')
  await openSettings(page, 'Permissions')
  await page.getByText('Lockdown', { exact: true }).first().waitFor()
  snap('permission-settings')
})
