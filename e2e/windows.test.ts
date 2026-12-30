import { execFileSync, spawn } from 'node:child_process'
import { Bus, Variant } from '../src/main/dbus'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, onTestFinished } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPane } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const other = async (part: string): Promise<Page> => {
  await expect.poll(() => a.app.windows().filter((w) => w.url().includes(part)).length).toBe(1)
  return a.app.windows().find((w) => w.url().includes(part))!
}
const call = (method: string, ...args: unknown[]) => a.page.evaluate(([m, x]) => (window as any).zeroth.invoke(m, x), [method, args] as const)

it('shows a thread in a window of its own, and chats from the small one', async () => {
  a = await launch({ ...model.settings(), pet: 'kestrel' })
  const { page } = a
  await newThread(page)
  model.script = ['Kestrels hover.']
  await send(page, 'tell me about kestrels')
  await waitIdle(page)
  await send(page, '/window')
  const alone = await other('#thread=')
  await alone.getByText('Kestrels hover.').waitFor()
  model.script = ['Up to 40 km/h of wind.']
  await alone.getByRole('textbox').fill('in how much wind?')
  await alone.getByRole('textbox').press('Enter')
  await alone.getByText('Up to 40 km/h of wind.').waitFor()
  await page.getByText('Up to 40 km/h of wind.').waitFor()
  await alone.getByLabel('Stay above other windows').click()
  await expect.poll(() => a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('#thread=') && w.isAlwaysOnTop()))).toBe(true)
  snap('thread-window')
  const quick = await other('#quick')
  await quick.getByRole('img', { name: 'Resting' }).waitFor()
  model.script = [[{ tool: 'ask_user', args: { question: 'Which one?', options: ['a', 'b'] } }], 'Fine.']
  await quick.getByLabel('Quick chat').fill('ask me something')
  await quick.getByLabel('Quick chat').press('Enter')
  await quick.getByRole('img', { name: 'Waiting for you' }).waitFor()
  snap('quick-chat')
  await quick.getByLabel('Hide').click()
  await expect.poll(() => a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('#quick'))!.isVisible())).toBe(false)
  // Choosing another one brings it back, and changes the one that is open. Closed, a click on the same one is enough.
  const seen = () => a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('#quick'))!.isVisible())
  await openSettings(page, 'Quick chat and pets')
  await page.getByRole('radio', { name: 'Cat' }).click(); await quick.locator('.pet.cat').waitFor(); await expect.poll(seen).toBe(true)
  await page.getByRole('radio', { name: 'Ghost' }).click(); await quick.locator('.pet.ghost').waitFor(); expect(await seen()).toBe(true)
  await quick.getByLabel('Hide').click(); await expect.poll(seen).toBe(false)
  await page.getByRole('radio', { name: 'Ghost' }).click(); await expect.poll(seen).toBe(true); await closeSettings(page)
  await alone.getByLabel('Open in the main window').click()
  await expect.poll(() => a.app.windows().length).toBe(2)
})

it('stays when the window is closed, where the desktop shows a tray', async () => {
  const bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1']), address = await new Promise<string>((ok) => bus.stdout.once('data', (d) => ok(String(d).trim())))
  // Stands for the desktop, which says that it shows icons.
  const tray = await Bus.open(address)
const send = (tray as any).send.bind(tray)
  ;(tray as any).send = (type: number, flags: number, fields: unknown, sig: string, args: unknown[]) => (type === 2 ? send(type, flags, fields, 'v', [new Variant('b', true)]) : send(type, flags, fields, sig, args))
  await tray.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'RequestName', 'su', ['org.kde.StatusNotifierWatcher', 0])
  const before = process.env.DBUS_SESSION_BUS_ADDRESS
  process.env.DBUS_SESSION_BUS_ADDRESS = address
  onTestFinished(() => { if (before === undefined) delete process.env.DBUS_SESSION_BUS_ADDRESS; else process.env.DBUS_SESSION_BUS_ADDRESS = before; tray.close(); bus.kill() })
  a = await launch({ ...model.settings(), background: false })
  await newThread(a.page)
  const shown = () => a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))
  await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(shown).toEqual([false])
  await call('showMain')
  await expect.poll(shown).toEqual([true])
  expect(await call('getState')).toMatchObject({ value: { settings: { keepRunning: true, trayTold: true } } })
})

it('quits with the keys from the settings, but not while keys are recorded', async () => {
  a = await launch(model.settings())
  const { page } = a, gone = new Promise<void>((ok) => a.app.once('close', () => ok()))
  await openSettings(page, 'Quick chat and pets')
  const field = page.getByPlaceholder('Press keys').last()
  await field.press('Control+q'); await expect.poll(() => field.inputValue()).toBe('Ctrl+Q'); await field.press('Backspace')
  await page.getByRole('heading', { name: 'Companion' }).click(); await page.keyboard.press('Control+n'); await page.waitForTimeout(300); await page.locator('.settings').waitFor()
  await page.keyboard.press('Control+q').catch(() => {}); await gone
})

it('quits when the window is closed and there is no tray', async () => {
  a = await launch(model.settings())
  const gone = new Promise((r) => a.app.process().once('exit', r))
  await a.app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0]!.close(), 50) })
  await gone
})

it('suggests messages, keeps notes, and helps with branches', async () => {
  a = await launch({ ...model.settings(), suggestions: { start: true, followUp: true }, memories: { use: true, create: true }, git: { branchPrefix: 'ada/', commitRules: 'Rhyme.', pullRules: 'Mention the weather.', forcePush: true } }, { 'a.txt': 'one\n' })
  const { page } = a, remote = mkdtempSync(path.join(tmpdir(), 'hk-remote-'))
  const git = (...x: string[]) => execFileSync('git', x, { cwd: a.workspace, encoding: 'utf8' })
  execFileSync('git', ['init', '-q', '--bare', remote]); git('remote', 'add', 'origin', remote); git('push', '-qu', 'origin', 'main')
  await newThread(page)
  await page.getByRole('button', { name: 'Write an AGENTS.md for this project' }).waitFor()
  snap('suggestions')
  await page.getByRole('button', { name: 'Find something to improve' }).click()
  expect(await page.getByRole('textbox', { name: 'Message' }).inputValue()).toContain('three small improvements')
  model.script = [[{ tool: 'write_file', args: { path: 'a.txt', content: 'two\n' } }], 'Changed it.', '- Run the tests\n2. "Commit this"\n']
  await send(page, 'change it')
  await waitIdle(page)
  await page.getByRole('button', { name: 'Commit this' }).waitFor({ timeout: 15_000 })
  snap('suggested-messages')
  model.script = ['- Prefers short files\n- always: Speaks Dutch']
  await send(page, '/memories now')
  await page.getByText('2 notes made.').waitFor()
  await send(page, '/memories')
  await expect.poll(() => page.getByLabel('Note', { exact: true }).count()).toBe(2)
  snap('memories')
  await page.keyboard.press('Escape')

  await openPane(page, 'Changes')
  await page.getByTitle('Create a branch here').click()
  expect(await page.getByLabel('Branch name').inputValue()).toBe('ada/')
  await page.getByLabel('Branch name').fill('ada/two'); await page.getByLabel('Branch name').press('Enter')
  await expect.poll(() => git('branch', '--show-current').trim()).toBe('ada/two')
  model.script = ['Two in time']
  await page.getByRole('button', { name: 'Write it for me' }).click()
  await expect.poll(() => page.getByLabel('Commit message').inputValue()).toBe('Two in time')
  expect(JSON.stringify(model.requests.at(-1))).toContain('Rhyme.')
  await page.getByRole('button', { name: 'Commit all' }).click()
  model.script = ['Count to two\n\nIt is sunny.']
  await page.getByRole('button', { name: 'Describe the branch' }).click()
  await expect.poll(() => page.getByLabel('Commit message').inputValue()).toContain('It is sunny.')
  expect(JSON.stringify(model.requests.at(-1))).toContain('Mention the weather.')
  expect(JSON.stringify(model.requests.at(-1))).toContain('Two in time')
  page.on('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: /^Push \d/ }).click()
  await page.getByText('Pushed.').waitFor()
  git('commit', '-q', '--amend', '-m', 'Two, amended')
  await page.locator('.pane, aside').getByRole('button', { name: 'Dismiss' }).last().click()
  await page.getByLabel('What to show').selectOption('branch')
  await page.getByRole('button', { name: /^Push \d/ }).click()
  await page.getByText('The remote has commits that are not here.').waitFor()
  await page.getByRole('button', { name: 'Force push' }).click()
  await page.getByText('Pushed, replacing what was there.').waitFor()
  expect(git('ls-remote', 'origin', 'ada/two').split('\t')[0]).toBe(git('rev-parse', 'HEAD').trim())

  await newThread(page)
  await send(page, 'hello')
  await waitIdle(page)
  expect(model.requests.some((r) => JSON.stringify(r).includes('Notes from earlier threads') && JSON.stringify(r).includes('Speaks Dutch'))).toBe(true)
})
