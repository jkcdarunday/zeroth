import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

const model = new FakeModel(), seen: string[] = []
const home = createServer((q, r) => { seen.push(q.url!); r.setHeader('access-control-allow-origin', '*'); r.end('private') })
let a: App
beforeAll(async () => { await startDisplay(); await model.start(); await new Promise<void>((r) => home.listen(0, '127.0.0.1', r)) })
afterAll(async () => { home.close(); model.stop(); await stopDisplay() })
afterEach(async () => { await a?.close(); model.script = [] })
/** Without the app's own search for model servers on this computer, which has nothing to do with the chat. */
const reached = () => seen.filter((u) => ['/', '/tool', '/fetch', '/image'].includes(u))
const at = () => `http://127.0.0.1:${(home.address() as AddressInfo).port}`
const results = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)

it('starts from the permissions, and keeps away from this computer', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  await page.getByRole('textbox', { name: /Message/ }).fill('Typed before')
  await page.getByRole('button', { name: 'Permissions' }).click(); await page.getByRole('menuitem', { name: /^Web only/ }).or(page.getByRole('menuitemradio', { name: /^Web only/ })).click()
  await page.getByText('What should I look up?').waitFor(); snap('web-only')
  expect(await page.getByRole('textbox', { name: /Message/ }).inputValue()).toBe('Typed before')
  model.script = [[{ tool: 'browser_open', args: { url: `${at()}/tool` } }, { tool: 'browser_open', args: { url: 'file:///etc/passwd' } }, { tool: 'shell', args: { command: 'id' } }], 'No way.']
  await send(page, 'Look around'); await page.getByText('No way.').waitFor(); await waitIdle(page)
  const [near, file, shell] = results()
  expect(near).toContain('only uses the web'); expect(file).toContain('opens web pages only'); expect(shell).toContain('no tool named "shell"')
  expect(reached()).toEqual([])
  await page.getByText('web only', { exact: true }).waitFor()
}, 60_000)

/** Opens a page of the real web, which then tries by itself to reach this computer. */
it.skipIf(!process.env.LIVE_WEB)('stops pages that reach for this computer, and shares no sign-ins', async () => {
  a = await launch(model.settings())
  const { page } = a
  await a.app.evaluate(({ session }) => session.fromPartition('persist:zeroth-browser').cookies.set({ url: 'https://example.com', name: 'signed', value: 'in', expirationDate: Date.now() / 1000 + 999 }))
  await newThread(page)
  await page.getByRole('button', { name: 'Permissions' }).click(); await page.getByRole('menuitem', { name: /^Web only/ }).or(page.getByRole('menuitemradio', { name: /^Web only/ })).click()
  await page.getByText('What should I look up?').waitFor()
  model.script = [[{ tool: 'browser_open', args: { url: 'https://example.com' } }], 'Open.']
  await send(page, 'Open it'); await page.getByText('Open.', { exact: true }).waitFor(); await waitIdle(page)
  expect(results()[0]).toContain('Example Domain')
  const got = await a.app.evaluate(async ({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('https://example.com'))!
    return wc.executeJavaScript(`Promise.all([document.cookie, fetch(${JSON.stringify(url)}+'/fetch').then((r) => r.text(), (e) => 'blocked'), fetch('https://example.com/').then((r) => r.status, () => 'blocked'), new Promise((ok) => { const i = new Image(); i.onload = i.onerror = () => ok('tried'); i.src = ${JSON.stringify(url)} + '/image' })])`) as Promise<unknown[]>
  }, at())
  expect(got).toEqual(['', 'blocked', 200, 'tried']); expect(reached()).toEqual([])
  // Chromium has rules of its own for that, so also without a page: only ours stop this.
  const direct = await a.app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('https://example.com'))!.loadURL(url).then(() => 'loaded', (e: Error) => e.message), at())
  expect(direct).toContain('ERR_BLOCKED_BY_CLIENT'); expect(reached()).toEqual([])
}, 90_000)
