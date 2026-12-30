import { chmodSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, startDisplay, stopDisplay } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('has a status line that the user can arrange, replace and hide', async () => {
  a = await launch({ ...model.settings(), defaultMode: 'full' }, { 'app.js': 'one\ntwo\n' })
  const { page, workspace } = a, line = page.getByRole('group', { name: 'Status line', exact: true })
  await newThread(page)
  model.script = [[{ tool: 'edit_file', args: { path: 'app.js', old_text: 'two', new_text: '2\n3' } }], 'Changed.']
  await send(page, 'Change it'); await page.getByText('Changed.', { exact: true }).waitFor()
  await expect.poll(() => line.innerText(), { timeout: 10_000 }).toMatch(/main[\s\S]*1 file[\s\S]*\+2[\s\S]*-1[\s\S]*% ·/)
  await page.screenshot({ path: '.artifacts/tour/line-1.png' })
  await line.hover(); await line.getByRole('button', { name: 'Status line' }).click(); await page.waitForTimeout(300); await page.screenshot({ path: '.artifacts/tour/line-2.png' })
  await page.getByRole('menuitemradio', { name: 'Permissions' }).click()
  await expect.poll(() => line.innerText()).toMatch(/Full access|Auto in workspace/)
  await page.keyboard.press('Escape')
  await line.hover(); await line.getByRole('button', { name: 'Status line' }).click(); await page.getByText('Order and own command').click()
  const script = path.join(workspace, '..', `line-${Date.now()}.mjs`)
  writeFileSync(script, `let s = ''; for await (const d of process.stdin) s += d; const j = JSON.parse(s); console.log('\\x1b[35m' + j.model.display_name + '\\x1b[0m in ' + j.workspace.current_dir.split('/').pop() + ', ' + j.context_window.context_window_size)`); chmodSync(script, 0o755)
  expect(await page.locator('.line-preview').innerText()).toMatch(/shop[\s\S]*main[\s\S]*92 tok/) // the preview
   await page.screenshot({ path: '.artifacts/tour/line-3.png' })
  await page.getByPlaceholder('~/bin/statusline.sh').fill(`node ${script}`); await page.keyboard.press('Tab'); await page.waitForTimeout(500); await page.getByText('Back to Zeroth').click()
  await expect.poll(() => line.innerText(), { timeout: 10_000 }).toContain(`fake-model in ${path.basename(workspace)}, `)
  await page.screenshot({ path: '.artifacts/tour/line-4.png' })
  await send(page, '/statusline'); await expect.poll(() => line.count()).toBe(0)
  await send(page, '/statusline'); await expect.poll(() => line.count()).toBe(1)
})

it('shows what fills the context, and condenses it', async () => {
  a = await launch({ ...model.settings(), defaultMode: 'full' }, { 'app.js': 'one\n'.repeat(900), 'AGENTS.md': 'Be brief.' })
  const { page } = a, view = page.getByRole('dialog', { name: 'What fills the context' })
  await newThread(page)
  model.script = [[{ tool: 'read_file', args: { path: 'app.js' } }], 'Read it.']
  await send(page, 'Read it all'); await page.getByText('Read it.', { exact: true }).waitFor()
  await page.getByRole('group', { name: 'Status line', exact: true }).getByRole('button', { name: /%/ }).click()
  await expect.poll(() => view.innerText()).toMatch(/Descriptions of tools[\s\S]*Files read and written[\s\S]*Largest single pieces[\s\S]*Read app\.js/)
  await page.waitForTimeout(300); await page.screenshot({ path: '.artifacts/tour/context-1.png' })
  await page.keyboard.press('Escape'); await expect.poll(() => view.count()).toBe(0)
  await send(page, '/statusline'); await page.mouse.move(700, 300); await page.getByTitle('Tokens in context.').waitFor(); await page.screenshot({ path: '.artifacts/tour/context-3.png' }); await page.getByTitle('Tokens in context.').click(); await view.waitFor(); await page.screenshot({ path: '.artifacts/tour/context-2.png' }); await page.keyboard.press('Escape')
  await send(page, '/context'); await view.waitFor()
  model.script = ['It read app.js.']
  await view.getByRole('button', { name: 'Condense now' }).click()
  await page.getByText('Earlier messages were condensed for the model').waitFor()
  await send(page, '/context'); await expect.poll(() => view.innerText()).toMatch(/Summary of earlier messages[\s\S]*estimated until the model has answered/)
})
