import { execFileSync } from 'node:child_process'
import { type Server, createServer } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, DISPLAY, launch, newThread, openPane, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel, site: Server
const at = 'http://127.0.0.1:47894'
beforeAll(async () => {
  await startDisplay(); model = new FakeModel(); await model.start()
  site = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>${q.url}</title><body style="margin:0;height:3000px"><a href="/linked" style="display:block;font-size:60px">Link</a><input id="name">`) })
  await new Promise<void>((r) => site.listen(47894, '127.0.0.1', () => r()))
  a = await launch({ ...model.settings(), permissionMode: 'full' })
}, 60_000)
afterAll(async () => { await a?.close(); site?.close(); await stopDisplay() })

// Keys and clicks of the real kind: those of a test go to the page whatever has the keyboard.
const x = (...args: (string | number)[]) => execFileSync('xdotool', args.map(String), { env: { ...process.env, DISPLAY } })
const holder = () => a.app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL() ?? '')
async function click(px: number, py: number) { const [l, t, r] = await a.page.evaluate(() => [screenX, screenY, devicePixelRatio] as const); x('mousemove', Math.round((l + px) * r), Math.round((t + py) * r), 'click', 1); await a.page.waitForTimeout(200) }

it('leaves the keyboard with the user while the agent browses', async () => {
  const { page } = a, box = page.getByRole('textbox', { name: 'Message' })
  await newThread(page); await openPane(page, 'Browser')
  let go = () => {}; const wait = new Promise<void>((r) => { go = r })
  model.script = [async () => { await wait; return [{ tool: 'browser_open', args: { url: `${at}/one` } }] }, [{ tool: 'browser_screenshot', args: {} }], [{ tool: 'browser_open', args: { url: `${at}/two` } }], 'Done.']
  await box.fill('go'); await box.press('Enter'); const b = (await box.boundingBox())!; await click(b.x + 60, b.y + 12)
  go(); for (let i = 0; i < 20; i++) { x('key', String(i % 10)); await page.waitForTimeout(120) }
  await waitIdle(page); expect(await box.inputValue()).toBe('01234567890123456789'); await box.fill('')
  // What hid the picture being taken is gone again.
  await expect.poll(() => a.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().flatMap((w) => w.contentView.children).filter((v) => 'webContents' in v && (v as any).webContents.getURL().startsWith('data:text/html,<style>')).map((v) => v.getBounds().x > 20_000)), { timeout: 5000 }).toEqual([true])
})

it('gives it to the page when the user goes there', async () => {
  const { page } = a, address = page.getByRole('textbox', { name: 'Address' })
  const r = (await address.boundingBox())!; await click(r.x + 40, r.y + r.height / 2); await address.fill(`${at}/typed`); x('key', 'Return')
  await expect.poll(holder, { timeout: 8000 }).toBe(`${at}/typed`)
  const p = (await page.locator('.page').first().boundingBox())!; await click(p.x + 40, p.y + 25)
  await expect.poll(holder, { timeout: 8000 }).toBe(`${at}/linked`)
})
