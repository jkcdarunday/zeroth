import { expect } from 'vitest'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { type ElectronApplication, type Page, _electron, chromium } from 'playwright-core'

/** Own hidden display, so tests never touch the desktop a person may be using. */
export const DISPLAY = process.env.E2E_DISPLAY ?? ':98'
let xvfb: ChildProcess | undefined
export async function startDisplay() {
  xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', `${process.env.E2E_SIZE ?? '1600x1000'}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' })
  await new Promise((r) => setTimeout(r, 800))
}
export const stopDisplay = () => void xvfb?.kill()

export interface App { app: ElectronApplication; page: Page; data: string; workspace: string; close(): Promise<void>; restart(): Promise<void> }

/** Phones take several GB, which is too much where the temporary folder is in memory. What a run left that was cut off goes first. */
function onDisk(): string {
  const home = path.join(homedir(), '.cache/zeroth-tests'); mkdirSync(home, { recursive: true })
  for (const f of readdirSync(home)) if (Date.now() - statSync(path.join(home, f)).mtimeMs > 6 * 3600_000) rmSync(path.join(home, f), { recursive: true, force: true })
  return home
}
export async function launch(settings: object, files: Record<string, string> = {}, port?: number, args: string[] = [], prepare?: (data: string) => void): Promise<App> {
  const data = mkdtempSync(path.join('android' in settings ? onDisk() : tmpdir(), 'hk-e2e-data-'))
  const outer = mkdtempSync(path.join(tmpdir(), 'hk-e2e-ws-')), workspace = path.join(outer, process.env.E2E_PROJECT ?? '')
  mkdirSync(workspace, { recursive: true })
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ recentWorkspaces: [workspace], trustNew: true, welcomed: true, sidebar: { recents: 'chats' }, ...settings }))
  prepare?.(data)
  const git = (...a: string[]) => execFileSync('git', a, { cwd: workspace })
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'Test')
  for (const [name, body] of Object.entries({ 'README.md': '# Test\n', ...files })) {
    mkdirSync(path.dirname(path.join(workspace, name)), { recursive: true })
    writeFileSync(path.join(workspace, name), body)
  }
  git('add', '-A'); git('commit', '-qm', 'init')
  const start = async () => {
    // Started like a user would, apart from a debugging port to look inside. Playwright's own way of
    // starting makes every page believe that it is automated.
    if (port) {
      const child = spawn(path.resolve('node_modules/electron/dist/electron'), ['.', `--remote-debugging-port=${port}`], { env: { ...process.env, DISPLAY, ZEROTH_DATA_DIR: data }, stdio: 'ignore' })
      // Attaching before the window has loaded can leave it paused for good, so look from outside first.
      const loaded = () => fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l: { url: string }[]) => l.some((t) => t.url.startsWith('file:')), () => false)
      const until = Date.now() + 20_000
      while (!(await loaded())) {
        if (Date.now() > until) { child.kill(); throw new Error('The window did not load') }
        await new Promise((r) => setTimeout(r, 100))
      }
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
      const page = browser.contexts()[0]!.pages().find((p) => p.url().startsWith('file:'))!
      await page.waitForSelector('.app')
      const app = { close: async () => { await browser.close(); if (child.exitCode !== null || child.signalCode) return; const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone } } as unknown as ElectronApplication
      return { app, page }
    }
    const app = await _electron.launch({
      // ZEROTH_APP tests a packaged build instead.
      ...(process.env.ZEROTH_APP ? { executablePath: process.env.ZEROTH_APP, args } : { executablePath: path.resolve('node_modules/electron/dist/electron'), args: ['.', ...args] }),
      env: { ...process.env, DISPLAY, ZEROTH_DATA_DIR: data } as Record<string, string>,
    })
    const page = await app.firstWindow()
    await page.waitForSelector('.app')
    return { app, page }
  }
  const self: App = {
    ...(await start()), data, workspace,
    async close() {
      await self.app.close()
      rmSync(data, { recursive: true, force: true })
      rmSync(outer, { recursive: true, force: true })
    },
    async restart() {
      await self.app.close()
      Object.assign(self, await start())
    },
  }
  return self
}

/** What the system's window for folders answers from now on. */
export const choose = (a: App, folder: string) => a.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never }, folder)
export async function newThread(page: Page) {
  await page.locator('.sidebar').getByRole('button', { name: 'New thread', exact: true }).click()
  // The previous thread stays on screen until the new one has opened.
  await page.locator('.chat.fresh').waitFor()
}
/** Opens one of the places that the sidebar keeps under "More". */
export async function openPlace(page: Page, name: 'Scheduled' | 'Pull requests') {
  await page.getByRole('button', { name: 'More places' }).click()
  await page.getByRole('menuitem', { name }).click()
}
/** Shows something in the side panel, through its page of choices. */
export async function openPane(page: Page, name: 'Browser' | 'Changes' | 'Files' | 'Terminal' | 'Plan' | 'Side chat' | 'Android') {
  const show = page.getByRole('button', { name: 'Show the side panel' })
  if (await show.count()) await show.click()
  const card = page.locator('.new-tab .cards').getByRole('button', { name, exact: true })
  if (!(await card.count())) await page.locator('.strip').getByRole('button', { name: 'New tab', exact: true }).click()
  await card.click()
}
/** The view that menus of the browser are drawn in when a page is shown. */
export async function overPage(a: App): Promise<Page> {
  const find = () => a.app.windows().find((w) => w.url() === 'about:blank')
  await expect.poll(() => !!find(), { timeout: 10_000 }).toBe(true)
  return find()!
}
export async function send(page: Page, text: string) {
  const box = page.getByRole('textbox', { name: /Message/ })
  await box.fill(text)
  await box.press('Enter')
  // Otherwise waitIdle could see the idle state from before the run started.
  await page.locator('.chat:not([data-status=idle])').waitFor({ timeout: 3000 }).catch(() => {})
}
export const waitIdle = (page: Page, timeout = 240_000) => page.locator('[data-status=idle]').waitFor({ timeout })

/** Numbered progress screenshot of the whole window, native browser view included. One per name; SNAP=1 takes it again. */
export function snap(name: string) {
  // The pictures are kept outside the repository. Without that folder there is nothing to do.
  if (!existsSync('local')) return
  const dir = 'local/references/progress'
  mkdirSync(dir, { recursive: true })
  if (!process.env.SNAP && readdirSync(dir).some((f) => f.slice(4) === `${name}.png`)) return
  const last = Math.max(0, ...readdirSync(dir).map((f) => Number(/^\d{3}/.exec(f)?.[0] ?? 0)))
  const file = `${dir}/${String(last + 1).padStart(3, '0')}-${name}.png`
  execFileSync('sleep', ['0.4']) // let the last change paint
  execFileSync('scrot', ['-o', file], { env: { ...process.env, DISPLAY } })
}

/** Changes hold at once, so there is nothing to save. */
export async function openSettings(page: Page, name: string) {
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.settings > nav').getByRole('button', { name, exact: true }).click()
}
export async function closeSettings(page: Page) {
  await page.getByRole('button', { name: 'Back to Zeroth' }).click()
  await page.locator('.settings').waitFor({ state: 'detached' })
}
