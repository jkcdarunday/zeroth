import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

const model = new FakeModel()
let a: App
beforeAll(async () => { await startDisplay(); await model.start() })
afterAll(async () => { model.stop(); await stopDisplay() })
afterEach(async () => { await a?.close(); model.script = [] })

it('leaves nothing of a private chat on the disk', async () => {
  a = await launch(model.settings())
  const { page, data } = a, box = page.getByRole('textbox', { name: /Message/ })
  /** Also in what Chromium keeps for the window, where words can lie in 16 bits. */
  const left = (word: string) => [word, [...word].join('\\x00')].flatMap((w) => spawnSync('grep', ['-rlaP', w, data], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean))
  await page.locator('.sidebar h2').filter({ hasText: 'Chats' }).hover()
  await page.getByRole('button', { name: 'Kinds of chats' }).click(); snap('private-menu')
  await page.getByRole('menuitem', { name: /^Private chat/ }).click()
  await page.getByText('A chat that leaves nothing behind').waitFor()
  await page.getByText('Nothing of it is written to disk').waitFor(); snap('private-chat')
  model.script = ['Ximenia answer.']
  await send(page, 'Xylograph question'); await page.getByText('Ximenia answer.').waitFor(); await waitIdle(page)
  expect(model.requests.at(-1).tools ?? []).toEqual([])
  await page.getByText('no tools', { exact: true }).waitFor()
  // With the web it may write into its folder, which goes as well.
  await page.keyboard.press('Control+Shift+N'); await page.getByText('A chat that leaves nothing behind').waitFor()
  await page.getByRole('button', { name: 'Permissions' }).click(); snap('private-limits')
  await page.getByRole('menuitem', { name: /^Web only/ }).or(page.getByRole('menuitemradio', { name: /^Web only/ })).click()
  await page.getByText('Files it writes go with it').waitFor()
  model.script = [[{ tool: 'write_file', args: { path: 'note.md', content: 'Xanthic note' } }], 'Written.']
  await send(page, 'Write it down'); await page.getByText('Written.', { exact: true }).waitFor(); await waitIdle(page)
  expect(readdirSync(path.join(data, 'private')).length).toBeGreaterThan(0)
  await box.fill('Xerophyte draft'); await page.waitForTimeout(1500)
  // An ordinary draft is there, so that looking for one proves something.
  await page.getByRole('button', { name: 'New chat without a project' }).click(); await page.getByText('What do you want to know?').waitFor()
  await box.fill('Quokkaword draft'); await page.waitForTimeout(1500)
  await a.app.close()
  expect(left('Quokkaword').length).toBeGreaterThan(0)
  for (const w of ['Xylograph', 'Ximenia', 'Xanthic', 'Xerophyte']) expect(left(w), w).toEqual([])
  expect(existsSync(path.join(data, 'private')) ? readdirSync(path.join(data, 'private')) : []).toEqual([])
}, 90_000)
