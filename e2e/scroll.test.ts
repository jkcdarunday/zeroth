import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, closeSettings, launch, newThread, openPane, openSettings, startDisplay, stopDisplay } from './harness'

let a: App
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(() => a?.close())

it('scrolls with the middle button, in the app and in the browser, and still closes tabs with it', async () => {
  const site = createServer((_, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Long</title><div style="height:9000px">Top</div>') })
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok))
  try {
    a = await launch({ providers: [] })
    const { page } = a, nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
    // Real events, since the scrolling is done outside the page.
    const mouse = (...x: (string | number)[]) => execFileSync('xdotool', x.map(String), { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' } })
    const at = await page.evaluate(() => ({ x: window.screenX, y: window.screenY }))
    const glide = async (x: number, y: number) => { mouse('mousemove', at.x + x, at.y + y); await nap(100); mouse('click', 2); await nap(150); for (const d of [20, 60, 110]) { mouse('mousemove', at.x + x, at.y + y + d); await nap(60) } await nap(700); mouse('click', 1); await nap(200) }
    await openSettings(page, 'Model providers')
    const top = () => page.evaluate(() => [...document.querySelectorAll('*')].reduce((n, e) => n + e.scrollTop, 0))
    const before = await top(); await glide(900, 500); const after = await top()
    expect(after).toBeGreaterThan(before + 100); await nap(300); expect(await top()).toBe(after)
    await closeSettings(page)
    await newThread(page); await openPane(page, 'Browser')
    await page.getByRole('textbox', { name: /address/i }).fill(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`); await page.keyboard.press('Enter')
    const inPage = () => a.app.evaluate(async ({ webContents }) => { const w = webContents.getAllWebContents().find((c) => c.getTitle() === 'Long'); return w ? (await w.executeJavaScript('scrollY')) as number : -1 })
    await expect.poll(inPage, { timeout: 15_000 }).toBe(0)
    await nap(500); await glide(1200, 500); expect(await inPage()).toBeGreaterThan(100)
    const tabs = page.locator('.thread-tabs > span'), n = await tabs.count()
    await tabs.first().click({ button: 'middle' }); await expect.poll(() => tabs.count()).toBe(n - 1)
  } finally { site.close() }
}, 60_000)
