import { createServer } from 'node:http'
import { type Browser, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, b: Browser, p: Page, model: FakeModel
beforeAll(async () => {
  await startDisplay(); model = new FakeModel(); await model.start()
  a = await launch({ ...model.settings(), suggestions: { start: true, followUp: true }, remoteControl: { on: true, anywhere: false, address: '127.0.0.1', port: 27881, https: false, cert: '', key: '', may: ['files', 'browser'] } })
  await newThread(a.page); model.script = ['```ts\nexport default defineConfig({ build: { outDir: "dist/app", emptyOutDir: true, sourcemap: "hidden" } })\n```']; await send(a.page, 'Say hello'); await waitIdle(a.page)
  const link = await a.page.evaluate(async () => (await (window as any).zeroth.invoke('pairDevice', [])).value.url as string)
  b = await chromium.launch({ executablePath: '/usr/bin/chromium' })
  p = await (await b.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage()
  p.setDefaultTimeout(6000); a.page.setDefaultTimeout(6000); await p.goto(link); await p.reload(); await p.getByRole('button', { name: 'Pair this device' }).click(); await p.locator('.thread .open').first().waitFor()
}, 60_000)
afterAll(async () => { await b?.close(); await a?.close(); await stopDisplay() })

/** A finger that goes from one place to another. `hold` is called before it is lifted. */
async function swipe(x: number, y: number, dx: number, dy = 0, hold?: () => Promise<unknown>) {
  const cdp = await p.context().newCDPSession(p), touch = (type: string, n: number) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchMove', touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx * n, y: y + dy * n }] })
  await touch('touchStart', 0); for (let i = 1; i <= 10; i++) { await touch('touchMove', i / 10); await p.waitForTimeout(12) }
  await hold?.(); await touch('touchEnd', 1); await p.waitForTimeout(450)
}
const list = () => p.locator('.sidebar').isVisible(), pane = () => p.locator('.pane').isVisible()

it('goes between list, thread and side panel with swipes', async () => {
  await p.locator('.thread .open').first().tap(); await p.locator('.composer').waitFor(); await p.waitForTimeout(400); expect(await list()).toBe(false)
  // Up and down only scrolls, and a short way is not far enough.
  await swipe(200, 300, 20, 200); await swipe(100, 250, 60, 0, () => p.waitForTimeout(300)); expect(await list()).toBe(false)
  // A second finger takes it back, and swipes go on working.
  const cdp = await p.context().newCDPSession(p), touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...xs: number[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((x, id) => ({ x, y: 540, id })) })
  await touch('touchStart', 60); await touch('touchMove', 120); await touch('touchMove', 200); await touch('touchStart', 200, 300); await touch('touchEnd'); await expect.poll(list, { timeout: 4000 }).toBe(false)
  // Code that is longer than the screen moves first.
  const code = (await p.locator('.timeline pre').first().boundingBox())!
  await swipe(300, code.y + code.height / 2, -200); expect(await pane()).toBe(false)
  await swipe(60, 540, 260, 0, async () => { expect(await list()).toBe(true); await p.screenshot({ path: '.artifacts/mob/swipe.png' }) })
  expect(await list()).toBe(true); expect(await p.locator('.composer').isVisible()).toBe(false)
  // Both come along while the finger is still down, and go back when it turns round.
  const left = (of: string) => p.locator(of).evaluate((e) => Math.round(e.getBoundingClientRect().left))
  await swipe(330, 600, -200, 0, async () => { const x = await left('.stage'); expect(x).toBeGreaterThan(150); expect(x).toBeLessThan(250); await p.screenshot({ path: '.artifacts/mob/back.png' }) }); await p.locator('.composer').waitFor(); expect(await left('.stage')).toBe(0)
  await swipe(330, 540, -100, 0, async () => { expect(await left('.pane')).toBeGreaterThan(250); await p.waitForTimeout(200) }); expect(await pane()).toBe(false)
  await swipe(300, 540, -220, 0, async () => { const x = await left('.pane'); expect(x).toBeGreaterThan(120); expect(x).toBeLessThan(250); await p.screenshot({ path: '.artifacts/mob/pane.png' }) }); expect(await pane()).toBe(true); expect(await left('.pane')).toBe(0); await swipe(60, 600, 260); expect(await pane()).toBe(false); expect(await list()).toBe(false)
})

it('has no text that is smaller than in other apps', async () => {
  const small = () => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('.app *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && e.checkVisibility({ visibilityProperty: true }) && parseFloat(getComputedStyle(e).fontSize) < 14).map((e) => `${getComputedStyle(e).fontSize} ${e.textContent!.slice(0, 30)}`))
  expect(await small()).toEqual([]); await swipe(60, 540, 260); expect(await small()).toEqual([])
  expect(await p.locator('.thread .button-text').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16); await swipe(330, 600, -260); await p.locator('.composer').waitFor()
})

it('has the cursor right behind the text', async () => {
  await p.getByRole('textbox', { name: 'Message' }).fill('A message of some length to see')
  const sizes = await p.evaluate(() => [...document.querySelectorAll('.typed > *')].map((e) => { const s = getComputedStyle(e); return `${s.font} ${s.letterSpacing} ${s.padding}` }))
  expect(sizes).toHaveLength(2); expect(sizes[0]).toBe(sizes[1])
  await p.screenshot({ path: '.artifacts/mob/typed.png' }); await p.getByRole('textbox', { name: 'Message' }).fill('')
})

it('closes a menu that is pulled down', async () => {
  await p.getByRole('button', { name: 'Add', exact: true }).tap(); const box = p.locator('.menu-box'); await box.waitFor(); await p.waitForTimeout(300); await p.screenshot({ path: '.artifacts/mob/menu.png' })
  const at = (await box.boundingBox())!; await swipe(200, at.y + 12, 0, 30, () => p.waitForTimeout(300)); expect(await box.count()).toBe(1)
  await swipe(200, at.y + 12, 0, 260); expect(await box.count()).toBe(0)
  await swipe(60, 540, 260); await p.screenshot({ path: '.artifacts/mob/list.png' })
})

it('taps and scrolls a page of the computer where the finger is', async () => {
  const site = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<body style="margin:0;height:4000px"><button style="position:absolute;left:60%;top:300px;width:120px;height:60px" onclick="document.title=\'tapped\'">Tap</button><p style="position:absolute;top:500px;left:20px;font-size:40px;margin:0;white-space:nowrap">Seventeen friendly elephants</p>') })
  await new Promise<void>((r) => site.listen(47898, '127.0.0.1', () => r()))
  const inside = (js: string) => a.app.evaluate(({ webContents }, js) => webContents.getAllWebContents().find((w) => w.getURL().includes('47898'))!.executeJavaScript(js), js)
  try {
    await openPane(a.page, 'Browser')
    await a.page.evaluate(async () => { const z = (window as any).zeroth, id = (await z.invoke('getState', [])).value.threads[0].id; await z.invoke('browserNavigate', [id, { url: 'http://127.0.0.1:47898/' }]) })
    await p.locator('.thread .open').first().tap(); await p.locator('.composer').waitFor(); if (!(await pane())) await p.getByRole('button', { name: 'Show the side panel' }).tap()
    await p.locator('.strip').getByText('127.0.0.1:47898').tap()
    const img = p.locator('.far canvas'); await img.waitFor(); await p.waitForTimeout(2500); await p.screenshot({ path: '.artifacts/mob/far.png' })
    const r = (await img.boundingBox())!, n = await img.evaluate((e: HTMLCanvasElement) => ({ w: e.width, h: e.height })), by = Math.min(r.width / n.w, r.height / n.h)
    const at = await inside('(() => { const b = document.querySelector("button").getBoundingClientRect(); return [(b.x + 60) / innerWidth, (b.y + 30) / innerHeight] })()') as [number, number]
    await p.touchscreen.tap(r.x + (r.width - n.w * by) / 2 + at[0] * n.w * by, r.y + at[1] * n.h * by)
    await expect.poll(() => inside('document.title'), { timeout: 8000 }).toBe('tapped')
    // Held on a word: that one, and with the finger moving on, more of them.
    const spot = async (n: number) => { const [x, y] = await inside(`(() => { const b = document.querySelector("p"), g = document.createRange(); g.setStart(b.firstChild, ${n}); g.setEnd(b.firstChild, ${n + 1}); const c = g.getBoundingClientRect(); return [(c.x + 5) / innerWidth, (c.y + 20) / innerHeight] })()`) as [number, number]; return { x: r.x + (r.width - n0.w * by) / 2 + x * n0.w * by, y: r.y + y * n0.h * by } }, n0 = n
    const one = await spot(12), two = await spot(21), cdp = await p.context().newCDPSession(p), finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
    await finger('touchStart', one); await p.waitForTimeout(700); await finger('touchEnd'); await expect.poll(() => p.locator('.far .chosen span.grow').textContent(), { timeout: 8000 }).toBe('friendly')
    await finger('touchStart', one); await p.waitForTimeout(700); await finger('touchMove', two); await p.waitForTimeout(200); await p.screenshot({ path: '.artifacts/mob/chosen.png' }); await finger('touchEnd'); await expect.poll(() => p.locator('.far .chosen span.grow').textContent(), { timeout: 8000 }).toBe('friendly elephants')
    await p.screenshot({ path: '.artifacts/mob/chosen.png' }); await p.locator('.far .chosen').getByRole('button', { name: 'Close' }).tap()
    // The page follows while the finger is still down, and glides on once it is lifted.
    let held = 0
    await swipe(r.x + r.width / 2, r.y + 260, 0, -200, async () => { await p.waitForTimeout(400); held = await inside('scrollY') as number }); expect(held).toBeGreaterThan(150)
    await swipe(r.x + r.width / 2, r.y + 260, 0, -200); await p.waitForTimeout(1500); expect(await inside('scrollY') as number - held).toBeGreaterThan(held * 1.3)
    // Where the page cannot go, the picture comes back to its place: sideways, and above the top.
    await inside('scrollTo(0, 0)'); await p.waitForTimeout(1500)
    for (const [dx, dy] of [[160, 0], [-160, 0], [0, 200]] as const) { await swipe(r.x + r.width / 2 - dx / 2, r.y + 150, dx, dy); await expect.poll(() => img.evaluate((e) => e.style.transform), { timeout: 3000 }).toBe('') }
    // Two fingers look closer, a tap then still meets what is under it, and one finger moves about before it scrolls the page.
    await inside('scrollTo(0, 0); document.title = "fresh"'); await p.waitForTimeout(500)
    const pinch = async (from: number, to: number) => { const c = await p.context().newCDPSession(p), mid = { x: r.x + (r.width - n.w * by) / 2 + at[0] * n.w * by - 30, y: r.y + at[1] * n.h * by + 40 }, t = (d: number) => [{ x: mid.x - d, y: mid.y, id: 0 }, { x: mid.x + d, y: mid.y, id: 1 }]
      await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: t(from) }); for (let i = 1; i <= 8; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: t(from + (to - from) * i / 8) }); await p.waitForTimeout(16) } await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(300) }
    const scale = () => img.evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a)
    await pinch(30, 75); expect(await scale()).toBeCloseTo(2.5, 1); await p.screenshot({ path: '.artifacts/mob/close.png' })
    const spotOf = () => img.evaluate((e: HTMLCanvasElement, [x, y]) => { const m = new DOMMatrix(getComputedStyle(e).transform), b = e.parentElement!.getBoundingClientRect(), fit = Math.min(b.width / e.width, b.height / e.height); return { x: b.left + m.e + ((b.width - e.width * fit) / 2 + x * e.width * fit) * m.a, y: b.top + m.f + y * e.height * fit * m.a } }, at)
    const where = await spotOf(); await p.touchscreen.tap(where.x, where.y); await expect.poll(() => inside('document.title'), { timeout: 8000 }).toBe('tapped')
    await swipe(200, r.y + 250, 0, -60, () => p.waitForTimeout(200)); expect(await inside('scrollY')).toBe(0); expect((await spotOf()).y).toBeLessThan(where.y - 40)
    await pinch(75, 20); expect(await scale()).toBe(1)
    await swipe(r.x + r.width / 2, r.y + 200, 0, -150); await expect.poll(() => inside('scrollY'), { timeout: 8000 }).toBeGreaterThan(100)
    // The same while the computer shows something else.
    await a.page.getByRole('button', { name: 'Hide the side panel' }).click(); await p.waitForTimeout(2000)
    const before = await img.getAttribute('data-n'); await inside('document.body.style.background = "green"'); await expect.poll(() => img.getAttribute('data-n'), { timeout: 8000 }).not.toBe(before)
    await p.waitForTimeout(1600); await p.screenshot({ path: '.artifacts/mob/far.png' })
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.hide()); await p.waitForTimeout(2000)
    const hidden = await img.getAttribute('data-n'); await inside('document.body.style.background = "blue"'); await expect.poll(() => img.getAttribute('data-n'), { timeout: 9000 }).not.toBe(hidden)
    const was = await inside('scrollY') as number; await swipe(r.x + r.width / 2, r.y + 100, 0, 200); expect(await inside('scrollY')).toBeLessThan(was - 100)
    // After a restart the computer only remembers the page until somebody looks at it.
    await a.restart(); await p.waitForTimeout(1000); await p.reload()
    await p.locator('.thread .open').first().tap(); await p.locator('.composer').waitFor(); if (!(await pane())) await p.getByRole('button', { name: 'Show the side panel' }).tap()
    await p.locator('.strip').getByText(/tapped|47898/).tap(); await expect.poll(() => inside('document.querySelector("p").textContent').catch(() => ''), { timeout: 10_000 }).toContain('elephants')
    await img.waitFor(); await p.waitForTimeout(2000); await p.screenshot({ path: '.artifacts/mob/far.png' })
    // Without the right to use pages it is only a picture, and a tab that was closed stays closed.
    await a.page.evaluate(async () => { const z = (window as any).zeroth, s = (await z.invoke('getState', [])).value.settings; await z.invoke('saveSettings', [{ ...s, remoteControl: { ...s.remoteControl, may: [] } }]) })
    await p.getByText('You can only watch from here').waitFor(); expect(await p.getByRole('textbox', { name: 'Address' }).count()).toBe(0)
    await swipe(r.x + r.width / 2, r.y + 300, 0, -200); expect(await img.evaluate((e) => e.style.transform)).toBe('')
    await a.page.evaluate(async () => { const z = (window as any).zeroth, id = (await z.invoke('getState', [])).value.threads[0].id; for (let n = 0; n < 20; n++) await z.invoke('browserTabs', [id, { close: n }]) })
    await p.waitForTimeout(1500); expect(await a.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => /47898|about:blank/.test(w.getURL())).length)).toBe(0)
  } catch (e) { await p.screenshot({ path: '.artifacts/mob/far.png' }); await a.page.screenshot({ path: '.artifacts/mob/desk.png' }); throw e } finally { site.close() }
})

it('shows the list beside the thread on a tablet, and the side panel where there is room', async () => {
  const at = (sel: string) => p.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)] })
  try {
    await p.setViewportSize({ width: 1280, height: 800 }); await p.reload(); await p.locator('.thread .open').first().tap(); await p.locator('.composer').waitFor(); if (await pane()) await swipe(1000, 400, 260)
    expect(await at('.sidebar')).toEqual([0, 290]); expect(await at('.stage')).toEqual([290, 1280]); expect(await p.getByLabel('Back to the threads').isVisible()).toBe(false)
    // The panel stands beside the thread, and a swipe takes it away again.
    await swipe(900, 400, -400); expect(await pane()).toBe(true); const [left, right] = await at('.pane'); expect(left).toBeGreaterThan(600); expect(right).toBe(1280); expect(await list()).toBe(true); await p.screenshot({ path: '.artifacts/tour/tab-a.png' })
    await swipe(left! + 60, 600, 400); expect(await pane()).toBe(false)
    // The list goes and comes with a swipe, or its button, and stays away.
    await swipe(250, 600, -200); expect(await list()).toBe(false); await p.screenshot({ path: '.artifacts/tour/tab-b.png' }); await swipe(300, 300, 240, 0, async () => { expect(await list()).toBe(true); await p.screenshot({ path: '.artifacts/tour/tab-c.png' }) }); expect(await at('.stage')).toEqual([290, 1280])
    await p.getByLabel('Show or hide the list').tap(); expect(await list()).toBe(false); await p.reload(); await p.locator('.thread .open').first().tap(); await p.locator('.composer').waitFor(); expect(await list()).toBe(false); await p.getByLabel('Show or hide the list').tap()
    await p.getByLabel('Actions for this thread').first().tap(); await p.locator('.menu-box').waitFor(); await p.screenshot({ path: '.artifacts/tour/tab-d.png' }); await p.keyboard.press('Escape')
    // Upright there is no room for three.
    await p.setViewportSize({ width: 800, height: 1280 }); expect(await at('.stage')).toEqual([290, 800]); await swipe(700, 500, -300); expect(await at('.pane')).toEqual([0, 800]); await swipe(200, 900, 500); expect(await pane()).toBe(false)
    // Back to the size of a phone, one thing at a time again.
    await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(400); expect(await list()).toBe(false)
  } finally { await p.setViewportSize({ width: 390, height: 800 }) }
})

it('has settings of its own for the device', async () => {
  const size = () => p.locator('.app').evaluate((e) => getComputedStyle(e).fontSize), theme = () => p.evaluate(() => document.documentElement.dataset.theme)
  const open = async () => { await p.reload(); await p.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).tap(); await p.getByRole('dialog', { name: 'Settings of this device' }).waitFor() }
  await open(); expect(await size()).toBe('16.5px'); await p.waitForTimeout(200); await p.screenshot({ path: '.artifacts/tour/here-phone.png' })
  await p.getByLabel('Text size').selectOption('Small'); await p.getByLabel('Colours').selectOption('Light'); expect(await size()).toBe('14.85px'); expect(await theme()).toBe('light'); expect(await a.page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  await p.getByLabel('Enter sends the message').tap(); await p.getByRole('button', { name: 'Close' }).tap(); await p.reload(); await p.locator('.thread .open').first().waitFor(); expect(await size()).toBe('14.85px'); expect(await theme()).toBe('light')
  // With that switch, Enter of a keyboard sends.
  await p.locator('.thread .open').first().tap(); model.script = ['Read.']; await p.getByRole('textbox', { name: 'Message' }).fill('By Enter'); await p.getByRole('textbox', { name: 'Message' }).press('Enter'); await p.locator('.timeline').getByText('Read.').waitFor()
  await p.evaluate(() => localStorage.removeItem('here')); await p.setViewportSize({ width: 1280, height: 800 })
  try { await open(); expect(await size()).toBe('15px'); await p.waitForTimeout(200); await p.screenshot({ path: '.artifacts/tour/here-tablet.png' }); await p.getByRole('button', { name: 'Close' }).tap(); await p.locator('.thread .open').first().tap(); await p.waitForTimeout(600); await p.screenshot({ path: '.artifacts/tour/here-thread.png' }) } finally { await p.setViewportSize({ width: 390, height: 800 }) }
})

it('attaches a photo from the camera, and keeps it a JPEG', async () => {
  await p.reload(); await p.locator('.thread .open').first().tap(); await p.getByRole('button', { name: 'Add', exact: true }).tap()
  const asked = p.waitForEvent('filechooser'); await p.getByText('Take a photo').tap(); const camera = await asked
  expect(await camera.element().getAttribute('capture')).toBe('environment')
  const photo = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 40; c.height = 30; return c.toDataURL('image/jpeg').split(',')[1]! })
  await camera.setFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') })
  expect(await p.getByRole('img', { name: 'Attachment' }).getAttribute('src')).toMatch(/^data:image\/jpeg;/)
})

it('offers the commands that work from a phone, and opens what fits on it', async () => {
  const box = p.getByRole('textbox', { name: 'Message' }), say = async (c: string) => { await box.fill(c); await p.locator('.composer').getByRole('button', { name: /^Send/ }).tap() }
  await p.reload(); await p.locator('.thread .open').first().tap(); await box.fill('/'); await p.locator('.mentions, .menu-box, [role=listbox]').first().waitFor()
  const offered = await p.locator('.composer').innerText(); expect(offered).toContain('/usage'); expect(offered).toContain('/context'); for (const c of ['/pet', '/hooks', '/quick', '/export']) expect(offered).not.toContain(c)
  await say('/usage'); const usage = p.getByRole('dialog', { name: 'Statistics' }); await usage.getByText('Tokens written', { exact: true }).waitFor(); await p.waitForTimeout(300); await p.screenshot({ path: '.artifacts/tour/usage.png' })
  expect(await usage.evaluate((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth)).toBe(true); expect(await usage.getByText('Card', { exact: true }).count()).toBe(0); await usage.getByRole('button', { name: 'Close' }).tap()
  await say('/settings'); await p.getByRole('dialog', { name: 'Settings of this device' }).getByRole('button', { name: 'Close' }).tap()
  await say('/theme light'); await expect.poll(() => p.evaluate(() => document.documentElement.dataset.theme)).toBe('light'); expect(await a.page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark'); await say('/theme system')
  await say('/hooks'); await p.getByText('/hooks works only on the computer itself.').waitFor(); await say('/memories off'); await p.getByText('neither uses nor makes notes').waitFor()
})

it('has a status line of its own', async () => {
  const line = p.getByRole('group', { name: 'Status line' }), box = p.getByRole('textbox', { name: 'Message' }), say = async (c: string) => { await box.fill(c); await p.locator('.composer').getByRole('button', { name: /^Send/ }).tap() }
  await p.reload(); await p.locator('.thread .open').first().tap(); await line.locator('.item', { hasText: /^main$|^master$/ }).waitFor()
  await line.getByRole('button', { name: 'Status line' }).tap(); await p.waitForTimeout(300); await p.screenshot({ path: '.artifacts/tour/line.png' }); expect(await p.getByText('As on the computer').count()).toBe(0)
  await p.locator('.menu-box').getByText('Model', { exact: true }).tap(); await line.getByText('fake-model').waitFor(); expect(await a.page.getByRole('group', { name: 'Status line' }).innerText()).not.toContain('fake-model')
  await say('/statusline'); await line.waitFor({ state: 'detached' }); await p.reload(); await p.locator('.thread .open').first().tap(); await box.waitFor(); expect(await line.count()).toBe(0); expect(await a.page.getByRole('group', { name: 'Status line' }).count()).toBe(1)
  await say('/statusline'); await line.getByText('fake-model').waitFor(); await line.getByRole('button', { name: 'Status line' }).tap(); await p.getByText('As on the computer').tap(); await line.getByText('fake-model').waitFor({ state: 'detached' })
})

const open = async () => { await p.reload(); await p.locator('.sidebar, .composer').first().waitFor(); if (!(await p.locator('.composer').isVisible())) await p.locator('.thread .open').first().tap(); await p.locator('.composer').waitFor() }
it('shows pages in a chat, switches between answers and gives ideas', async () => {
  const id = await a.page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.threads.find((t: any) => !t.empty).id as string)
  model.script = ['```html view\n<p id="x">Waiting</p><script src="zeroth-page://lib/chart.js"></script><script>x.textContent = "Chart " + typeof Chart; try { parent.document.title; x.textContent += " reached" } catch { x.textContent += " alone" }; prompt("zeroth-app", "{}")</script>\n```', ...Array(9).fill('Shall I test it?\nAdd a second page')]
  await send(a.page, 'Show a page'); await open()
  const frame = p.frameLocator('iframe.page-frame'); await frame.getByText('Chart function alone').waitFor(); await p.screenshot({ path: '.artifacts/tour/frame.png' })
  await p.getByText('Add a second page').waitFor({ timeout: 12_000 })
  model.script = ['Another answer']; await a.page.evaluate((i) => (window as any).zeroth.invoke('retry', [i]), id); await p.getByText('Another answer').waitFor()
  await p.getByRole('button', { name: 'Earlier answer' }).tap(); await frame.getByText('Chart function alone').waitFor()
  // Nobody without the cookie gets what was handed out.
  const src = await p.locator('iframe.page-frame').getAttribute('src'); expect((await fetch(`http://127.0.0.1:27881${src}`)).status).toBe(401)
})
it('saves a picture, finds files and keeps assistants', async () => {
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('view-pictures', { detail: { pictures: [{ src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', name: 'dot.png' }], at: 0 } })))
  const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Save the picture' }).tap()]); expect(file.suggestedFilename()).toBe('dot.png'); await p.keyboard.press('Escape')
  await open(); await p.getByRole('button', { name: 'Back to the threads' }).tap(); await p.getByRole('button', { name: 'Search' }).first().tap(); await p.getByRole('textbox', { name: 'Command' }).fill('README'); await p.locator('.palette [role=option]', { hasText: 'README' }).first().waitFor(); await p.screenshot({ path: '.artifacts/tour/find.png' }); await p.keyboard.press('Escape')
  await p.locator('.sidebar').getByRole('button', { name: 'Assistants' }).first().tap(); await p.getByRole('textbox', { name: 'Name of a new assistant' }).fill('Ada'); await p.getByRole('button', { name: 'New assistant' }).tap()
  await p.getByRole('button', { name: 'Talk to Ada' }).waitFor(); await p.screenshot({ path: '.artifacts/tour/dots.png' }); expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  p.once('dialog', (d) => void d.accept()); await p.getByRole('button', { name: 'Delete', exact: true }).tap(); await p.getByText('An assistant that stays').waitFor(); await p.getByRole('button', { name: 'Close', exact: true }).tap()
  await p.locator('.sidebar').getByRole('button', { name: 'Pages' }).first().tap(); await p.getByRole('textbox', { name: 'Find a page' }).or(p.getByRole('searchbox', { name: 'Find a page' })).waitFor(); await p.locator('.pages .list').getByRole('button', { name: 'New' }).tap(); await p.locator('.menu-box').getByText('Page', { exact: true }).tap(); await p.waitForTimeout(1200); await p.screenshot({ path: '.artifacts/tour/pages.png' })
})

it('saves any file of a project, and nothing outside it', async () => {
  const fs = await import('node:fs'), data = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7) % 256)); fs.writeFileSync(`${a.workspace}/made.zip`, data)
  await open(); await p.getByRole('textbox', { name: 'Message' }).fill('/files'); await p.locator('.composer').getByRole('button', { name: /^Send/ }).tap(); await p.locator('.files').getByText('made.zip').tap()
  const button = p.getByRole('button', { name: 'Save on this device' }); await button.waitFor(); await p.screenshot({ path: '.artifacts/tour/file.png' }); expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const [file] = await Promise.all([p.waitForEvent('download'), button.tap()]); expect(file.suggestedFilename()).toBe('made.zip'); expect(fs.readFileSync((await file.path())!).equals(data)).toBe(true)
  const r = await p.evaluate(async () => { const ask = async (method: string, args: unknown[]) => (await fetch('/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, args }) })).json(); const t = (await ask('getState', [])).value.threads.find((x: any) => !x.empty).id; return [await ask('takeFile', [t, '/etc/hostname']), await ask('takeFile', [t, '../'])] })
  expect(r.map((x: any) => x.ok)).toEqual([false, false])
})
it('holds a message while there is no network, and sends it once when the answer was lost', async () => {
  await p.evaluate(() => localStorage.clear()); await open(); const box = p.getByRole('textbox', { name: 'Message' }), say = async (t: string) => { await box.fill(t); await p.locator('.composer').getByRole('button', { name: /^Send/ }).tap() }
  const said = async (t: string) => (await a.page.evaluate(async () => { const ask = async (m: string, ...x: unknown[]) => (await (window as any).zeroth.invoke(m, x)).value; const id = (await ask('getState')).threads.find((t: any) => !t.empty).id; return (await ask('getThread', id)).thread.messages.filter((m: any) => m.role === 'user').map((m: any) => m.text) }) as string[]).filter((x) => x === t).length
  model.script = Array(9).fill('Understood.')
  // The computer hears it, and its answer gets lost.
  let lost = 0; await p.route('**/api', async (r) => { if (!lost && r.request().postData()!.includes('"send"')) { lost++; await r.fetch(); await r.abort() } else await r.continue() })
  await say('Only once'); await expect.poll(() => said('Only once'), { timeout: 8000 }).toBe(1); await p.waitForTimeout(2000); expect(lost).toBe(1); expect(await said('Only once')).toBe(1); expect(await box.inputValue()).toBe(''); await p.unroute('**/api')
  await p.context().setOffline(true); await say('From the tunnel'); await p.getByText('What you did is waiting.').waitFor(); await p.waitForTimeout(1500); expect(await said('From the tunnel')).toBe(0); await p.screenshot({ path: '.artifacts/tour/tunnel.png' })
  await p.context().setOffline(false); await expect.poll(() => said('From the tunnel'), { timeout: 12_000 }).toBe(1); await p.getByText('What you did is waiting.').waitFor({ state: 'detached' }); await p.waitForTimeout(1500); expect(await said('From the tunnel')).toBe(1)
})
