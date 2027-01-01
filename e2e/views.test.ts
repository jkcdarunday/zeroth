import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPane } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const command = async (name: string) => {
  await a.page.keyboard.press('Control+k')
  await a.page.keyboard.type(name)
  await a.page.keyboard.press('Enter')
}

it('shows two threads side by side, both live, and swaps them', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  model.script = ['Answer in the first.']
  await send(page, 'first question')
  await waitIdle(page)
  await newThread(page)
  await page.getByRole('button', { name: 'Actions for first question' }).click()
  await page.getByRole('menuitem', { name: 'Open', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Beside the other thread' }).click()
  const second = page.getByRole('main', { name: 'Second thread' })
  await second.getByText('Answer in the first.').waitFor()
  // The second one is waiting for approval while the main one works.
  model.script = [[{ tool: 'shell', args: { command: 'echo hi', unsandboxed: true } }], 'Main says hello.', 'Second is done.']
  await second.getByRole('textbox', { name: /Message/ }).fill('run it')
  await second.getByRole('textbox', { name: /Message/ }).press('Enter')
  await second.getByRole('button', { name: 'Allow once' }).waitFor()
  const main = page.locator('.chat:not(.second)')
  await main.getByRole('textbox', { name: /Message/ }).fill('hello')
  await main.getByRole('textbox', { name: /Message/ }).press('Enter')
  await main.getByText('Main says hello.').waitFor()
  expect(await main.getByRole('button', { name: 'Allow once' }).count()).toBe(0)
  snap('two-threads')
  await second.getByRole('button', { name: 'Allow once' }).click()
  await second.getByText('Second is done.').waitFor()
  await second.getByRole('button', { name: 'Swap' }).click()
  await main.getByText('Second is done.').waitFor()
  await second.getByText('Main says hello.').waitFor()
  await second.getByRole('button', { name: 'Close' }).click()
  expect(await second.count()).toBe(0)
})

it('approves harmless actions for the user and says why', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  await page.getByRole('button', { name: 'Permissions', exact: true }).click(); await page.getByRole('menuitemradio', { name: /Approve for me/ }).or(page.getByRole('menuitem', { name: /Approve for me/ })).first().click()
  model.script = [[{ tool: 'shell', args: { command: 'printf installed', unsandboxed: true } }], 'ALLOW: installs what the project declares', [{ tool: 'shell', args: { command: 'git push', unsandboxed: true } }], 'Pushed nothing.']
  await send(page, 'install the dependencies')
  await page.getByText('this kind of action is always yours to decide').waitFor()
  await page.getByText('Approved for you: installs what the project declares').waitFor()
  snap('approved-for-you')
  await button('Deny…').click()
  await button('Deny').click()
  await waitIdle(page)
  await page.locator('.worked button').first().click(); await page.getByText('You did not allow this. Asked because: this kind').waitFor()
  await openSettings(page, 'Permissions'); await page.getByText('What you were asked').scrollIntoViewIfNeeded(); await page.getByText('git push', { exact: true }).waitFor(); await page.getByText('1, allowed 0').waitFor(); snap('what-you-were-asked')
})

it('moves a thread to a copy and back, and switches to a light look', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  writeFileSync(path.join(a.workspace, 'mine.txt'), 'mine')
  await command('Move between the project')
  await page.getByText('Now working in a separate copy').waitFor()
  model.script = [[{ tool: 'write_file', args: { path: 'made.txt', content: 'x' } }], 'Made it.']
  await send(page, 'make a file')
  await waitIdle(page)
  expect(existsSync(path.join(a.workspace, 'made.txt'))).toBe(false)
  await command('Move between the project')
  await page.getByText('1 changed file was brought along').waitFor()
  expect(existsSync(path.join(a.workspace, 'made.txt'))).toBe(true)
  await openSettings(page, 'Appearance')
  await page.getByRole('radio', { name: 'Light' }).click()
  await closeSettings(page)
  await openPane(page, 'Changes')
  await page.getByText('made.txt').first().waitFor()
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(252, 252, 252)')
  snap('light-theme')
})

it('keeps open threads as tabs, folds finished work, and takes own colours', async () => {
  a = await launch(model.settings())
  const { page } = a
  await page.locator('.greeting').waitFor()
  snap('start')
  const tabs = page.getByRole('tablist', { name: 'Open threads' }).getByRole('tab')
  const titles = () => tabs.allTextContents()
  await newThread(page)
  await page.getByText(/^What should we do in/).waitFor()
  snap('empty-thread')
  model.script = [[{ tool: 'write_file', args: { path: 'one.txt', content: 'one' } }], 'Wrote **one.txt**.']
  await send(page, 'alpha')
  await waitIdle(page)
  // Only the answer shows; the step is one click away.
  await page.getByRole('button', { name: /^Worked.* 1 step$/ }).waitFor()
  expect(await page.getByText('Wrote one.txt', { exact: true }).count()).toBe(0)
  await page.getByRole('button', { name: /^Worked/ }).click()
  await page.getByRole('button', { name: 'Wrote one.txt' }).waitFor()
  snap('thread-tabs')
  for (const name of ['beta', 'gamma']) { await newThread(page); model.script = ['ok']; await send(page, name); await waitIdle(page) }
  await expect.poll(titles).toEqual(['alpha', 'beta', 'gamma'])
  const heading = page.locator('.heading strong')
  await page.keyboard.press('Control+Tab')
  await expect.poll(() => heading.textContent()).toBe('alpha')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect.poll(() => heading.textContent()).toBe('gamma')
  await tabs.nth(2).dragTo(tabs.nth(0))
  await expect.poll(titles).toEqual(['gamma', 'alpha', 'beta'])
  await page.keyboard.press('Control+w')
  await expect.poll(titles).toEqual(['alpha', 'beta'])
  await expect.poll(() => heading.textContent()).toBe('alpha')
  // Closing a tab leaves the thread in the sidebar, and the rest survives a restart.
  await page.locator('.thread').getByText('gamma').waitFor()
  await a.restart()
  await a.page.locator('.heading strong').waitFor()
  expect(await a.page.getByRole('tablist', { name: 'Open threads' }).getByRole('tab').allTextContents()).toEqual(['alpha', 'beta'])
  await a.page.keyboard.press('Control+b')
  await expect.poll(() => a.page.locator('.sidebar').count()).toBe(0)
  await a.page.keyboard.press('Control+b')
  await openSettings(a.page, 'Appearance')
  await a.page.getByLabel('Accent colour', { exact: true }).fill('#c061cb')
  await a.page.getByLabel('Text size in threads').fill('17')
  await closeSettings(a.page)
  await expect.poll(() => a.page.locator('.chat').evaluate((e) => getComputedStyle(e).fontSize)).toBe('17px')
  expect(await a.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'))).toBe('#c061cb')
})

it('chats without a project, jumps between messages, and switches a skill off', async () => {
  a = await launch(model.settings())
  const { page, data } = a
  await button('New chat without a project').click()
  await page.getByText('What do you want to know?').waitFor()
  model.script = [[{ tool: 'write_file', args: { path: 'note.txt', content: 'kept' } }], Array.from({ length: 60 }, (_, i) => `Line ${i}`).join('\n\n'), 'two', 'three']
  await send(page, 'question one'); await waitIdle(page)
  await page.locator('.sidebar h2').getByText('Chats').waitFor()
  const [folder] = readdirSync(path.join(data, 'chats'))
  expect(existsSync(path.join(data, 'chats', folder!, 'note.txt'))).toBe(true)
  await send(page, 'question two'); await waitIdle(page)
  await send(page, 'question three'); await waitIdle(page)
  const first = page.locator('.user').filter({ hasText: 'question one' })
  const visible = () => first.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight })
  expect(await visible()).toBe(false)
  const marks = page.getByRole('navigation', { name: 'Your messages' })
  await marks.hover()
  snap('message-marks')
  await marks.getByRole('button', { name: 'question one' }).click()
  await expect.poll(visible).toBe(true)
  expect(JSON.stringify(model.requests.at(-1).messages[0])).toContain('grill-me')
  await openSettings(page, 'Plugins'); await page.getByRole('tab', { name: /^Skills/ }).click()
  await page.getByRole('switch', { name: 'Use grill-me' }).uncheck()
  snap('skills')
  await closeSettings(page)
  model.script = ['four']
  await send(page, 'question four'); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages[0])).not.toContain('grill-me')
})
