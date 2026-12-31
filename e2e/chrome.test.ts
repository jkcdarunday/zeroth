import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { chromium } from 'playwright-core'
import { FakeModel, type Reply } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPane, overPage } from './harness'

let a: App, model: FakeModel, site: Server, url: string, chrome: ChildProcess, profile: string, debug: string
beforeAll(async () => {
  await startDisplay()
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    if (req.url === '/login') { res.setHeader('set-cookie', 'who=ada'); return res.end('<title>Mine</title>signed in') }
    const who = /who=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'nobody'
    res.end(req.url === '/next' ? `<title>Next</title><h1>Next page for ${who}</h1>` : `<title>Shop</title><body style="font:20px sans-serif"><h1>Hello ${who}</h1><input aria-label="Name"><button onclick="document.title='Pressed';console.error('pressed '+document.querySelector('input').value)">Press</button><a href="/next">Next</a> <a href="/next" target="_blank">Beside</a><div style="height:80px;background:teal"></div>`)
  })
  await new Promise<void>((r) => site.listen(0, r))
  url = `http://localhost:${(site.address() as AddressInfo).port}`
  profile = mkdtempSync(path.join(tmpdir(), 'hk-chrome-'))
  // With port 0, as automation tools use it, Chrome announces itself as automated.
  chrome = spawn('chromium', ['--no-sandbox', '--no-first-run', '--remote-debugging-port=9377', `--user-data-dir=${profile}`, `${url}/login`], { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' }, stdio: ['ignore', 'ignore', 'pipe'] })
  debug = await new Promise<string>((ok, no) => {
    let out = ''
    chrome.stderr!.on('data', (d) => { out += d; const m = /ws:\/\/127\.0\.0\.1:(\d+)/.exec(out); if (m) ok(`http://127.0.0.1:${m[1]}`) })
    setTimeout(() => no(new Error(out)), 20_000)
  })
})
afterAll(async () => { chrome.kill(); await new Promise((r) => chrome.once('exit', r)); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); site.close(); site.closeAllConnections(); stopDisplay() })
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const ref = (body: any, text: string) => Number(/^\[(\d+)\]/.exec((body.messages.findLast((m: any) => m.role === 'tool').content as string).split('\n').find((l) => /^\[\d+\]/.test(l) && l.includes(text)) ?? '')?.[1])
const on = (tool: string, text: string, more: object = {}): Reply => (body) => [{ tool, args: { ref: ref(body, text), ...more } }]
const results = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)
const tabs = async () => ((await (await fetch(`${debug}/json/list`)).json()) as { type: string; url: string }[]).filter((t) => t.type === 'page').map((t) => t.url.replace(url, ''))

it('works in the user\'s own Chrome, only in tabs it was given', async () => {
  a = await launch({ ...model.settings(), chromeAddress: debug })
  const { page } = a
  await newThread(page)
  await openPane(page, 'Browser')
  await button('More').click(); await button('My own browser').click()
  await button('Mine').waitFor()
  snap('own-chrome-tabs')
  await button('New tab there').click()
  await page.getByText('This tab is in your own Chrome').waitFor()
  model.script = [
    [{ tool: 'browser_open', args: { url: `${url}/` } }],
    on('browser_type', 'Name', { text: 'Heron' }),
    on('browser_click', '"Press"'),
    [{ tool: 'browser_console', args: {} }],
    [{ tool: 'browser_screenshot', args: {} }],
    [{ tool: 'browser_elements', args: {} }], on('browser_click', '"Next"'), [{ tool: 'browser_back', args: {} }], on('browser_click', '"Beside"'), [{ tool: 'browser_tab', args: { action: 'list' } }], 'Done there.',
  ]
  await send(page, 'go')
  await waitIdle(page)
  const r = results()
  expect(r[0]).toContain('Hello ada')
  expect(r[2]).toContain('Page: Pressed')
  expect(r[3]).toContain('pressed Heron')
  expect(r[4]).toContain('Screenshot of')
  expect(r[6]).toContain('Page: Next')
  expect(r[7]).toContain('Hello ada')
  expect(r[8]).toContain('This opened a new tab')
  // The user's own tab is not in the agent's list.
  expect(r[9]).not.toContain('/login')
  expect(r[9]!.split('\n')).toHaveLength(2)
  expect((await tabs()).sort()).toEqual(['/', '/login', '/next'])
  // Tabs it opened close with it; one the user lent stays.
  await button('More').click(); await button('My own browser').click()
  await button('Mine').click()
  await page.getByRole('tab', { name: 'Mine' }).waitFor()
  // Chrome's window may cover the app here, which stops the animation frames a normal click waits for.
  for (let left = await button(/^Close tab/, false).count(); left > 0; left--) {
    await button(/^Close tab/, false).first().dispatchEvent('click')
    await expect.poll(() => button(/^Close tab/, false).count()).toBe(left - 1)
  }
  await expect.poll(tabs).toEqual(['/login'])
  // A tab the user opens from a lent one is not passed on.
  await openPane(page, 'Browser')
  await button('More').dispatchEvent('click'); await button('My own browser').dispatchEvent('click')
  await button('Mine').dispatchEvent('click')
  await page.getByRole('tab', { name: 'Mine' }).waitFor()
  const mine = await chromium.connectOverCDP(debug)
  await mine.contexts()[0]!.pages()[0]!.evaluate((to) => { window.open(to) }, `${url}/next`)
  await expect.poll(tabs).toHaveLength(2)
  await new Promise((r) => setTimeout(r, 500))
  expect(await page.locator('.pane').getByRole('tab').count()).toBe(1)
  await mine.close()
})

it('records the browser, plays it, and takes comments on a picture', async () => {
  a = await launch(model.settings())
  const { page, data } = a
  await newThread(page)
  model.script = [[{ tool: 'browser_open', args: { url: `${url}/` } }], on('browser_type', 'Name', { text: 'A long name that takes a moment to type' }), on('browser_click', '"Press"'), 'Pressed.']
  await send(page, 'go')
  await waitIdle(page)
  await expect.poll(() => existsSync(path.join(data, 'recordings')) && readdirSync(path.join(data, 'recordings'), { recursive: true }).some((f) => String(f).endsWith('index.json'))).toBe(true)
  await button('More').click(); await (await overPage(a)).getByRole('button', { name: 'Recordings' }).click()
  await page.locator('.film img').waitFor()
  await page.getByRole('slider', { name: 'Position' }).press('End')
  snap('recording')
  await button('Comment on this picture').click()
  const box = (await page.getByLabel('Picture', { exact: true }).boundingBox())!
  await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + 260, box.y + 130, { steps: 4 }); await page.mouse.up()
  await page.getByRole('textbox', { name: 'Comment on the picture' }).fill('Make this larger')
  snap('mark-a-picture')
  await button('Add to message').click()
  model.script = ['I see it.']
  await page.getByRole('textbox', { name: 'Message' }).press('Enter')
  await page.getByText('I see it.').waitFor()
  const last = model.requests.at(-1).messages.findLast((m: any) => m.role === 'user')
  expect(JSON.stringify(last.content)).toContain('Make this larger')
  expect(last.content.some((c: any) => c.type === 'image_url')).toBe(true)
})

/** What a page could use to tell that a program drives the browser. */
const PROBE = `<title>Probe</title><button>Press me</button><pre id=o></pre><script>
const before = new Set(Object.getOwnPropertyNames(window)), seen = []
new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => seen.push(n.nodeName)))).observe(document, { childList: true, subtree: true })
let trusted = 'none', inspected = false
document.querySelector('button').onclick = (e) => { trusted = e.isTrusted
  // Only an attached inspector reads the stack of a logged error.
  const bait = new Error('x'); Object.defineProperty(bait, 'stack', { get() { inspected = true; return '' } }); console.debug(bait)
  setTimeout(() => { const r = { ua: navigator.userAgent, webdriver: navigator.webdriver, brands: (navigator.userAgentData?.brands ?? []).map((b) => b.brand), languages: navigator.languages.length, plugins: navigator.plugins.length, chrome: typeof window.chrome,
    globals: Object.getOwnPropertyNames(window).filter((k) => !before.has(k) && !/^\\d+$/.test(k)), leaks: ['process', 'require', 'electron', '__hk', 'zeroth'].filter((k) => k in window), nodes: seen, trusted, inspected }
    fetch('/report', { method: 'POST', body: JSON.stringify(r) }) }, 300) }
</script>`
it.each(['built in', 'own Chrome'])('gives a page no sign of automation: %s', async (kind) => {
  let report: any, headers: any
  const probe = createServer(async (req, res) => {
    if (req.url === '/report') { let raw = ''; for await (const c of req) raw += c; report = JSON.parse(raw); return res.end() }
    // Another copy of the app, in a test beside this one, may ask every port here for a model server. That is not the browser.
    const looking = req.headers.accept === 'application/json' && req.headers['user-agent'] === 'node'
    if (!looking) headers = req.headers
    res.setHeader('content-type', 'text/html'); res.end(PROBE)
  })
  await new Promise<void>((r) => probe.listen(0, r))
  const at = `http://localhost:${(probe.address() as AddressInfo).port}/`
  try {
    a = await launch({ ...model.settings(), chromeAddress: debug }, {}, 9378)
    await newThread(a.page)
    if (kind === 'own Chrome') { await openPane(a.page, 'Browser'); await button('More').click(); await button('My own browser').click(); await button('New tab there').click(); await a.page.getByText('This tab is in your own Chrome').waitFor() }
    model.script = [[{ tool: 'browser_open', args: { url: at } }], [{ tool: 'browser_screenshot', args: {} }], on('browser_click', 'Press me'), 'ok']
    model.script[2] = [{ tool: 'browser_click', args: { ref: 1 } }]
    await send(a.page, 'go')
    await waitIdle(a.page)
    await expect.poll(() => report).toBeTruthy()
    if (process.env.PROBE) console.log(kind, JSON.stringify({ report, ua: headers['user-agent'], hints: headers['sec-ch-ua'] }, null, 1))
    expect(headers['user-agent']).toBe(report.ua)
    expect(report.ua).toMatch(/^Mozilla\/5\.0 \(X11; Linux x86_64\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/\d+\.0\.0\.0 Safari\/537\.36$/)
    expect(report).toMatchObject({ webdriver: false, globals: [], leaks: [], trusted: true, inspected: false })
    // The cursor lives in one plain element with a closed shadow root, like those of browser extensions.
    expect(report.nodes.filter((n: string) => n !== 'DIV')).toEqual([])
    expect(report.nodes.length).toBeLessThanOrEqual(1)
  } finally { probe.close(); probe.closeAllConnections() }
})

it('copies sign-ins of chosen sites into its own browser', async () => {
  a = await launch({ ...model.settings(), chromeAddress: debug })
  const { page } = a
  await newThread(page)
  await openSettings(page, 'Browser')
  await button('Choose sites').click()
  const box = page.getByRole('dialog', { name: 'Take over sign-ins' })
  await box.getByLabel(/^localhost/).check()
  snap('take-over-sign-ins')
  await box.getByRole('button', { name: 'Copy' }).click()
  await page.getByText('1 cookies copied.').waitFor()
  await closeSettings(page)
  model.script = [[{ tool: 'browser_open', args: { url: `${url}/` } }], 'Hello.']
  await send(page, 'go'); await waitIdle(page)
  expect(results()[0]).toContain('Hello ada')
})
