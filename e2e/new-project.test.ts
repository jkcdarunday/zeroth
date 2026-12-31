import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, choose, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, base: string
const model = new FakeModel()
beforeAll(async () => { await startDisplay(); await model.start() })
beforeEach(() => { base = mkdtempSync(path.join(tmpdir(), 'hk-projects-')) })
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/new-project.png' }).catch(() => {}); await a?.close(); rmSync(base, { recursive: true, force: true }) })
afterAll(() => { model.stop(); stopDisplay() })
const begin = async () => { a = await launch({ ...model.settings(), projectsFolder: path.join(base, 'made'), trustNew: false }); a.page.setDefaultTimeout(8000); await newThread(a.page) }
const ask = async () => { await a.page.locator('.sidebar').getByRole('button', { name: 'Create project' }).click(); return a.page.getByRole('dialog', { name: 'Create project' }) }
const projects = () => a.page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.settings.projects)

it('makes a project from nothing but a name', async () => {
  await begin(); const { page } = a
  let dialog = await ask()
  expect(await dialog.getByRole('button', { name: 'Create project' }).isDisabled()).toBe(true)
  await page.keyboard.type('Copenhagen Trip!')
  const folder = path.join(base, 'made/Copenhagen Trip!'); await dialog.getByText(folder).waitFor(); snap('new-project-name')
  await page.keyboard.press('Enter')
  await page.locator('.start-strip').getByText('Copenhagen Trip!').waitFor(); expect(existsSync(folder)).toBe(true)
  // Nobody else can have put anything there.
  expect(await page.getByRole('alertdialog', { name: 'Trust this folder' }).count()).toBe(0)
  // The agent works in it.
  model.script = [[{ tool: 'write_file', args: { path: 'plan.md', content: 'Go.\n' } }], 'Written.']
  await send(page, 'Plan it'); await waitIdle(page); expect(existsSync(path.join(folder, 'plan.md'))).toBe(true)
  // Its changes can be reviewed, before there is any commit.
  await openPane(page, 'Changes'); await page.locator('.review, .diff, .changes').getByText('plan.md').first().waitFor(); snap('new-project-changes')
  expect(existsSync(path.join(folder, '.git'))).toBe(true)
  await newThread(page); await page.getByRole('button', { name: 'How to work' }).click(); await page.getByText('Separate copies need a first commit').waitFor(); await page.keyboard.press('Escape')
  // The same name again gets a folder of its own.
  dialog = await ask(); await dialog.getByLabel('Name').fill('copenhagen trip!'); await dialog.getByText(path.join(base, 'made/copenhagen trip! 2')).waitFor()
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' }); expect(existsSync(path.join(base, 'made/copenhagen trip! 2'))).toBe(false)
})

it('takes folders that are there, the first as the main one', async () => {
  const shop = path.join(base, 'shop'), docs = path.join(base, 'docs'); mkdirSync(shop); mkdirSync(docs)
  await begin(); const { page } = a, dialog = await ask(), add = dialog.getByRole('button', { name: 'Add', exact: true })
  await choose(a, docs); await add.click(); await expect.poll(() => dialog.getByLabel('Name').inputValue()).toBe('docs')
  await choose(a, shop); await add.click(); await dialog.getByText('Main folder').waitFor()
  await dialog.getByRole('button', { name: 'Make main' }).click(); await expect.poll(() => dialog.getByLabel('Name').inputValue()).toBe('shop')
  snap('new-project-folders')
  await dialog.getByRole('button', { name: 'Create project' }).click()
  await page.locator('.start-strip').getByText('shop').waitFor(); await expect.poll(async () => (await projects())[shop]?.folders).toEqual([docs])
  expect(existsSync(path.join(shop, '.git'))).toBe(false)
  await page.getByRole('button', { name: 'Yes, I trust it' }).click()
  model.script = [[{ tool: 'write_file', args: { path: path.join(docs, 'guide.md'), content: 'Hello.\n' } }], 'Written.']
  await send(page, 'Write the guide'); await waitIdle(page); expect(existsSync(path.join(docs, 'guide.md'))).toBe(true)
  // Straight to a folder with the keyboard.
  await newThread(page); await choose(a, docs); await page.keyboard.press('Control+o'); await dialog.getByText(docs).waitFor()
})
