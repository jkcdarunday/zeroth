import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, overPage, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App
const model = new FakeModel()
beforeAll(async () => { await startDisplay(); await model.start() })
afterAll(() => { stopDisplay(); model.stop() })
afterEach(() => a?.close())

it('gives narrow panels the desktop layout, and the agent still clicks and sees right', async () => {
  const site = createServer((_, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>Wide</title><meta name=viewport content="width=device-width"><style>body{margin:0;height:4000px;font:14px sans-serif} .d{display:none} @media(min-width:1000px){.d{display:block}.m{display:none}} button{position:absolute;left:820px;top:1500px;width:60px;height:24px}</style><h1 class=m>Phone layout</h1><h1 class=d>Desktop layout</h1><button onclick="document.title='Hit'">Go</button>`) })
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok))
  try {
    a = await launch(model.settings()); const { page } = a, url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`
    await newThread(page); await openPane(page, 'Browser')
    await page.getByRole('textbox', { name: /address/i }).fill(url); await page.keyboard.press('Enter')
    const now = () => a.app.evaluate(async ({ webContents }, u) => { const w = webContents.getAllWebContents().filter((c) => c.getURL() === u).at(-1); return w ? { title: w.getTitle(), zoom: w.getZoomFactor(), ...(await w.executeJavaScript('({ w: innerWidth, text: [...document.querySelectorAll("h1")].find((h) => h.offsetParent).textContent })')) as { w: number; text: string } } : undefined }, url)
    await expect.poll(async () => (await now())?.text, { timeout: 15_000 }).toBe('Desktop layout'); const wide = (await now())!; expect(wide.w).toBeGreaterThan(1000); expect(wide.zoom).toBeLessThan(.95)
    await page.waitForTimeout(500); await page.screenshot({ path: '.artifacts/tour/wide-1.png' })
    // By hand, on top of that, and back.
    const more = page.locator('.browser').getByRole('button', { name: 'More', exact: true }), high = await page.locator('.browser .page').boundingBox()
    await more.click(); const menu = await overPage(a); await menu.getByRole('button', { name: 'Larger' }).click(); await expect.poll(async () => (await now())!.zoom).toBeCloseTo(wide.zoom * 1.1, 1)
    await menu.getByTitle('Reset').click(); await expect.poll(async () => (await now())!.zoom).toBeCloseTo(wide.zoom, 2)
    await page.waitForTimeout(400); snap('browser-menu-over-page')
    // It lies over the page, which stays where it is.
    expect(await page.locator('.browser .page').boundingBox()).toEqual(high)
    await menu.getByRole('button', { name: /^Desktop layout/ }).click(); await expect.poll(async () => (await now())!.text).toBe('Phone layout')
    await more.click(); await menu.getByRole('button', { name: /^Desktop layout/ }).click(); await expect.poll(async () => (await now())!.text).toBe('Desktop layout')
    // The agent, in the page the user sees.
    model.script = [
      [{ tool: 'browser_open', args: { url } }], [{ tool: 'browser_view', args: { zoom: 60 } }], [{ tool: 'browser_scroll', args: { direction: 'down', pixels: 1000 } }], [{ tool: 'browser_screenshot', args: {} }],
      // The middle of the button, on a picture that is a little smaller than the page.
      (body: any) => { const [, w] = /The picture is (\d+)x/.exec(JSON.stringify(body.messages))!, k = Number(w) / Number(/It is (\d+) by/.exec(JSON.stringify(body.messages))![1]); return [{ tool: 'browser_click', args: { x: Math.round(850 * k), y: Math.round(512 * k) } }] },
      (() => 'Done.') as never,
    ]
    await send(page, 'Look at the page.'); await waitIdle(page, 40_000)
    const said = model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).slice(0, 300))
    const picture = /data:image\/\w+;base64,([A-Za-z0-9+/=]+)/.exec(JSON.stringify(model.requests.at(-1).messages)); if (picture) writeFileSync('.artifacts/tour/wide-3.jpg', Buffer.from(picture[1]!, 'base64'))
    expect(said[2]).toContain('Scrolled: 1000 of'); expect(said[4]).toContain('Page: Hit')
    expect(said[1]).toMatch(/shown at 60%\. It is \d{4} by/)
  } finally { site.close() }
}, 90_000)
