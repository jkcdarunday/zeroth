import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, openPane, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, base: string, site: Server, here: string
const model = new FakeModel()
beforeAll(async () => {
  await startDisplay(); await model.start()
  // Says who is signed in, and signs in under /as/NAME.
  site = createServer((req, res) => {
    const as = /^\/as\/(\w+)/.exec(req.url!)?.[1], who = as ?? /who=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'nobody'
    res.setHeader('content-type', 'text/html'); if (as) res.setHeader('set-cookie', `who=${as}; Path=/; Max-Age=99999`)
    res.end(`<title>I am ${who}</title><h1>${who}</h1>`)
  })
  await new Promise<void>((r) => site.listen(0, r)); here = `http://localhost:${(site.address() as AddressInfo).port}`
})
beforeEach(() => { base = mkdtempSync(path.join(tmpdir(), 'hk-own-')) })
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/own-browser.png' }).catch(() => {}); await a?.close(); rmSync(base, { recursive: true, force: true }) })
afterAll(() => { model.stop(); site.close(); site.closeAllConnections(); stopDisplay() })

it('keeps the sign-ins of a project apart', async () => {
  const work = path.join(base, 'work'), home = path.join(base, 'home'); mkdirSync(work); mkdirSync(home)
  a = await launch({ ...model.settings(), recentWorkspaces: [work, home], projects: { [work]: { actions: [] }, [home]: { actions: [] } } }); let { page } = a; page.setDefaultTimeout(8000)
  const open = async (name: string, say: string) => {
    await page.locator('.project-row', { hasText: name }).hover(); await page.getByRole('button', { name: `New thread in ${name}` }).click()
    await page.locator('.start-strip').getByText(name).waitFor(); await send(page, say); await waitIdle(page); await openPane(page, 'Browser')
  }
  const visit = async (to: string) => { const bar = page.getByLabel('Address'); await bar.fill(here + to); await bar.press('Enter') }
  const am = (who: string) => page.getByRole('tab', { name: `I am ${who}` }).waitFor()
  const go = async (say: string) => { await page.locator('.sidebar').getByText(say, { exact: true }).click(); await page.locator('.chat .heading').getByText(say, { exact: true }).waitFor() }
  const panel = async () => { const show = page.getByRole('button', { name: 'Show the side panel' }); if (await show.count()) await show.click() }
  const own = async (on: boolean) => { await openSettings(page, 'Projects'); await page.getByLabel('Project', { exact: true }).selectOption(work); await page.getByRole('switch', { name: 'Own browser data' }).setChecked(on); await page.waitForTimeout(500); if (on) snap('own-browser-data'); expect(await page.getByRole('alert').allInnerTexts()).toEqual([]); await closeSettings(page) }

  // Closing a page that still loads is no error.
  await open('home', 'Closing'); await visit('/slow'); await page.waitForTimeout(100); await page.getByRole('button', { name: /^Close (tab|I am|New)/ }).first().click(); await page.waitForTimeout(900); expect(await page.getByRole('alert').allInnerTexts()).toEqual([])
  // Shared at first.
  await open('home', 'At home'); await visit('/as/ada'); await am('ada')
  await open('work', 'At work'); await visit('/'); await am('ada')
  // Its open page is loaded again, signed out.
  await own(true); await am('nobody')
  await visit('/as/boss'); await am('boss'); await visit('/'); await am('boss')
  await go('At home'); await visit('/'); await am('ada')
  // The agent works there as well.
  await go('At work'); model.script = [[{ tool: 'browser_navigate', args: { url: `${here}/?again` } }], 'Seen.']; await send(page, 'Look'); await waitIdle(page); await am('boss')
  await page.locator('.chat').getByText('Seen.').waitFor()
  // Both are still there after a restart.
  await page.waitForTimeout(1500); await a.restart(); page = a.page; page.setDefaultTimeout(8000)
  await go('At work'); await panel(); await visit('/'); await am('boss')
  await page.locator('.chat').getByText('Seen.').waitFor()
  await go('At home'); await panel(); await visit('/'); await am('ada')
  // Without the setting it shares again, and has its own back when it is on again.
  await go('At work'); await own(false); await am('ada'); await own(true); await am('boss')
  // Clearing the cookies in the settings means all of them.
  const invoke = (m: string, ...args: unknown[]) => page.evaluate(async ([m, args]) => (await (window as any).zeroth.invoke(m, args)).value, [m, args] as const)
  expect(await invoke('browserCookies')).toEqual([{ site: 'localhost', count: 2 }])
  // Its sign-ins go with the project.
  await page.locator('.project-row', { hasText: 'work' }).click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Remove project' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Remove project' }); await dialog.getByText('Its cookies and sign-ins in the browser are deleted.').waitFor(); await dialog.getByRole('button', { name: 'Remove project' }).click(); await dialog.waitFor({ state: 'hidden' })
  await expect.poll(() => invoke('browserCookies')).toEqual([{ site: 'localhost', count: 1 }])
  const left = await a.app.evaluate(async ({ session, app }) => { const fs = process.getBuiltinModule('node:fs'), dirs = fs.readdirSync(`${app.getPath('userData')}/Partitions`).filter((d) => /^zeroth-browser-/.test(d)); return Promise.all(dirs.map(async (d) => (await session.fromPartition(`persist:${d}`).cookies.get({})).length)) })
  expect(left).toEqual([0])
})
