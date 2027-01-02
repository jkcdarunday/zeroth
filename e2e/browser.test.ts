import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel, type Reply } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel, site: Server, port: number
let uploaded = '', framed = ''
beforeAll(async () => {
  await startDisplay()
  site = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    const html = (s: string) => { res.setHeader('content-type', 'text/html'); res.end(`<title>${req.url}</title><body style="font:16px sans-serif">${s}`) }
    if (req.url === '/upload') { uploaded = raw; return html('Uploaded') }
    if (req.url === '/framed') { framed = raw; return res.end() }
    if (req.url === '/file.txt') { res.setHeader('content-disposition', 'attachment; filename="../../.report.txt"'); return res.end('DOWNLOADED') }
    if (req.url === '/missing') { res.statusCode = 404; return res.end() }
    // Another host name makes this a different site, so it runs in its own process.
    if (req.url === '/inner') return html('<input placeholder="Card holder" id=i><button onclick="fetch(\'/framed\',{method:\'POST\',body:document.getElementById(\'i\').value}).then(()=>{document.body.append(\'thanks\')})">Pay</button><select><option>one<option>two</select>')
    if (req.url === '/long') return html('<h1>Long</h1><div style="height:5000px"></div>')
    if (req.url === '/drawn') return html('<script>const first = innerWidth; document.write("<button>Drawn for " + first + "</button>"); setTimeout(() => document.body.append(first === innerWidth ? "It fits" : "It is " + innerWidth), 300)</script>')
    if (req.url === '/stuck') return html('<div style="height:5000px">Stuck</div><script>addEventListener("wheel", () => { const until = Date.now() + 25000; while (Date.now() < until); }, { passive: false })</script>')
    if (req.url === '/second') return html('<h1>Second page</h1>')
    html(`<h1>Shop</h1><form action="/upload" method="post" enctype="multipart/form-data"><input type="file" name="f" id="f" aria-label="Photo"><button>Send photo</button></form>
      <a href="/second" target="_blank">Open second</a> <a href="/file.txt">Get report</a>
      <p id="total" class="sum">Total 42</p>
      <div style="margin:30px 0 0 60px"><iframe src="http://127.0.0.1:${port}/inner" width="420" height="120"></iframe></div>
      <script>fetch('/missing'); console.log('hello log'); setTimeout(()=>{ throw new Error('kaputt') })</script>`)
  })
  await new Promise<void>((r) => site.listen(0, r))
  port = (site.address() as AddressInfo).port
})
afterAll(() => { stopDisplay(); site.close(); site.closeAllConnections() })
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })

/** Finds the ref of an element in the newest tool result, like a model would. */
const ref = (body: any, text: string) => {
  const last = body.messages.findLast((m: any) => m.role === 'tool').content as string
  const line = last.split('\n').find((l) => /^\[\d+\]/.test(l) && l.includes(text))
  if (!line) throw new Error(`no element "${text}" in:\n${last}`)
  return Number(/^\[(\d+)\]/.exec(line)![1])
}
const on = (tool: string, text: string, more: object = {}): Reply => (body) => [{ tool, args: { ref: ref(body, text), ...more } }]
const results = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)

it('works inside frames of other sites, uploads, downloads, and reads the console', async () => {
  a = await launch(model.settings(), { 'photo.txt': 'PHOTO-BYTES' })
  const { page } = a
  await newThread(page)
  model.script = [
    [{ tool: 'browser_open', args: { url: `http://localhost:${port}/` } }],
    on('browser_type', 'Card holder', { text: 'Ada Lovelace' }),
    on('browser_select', '"one"', { option: 'two' }),
    on('browser_click', '"Pay"'),
    [{ tool: 'browser_console', args: { all: true } }],
    [{ tool: 'browser_elements', args: {} }],
    on('browser_click', 'Photo'),
    [{ tool: 'browser_elements', args: {} }],
    on('browser_upload', 'Photo', { path: 'photo.txt' }),
    on('browser_click', 'Send photo'),
    [{ tool: 'browser_back', args: {} }],
    on('browser_click', 'Get report'),
    on('browser_click', 'Open second'),
    [{ tool: 'browser_tab', args: { action: 'list' } }],
    'All done.',
  ]
  await send(page, 'go')
  await page.getByText(/^Upload photo.txt to localhost/).waitFor()
  snap('browser-upload-approval'); await button('Always allow uploads here').click()
  expect((await page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.settings)).siteRules.sites.at(-1)).toMatchObject({ upload: 'allow' })
  await page.getByRole('heading', { name: 'Download _.._.report.txt' }).waitFor()
  await button('Allow once').click()
  await page.getByText('All done.').waitFor()
  await waitIdle(page)
  const r = results()
  expect(r[0]).toContain(`Embedded frame from 127.0.0.1:${port}`)
  expect(r[0]).toMatch(/\[1001\] input:text "Card holder"/)
  expect(framed).toBe('Ada Lovelace')
  expect(r[2]).toContain('value="two"')
  expect(r[4]).toMatch(/kaputt/)
  expect(r[4]).toMatch(/\[network\] GET .*\/missing status 404/)
  expect(r[4]).toContain('hello log')
  expect(r[6]).toContain('Use browser_upload')
  expect(uploaded).toContain('PHOTO-BYTES')
  expect(r[11]).toContain('Downloaded to downloads/_.._.report.txt')
  expect(readFileSync(path.join(a.workspace, 'downloads/_.._.report.txt'), 'utf8')).toBe('DOWNLOADED')
  expect(readdirSync(path.join(a.data, 'downloads')).length).toBe(0)
  expect(r[12]).toMatch(/opened a new tab \(\d+\)[\s\S]*Second page/)
  expect(r[13].split('\n')).toHaveLength(2)
  await expect.poll(() => page.locator('.pane').getByRole('tab').count()).toBe(2)
  snap('browser-tabs')
})

it('lets the user take over, hand back, and comment on an element', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  const open = [{ tool: 'browser_open', args: { url: `http://localhost:${port}/` } }]
  model.script = [open, [{ tool: 'shell', args: { command: 'sleep 1.5' } }], [{ tool: 'browser_elements', args: {} }], 'Finished.']
  await send(page, 'go')
  await button('Take over').click()
  await page.getByText('You have the browser').waitFor()
  snap('browser-taken-over')
  await new Promise((r) => setTimeout(r, 2500))
  expect(model.requests).toHaveLength(3)
  await button('Hand back').click()
  await page.getByText('Finished.', { exact: true }).waitFor()
  await waitIdle(page)
  expect(results()[2]).toContain('has handed it back')

  await button('Comment').click()
  await page.getByText('Click something in the page').waitFor()
  // The page is a native view that Playwright does not see as part of this window.
  const hit = await a.app.evaluate(async ({ webContents }, address) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(address))!
    const { x, y } = await wc.executeJavaScript(`(()=>{const r=document.getElementById('total').getBoundingClientRect();return {x:Math.round(r.x+20),y:Math.round(r.y+8)}})()`)
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) wc.sendInputEvent({ type, x: Math.round(x * wc.getZoomFactor()), y: Math.round(y * wc.getZoomFactor()), button: 'left', clickCount: 1 })
    return { x, y }
  }, `http://localhost:${port}`)
  expect(hit.y).toBeGreaterThan(0)
  await page.getByText('body > p#total').waitFor()
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Make this bigger')
  snap('browser-element-comment')
  await button('Add comment').click()
  model.script = ['ok']
  await send(page, 'please')
  await waitIdle(page)
  expect(model.lastUser()).toContain('body > p#total "Total 42"`\n  Make this bigger')
  expect(existsSync(path.join(a.workspace, 'downloads'))).toBe(false)
})

it('gives up on a page that freezes, and shows that a subagent in the background is at work', async () => {
  a = await launch(model.settings())
  const { page } = a, steps: Reply[] = [[{ tool: 'browser_open', args: { url: `http://localhost:${port}/stuck` } }], [{ tool: 'browser_scroll', args: { direction: 'down' } }], 'It froze.']
  await newThread(page)
  // Both ask the model at the same time, so each request is answered by what is in it.
  const reply = (body: any) => (body.messages[1].content === 'Scroll it' ? steps.shift() ?? 'Done.' : 'Noted.') as string
  model.script = [[{ tool: 'subagent', args: { role: 'worker', task: 'Scroll it', background: true } }], ...Array(6).fill(reply)]
  await send(page, 'Have it scrolled.')
  await expect.poll(() => steps.length, { timeout: 20_000 }).toBe(1)
  await waitIdle(page); await page.locator('.sidebar .thread.running').waitFor(); await page.waitForTimeout(500); await page.screenshot({ path: '.artifacts/tour/behind.png' })
  await expect.poll(() => results().some((x: string) => x.includes('did not respond within')), { timeout: 30_000 }).toBe(true)
  await page.locator('.sidebar .thread.running').waitFor({ state: 'detached' })
}, 60_000)

it('does not click by an old picture after the page was resized or scrolled', async () => {
  a = await launch(model.settings())
  const { page } = a, click = [{ tool: 'browser_click', args: { x: 60, y: 40 } }], look = [{ tool: 'browser_screenshot', args: { save: 'shots/page' } }]
  const size = (by: number) => a.app.evaluate(({ BrowserWindow }, by) => { const w = BrowserWindow.getAllWindows()[0]!, [x, y] = w.getSize(); if (w.isMaximized()) w.unmaximize(); w.setSize(x! + by, y! + by) }, by)
  await newThread(page)
  model.script = [
    [{ tool: 'browser_open', args: { url: `http://localhost:${port}/long` } }], click, look, click, look,
    async () => { await size(-160); await new Promise((r) => setTimeout(r, 600)); return click }, look, click,
    [{ tool: 'browser_scroll', args: { direction: 'down', pixels: 300 } }], click, 'Done.',
  ]
  await send(page, 'Click there.')
  for (let i = 0; i < 120 && model.script.length; i++) { const yes = page.locator('.approval button').filter({ hasText: /in this thread|Allow/ }).first(); if (await yes.isVisible()) await yes.click().catch(() => {}); await page.waitForTimeout(250) }
  await waitIdle(page)
  const all = results()
  expect(all[1]).toContain('Take a screenshot'); expect(all[3]).not.toContain('Nothing was clicked'); expect(all[5]).toContain('changed its size since the last screenshot'); expect(all[7]).not.toContain('Nothing was clicked'); expect(all[9]).toContain('was scrolled since')
  const [, width, height] = /^Saved as shots\/page\.png \((\d+)x(\d+)\)/.exec(all[2])!; expect(Number(width)).toBeGreaterThan(300); expect(Number(height)).toBeGreaterThan(300); expect(readFileSync(path.join(a.workspace, 'shots/page.png')).subarray(1, 4).toString()).toBe('PNG')
})

it('gives a page its place before it loads', async () => {
  a = await launch(model.settings()); await newThread(a.page)
  // The second is another site, which has no zoom yet either.
  model.script = ['localhost', '127.0.0.1'].flatMap((host) => [[{ tool: 'browser_open', args: { url: `http://${host}:${port}/drawn` } }], [{ tool: 'browser_read', args: {} }]]).concat('ok' as never)
  await send(a.page, 'open it')
  const yes = a.page.locator('.approval').getByRole('button', { name: /in this thread|Allow once/ }).first()
  for (let i = 0; i < 2; i++) await yes.click({ timeout: 4000 }).catch(() => {})
  await a.page.waitForTimeout(1500); await waitIdle(a.page)
  const read = model.requests.at(-1).messages.filter((m: any) => m.role === 'tool' && /Drawn for/.test(m.content)).map((m: any) => m.content)
  expect(read.at(-1)).toContain('127.0.0.1'); for (const r of read) expect(r).toContain('It fits')
})
