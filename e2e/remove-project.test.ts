import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, base: string
const model = new FakeModel(), before = process.env.XDG_DATA_HOME
beforeAll(async () => { await startDisplay(); await model.start() })
// On the disk and with a trash of its own: there is none for what is in memory.
beforeEach(() => { const at = path.join(homedir(), '.cache/zeroth-tests'); mkdirSync(at, { recursive: true }); base = mkdtempSync(path.join(at, 'remove-')); process.env.XDG_DATA_HOME = path.join(base, 'data') })
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/remove-project.png' }).catch(() => {}); await a?.close(); rmSync(base, { recursive: true, force: true }); if (before === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = before })
afterAll(() => { model.stop(); stopDisplay() })
const ask = async (name: string) => { await a.page.locator('.project-row', { hasText: name }).click({ button: 'right' }); await a.page.getByRole('menuitem', { name: 'Remove project' }).click(); return a.page.getByRole('alertdialog', { name: 'Remove project' }) }

it('removes a project, and its folder only when asked to', async () => {
  const shop = path.join(base, 'shop'), docs = path.join(base, 'docs')
  for (const f of [shop, docs]) { mkdirSync(f); writeFileSync(path.join(f, 'a.txt'), 'abc') }
  a = await launch({ ...model.settings(), recentWorkspaces: [shop, docs], projects: { [shop]: { actions: [] }, [docs]: { actions: [] } } }); const { page } = a; page.setDefaultTimeout(8000)
  let dialog = await ask('docs')
  const box = dialog.getByRole('checkbox', { name: 'Also delete the folder' })
  expect(await box.isChecked()).toBe(false)
  await dialog.getByRole('button', { name: 'Remove project' }).click(); await page.getByText('docs was removed from the list.').waitFor(); expect(existsSync(docs)).toBe(true)

  await page.locator('.project-row', { hasText: 'shop' }).hover(); await page.getByRole('button', { name: 'New thread in shop' }).click(); await send(page, 'Hello'); await waitIdle(page)
  // Something to lose.
  const git = (...x: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...x], { cwd: shop })
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'one'); writeFileSync(path.join(shop, 'b.txt'), 'new')
  dialog = await ask('shop'); await box.check(); await dialog.getByText('1 changed file is not committed.').waitFor(); await dialog.getByText('Everything in this folder goes to the trash').waitFor(); snap('remove-project')
  await dialog.getByRole('button', { name: 'Cancel' }).click(); expect(existsSync(shop)).toBe(true)
  dialog = await ask('shop'); await box.check(); await dialog.getByRole('button', { name: 'Remove and delete the folder' }).click()
  await page.getByText('Its folder is in the trash.').waitFor(); expect(existsSync(shop)).toBe(false)
  expect(readdirSync(path.join(base, 'data/Trash/files/shop'))).toContain('a.txt')
  expect(await page.locator('.project-row', { hasText: 'shop' }).count()).toBe(0)
})

it('leaves everything as it was when there is no trash', async () => {
  a = await launch({ ...model.settings() }); const { page } = a; page.setDefaultTimeout(8000)
  await newThread(page); await send(page, 'Hello'); await waitIdle(page)
  // The project of the tests is in memory.
  const dialog = await ask(path.basename(a.workspace)); await dialog.getByRole('checkbox').check(); await dialog.getByText('Its history, 1 commit, is only in this folder.').waitFor()
  await dialog.getByRole('button', { name: 'Remove and delete the folder' }).click(); await dialog.getByText('nothing was deleted').waitFor()
  expect(existsSync(path.join(a.workspace, 'README.md'))).toBe(true)
  await dialog.getByRole('button', { name: 'Cancel' }).click(); await page.locator('.sidebar').getByText('Hello').first().waitFor()
})

it('does not come back with a thread that never began', async () => {
  a = await launch({ ...model.settings(), projectsFolder: path.join(base, 'made'), recentWorkspaces: [] }); a.page.setDefaultTimeout(8000)
  await a.page.locator('.sidebar').getByRole('button', { name: 'Create project' }).click(); await a.page.keyboard.type('Pinduoduoy'); await a.page.keyboard.press('Enter')
  await a.page.locator('.start-strip').getByText('Pinduoduoy').waitFor()
  const dialog = await ask('Pinduoduoy'); expect(await dialog.getByText('archive').count()).toBe(0)
  await dialog.getByRole('checkbox').check(); await dialog.getByRole('button', { name: 'Remove and delete the folder' }).click(); await a.page.getByText('Its folder is in the trash.').waitFor()
  const threads = () => a.page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.threads.filter((t: any) => !t.loose).length)
  await a.restart(); await a.page.locator('.composer, .chat').first().waitFor(); await a.page.waitForTimeout(800)
  expect(await a.page.getByText('Pinduoduoy').count()).toBe(0); expect(await threads()).toBe(0)
})
