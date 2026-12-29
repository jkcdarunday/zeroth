import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, type Frame, chromium } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { LinkAddress } from '../src/core/editorLink'
import { Wire } from '../src/core/wire'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
const after: (() => unknown)[] = []
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { for (const f of after.splice(0).reverse()) await f(); await a?.close(); model.stop() })
const link = () => JSON.parse(readFileSync(path.join(a.data, 'editor.json'), 'utf8')) as LinkAddress
const last = () => JSON.stringify(model.requests.at(-1).messages.at(-1))

/** An editor with nothing but the connection. */
async function pretend(hello: object) {
  const opened: unknown[][] = []
  const socket = connect(link().address)
  await new Promise((ok, no) => socket.once('connect', ok).once('error', no))
  const wire = new Wire(socket, socket, { call: async (method, args) => { opened.push([method, ...args]) } })
  after.push(() => wire.close())
  await wire.call('hello', [hello])
  return { wire, opened }
}

it('shares threads and what is open with an editor, and nobody else', async () => {
  a = await launch({ ...model.settings(), privateFiles: ['.env'] }, { 'src/kestrel.ts': 'export const speed = 80\n', 'src/other.ts': '' })
  const { page, workspace } = a
  await newThread(page)
  expect(statSync(path.join(a.data, 'editor.json')).mode & 0o777).toBe(0o600)
  await expect(pretend({ token: 'wrong', name: 'x' })).rejects.toThrow('Not allowed')
  const { wire, opened } = await pretend({ token: link().token, name: 'Test editor', folders: [workspace] })
  await wire.call('context', [{ file: path.join(workspace, 'src/kestrel.ts'), open: [path.join(workspace, 'src/kestrel.ts'), path.join(workspace, 'src/other.ts'), '/etc/passwd'], selection: { from: 1, to: 1, text: 'speed = 80' } }])
  await page.getByRole('button', { name: '1 line' }).waitFor()
  model.script = ['Fast.', 'Again.', 'Alone.']
  await send(page, 'what is this?'); await waitIdle(page)
  expect(last()).toContain('looking at src/kestrel.ts'); expect(last()).toContain('speed = 80'); expect(last()).toContain('src/other.ts')
  expect(last()).not.toContain('passwd')
  await page.getByText('Open in Test editor', { exact: true }).waitFor()
  // Nothing new to tell the second time, and nothing at all once switched off.
  await send(page, 'and now?'); await waitIdle(page)
  expect(last()).not.toContain('kestrel')
  await page.getByRole('button', { name: '1 line' }).click()
  await wire.call('context', [{ file: path.join(workspace, 'src/other.ts'), open: [] }])
  await send(page, 'and this?'); await waitIdle(page)
  expect(last()).not.toContain('other.ts')
  // It may follow and talk, but not change settings.
  const state = await wire.call<any>('api', ['getState', []])
  expect(state.threads).toHaveLength(1)
  expect(JSON.stringify(state)).not.toContain(model.url)
  await expect(wire.call('api', ['saveSettings', [state.settings]])).rejects.toThrow('only on the computer itself')
  // Files from the app appear in the editor.
  await page.evaluate(([id]) => (window as any).zeroth.invoke('openInEditor', [id, 'src/kestrel.ts', 1]), [state.threads[0].id])
  expect(opened).toContainEqual(['open', path.join(workspace, 'src/kestrel.ts'), 1])
  // Commands of the agent cannot reach the connection.
  model.script = [[{ tool: 'shell', args: { command: `ls ${a.data} | wc -l; cat ${a.data}/editor.json` } }], 'ok']
  await send(page, 'look'); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).not.toContain(link().token)
  await a.app.close()
  expect(existsSync(path.join(a.data, 'editor.json'))).toBe(false)
})

const codium = process.env.EDITOR_BIN ?? path.resolve('local/references/vscodium/app/bin/codium')
const vsix = path.resolve('release/zeroth-editor.vsix')
it.skipIf(!existsSync(codium) || !existsSync(vsix))('works in a real editor', async () => {
  a = await launch(model.settings(), { 'src/kestrel.ts': 'export const speed = 80\nexport const height = 30\n' })
  const { workspace } = a
  const home = mkdtempSync(path.join(tmpdir(), 'hk-editor-')), dirs = [`--user-data-dir=${home}/data`, `--extensions-dir=${home}/ext`]
  after.push(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(`${home}/data/User`, { recursive: true })
  writeFileSync(`${home}/data/User/settings.json`, JSON.stringify({ 'zeroth.dataFolder': a.data, 'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'window.titleBarStyle': 'custom', 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', 'extensions.autoCheckUpdates': false, 'workbench.secondarySideBar.defaultVisibility': 'hidden' }))
  execFileSync(codium, ['--no-sandbox', ...dirs, '--install-extension', vsix], { stdio: 'ignore' })
  const child: ChildProcess = spawn(path.join(path.dirname(codium), '../codium'), ['--no-sandbox', ...dirs, '--remote-debugging-port=9334', '--disable-gpu', workspace, path.join(workspace, 'src/kestrel.ts')], { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' }, stdio: 'ignore' })
  after.push(async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone })
  let browser: Browser | undefined
  await expect.poll(async () => { browser ??= await chromium.connectOverCDP('http://127.0.0.1:9334').catch(() => undefined); return !!browser?.contexts()[0]?.pages().length }, { timeout: 30_000 }).toBe(true)
  after.push(() => browser!.close())
  const win = browser!.contexts()[0]!.pages()[0]!
  await win.locator('.monaco-editor').first().waitFor({ timeout: 30_000 })
  await win.locator('.activitybar [aria-label^="zeroth" i]').first().click()
  let chat: Frame | undefined
  await expect.poll(async () => { for (const f of win.frames()) if (await f.locator('.sidebar .new, .app').count().catch(() => 0)) chat = f; return !!chat }, { timeout: 30_000 }).toBe(true)
  // A new thread in the folder of the editor; the app sees it too.
  await win.locator('.monaco-editor').first().click()
  await win.keyboard.press('F1')
  await win.keyboard.type('Zeroth: New thread in this folder'); await win.keyboard.press('Enter')
  const box = chat!.getByRole('textbox', { name: 'Message' })
  await box.waitFor()
  await win.locator('.monaco-editor .view-line').first().click()
  await win.keyboard.press('Home'); await win.keyboard.press('Shift+End')
  await win.keyboard.press('Control+Alt+l')
  await chat!.getByRole('button', { name: 'src/kestrel.ts:1-1', exact: true }).waitFor()
  model.script = [[{ tool: 'write_file', args: { path: 'made.ts', content: 'export {}' } }], 'Made in the editor.']
  await box.fill('make a file')
  await box.press('Enter')
  await chat!.getByText('Made in the editor.').waitFor()
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('export const speed = 80')
  expect(JSON.stringify(model.requests.at(-1).messages)).not.toContain('height = 30')
  await a.page.locator('.sidebar').getByText('make a file').first().click()
  await a.page.getByText('Made in the editor.').waitFor()
  await a.page.getByRole('button', { name: /^(Editor|1 line)$/ }).waitFor()
  await a.page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
  await win.bringToFront()
  snap('in-the-editor')
  // A file opened in the app appears there.
  const id = await a.page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.threads[0].id)
  await a.page.evaluate(([t]) => (window as any).zeroth.invoke('openInEditor', [t, 'made.ts', 1]), [id])
  await win.locator('.tab', { hasText: 'made.ts' }).waitFor()
  // The thread as a tab next to the files, and a whole file for its message.
  const command = async (name: string) => { await win.locator('.monaco-editor').first().click(); await win.keyboard.press('F1'); await win.keyboard.type(`Zeroth: ${name}`); await win.keyboard.press('Enter') }
  await command('Show this thread as a tab')
  let tab: Frame | undefined
  await expect.poll(async () => { for (const f of win.frames()) if (f !== chat && await f.getByText('Made in the editor.').count().catch(() => 0)) tab = f; return !!tab }, { timeout: 30_000 }).toBe(true)
  await win.locator('.tab', { hasText: 'make a file' }).waitFor()
  await command('Add the file to the message')
  await tab!.getByRole('button', { name: /made\.ts/ }).first().waitFor()
  snap('thread-as-a-tab')
})
