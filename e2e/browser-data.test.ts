import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPane, overPage } from './harness'

let a: App, model: FakeModel, site: Server, port: number, bus: ChildProcess, keyring: ChildProcess
const posts: string[] = []
beforeAll(async () => {
  await startDisplay()
  // A keyring of its own, so passwords can be kept like on a real desktop.
  bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address'], { stdio: ['ignore', 'pipe', 'ignore'] })
  process.env.DBUS_SESSION_BUS_ADDRESS = await new Promise<string>((ok) => bus.stdout!.once('data', (d) => ok(String(d).trim())))
  keyring = spawn('gnome-keyring-daemon', ['--foreground', '--unlock', '--components=secrets'], { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, XDG_DATA_HOME: execFileSync('mktemp', ['-d']).toString().trim() } })
  keyring.stdin!.end('test')
  site = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    if (req.method === 'POST') { posts.push(raw); res.statusCode = 303; res.setHeader('location', '/welcome'); return res.end() }
    if (req.url === '/file.txt') { res.setHeader('content-disposition', 'attachment; filename="report.txt"'); return res.end('MINE') }
    res.setHeader('content-type', 'text/html')
    if (req.url === '/login') { res.setHeader('set-cookie', 'visit=1; Path=/'); return res.end('<title>Sign in</title><body style="font:16px sans-serif"><h1>Sign in</h1><form method=post action=/login><input name=email type=email placeholder=Email><input name=password type=password placeholder=Password><button>Continue</button></form>') }
    if (req.url === '/welcome') return res.end('<title>Welcome</title><h1>Welcome</h1><a href=/file.txt>Statement</a>')
    res.end(`<title>Orchard</title><body style="font:16px sans-serif"><h1 id=t>Apples and pears</h1><p id=price style="color:rgb(200, 0, 0)">Apples cost 3</p><p>More apples</p><script>
      document.modelContext?.registerTool({ name: 'add_to_basket', description: 'Adds fruit to the basket', inputSchema: { type: 'object', properties: { fruit: { type: 'string' } } }, execute: async ({ fruit }) => ({ content: [{ type: 'text', text: 'Added ' + fruit }] }) })
      fetch('/data.json').catch(() => {})</script>`)
  })
  await new Promise<void>((r) => site.listen(0, r))
  port = (site.address() as AddressInfo).port
})
afterAll(() => { stopDisplay(); site.close(); site.closeAllConnections(); keyring.kill(); bus.kill() })
beforeEach(async () => { model = new FakeModel(); await model.start(); posts.length = 0 })
afterEach(async (t) => { if (t.task.result?.state === 'fail') { execFileSync('scrot', ['-o', `.artifacts/fail-${t.task.name.slice(0, 5)}.png`], { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' } }); console.log(JSON.stringify(model.requests.at(-1)?.messages.slice(-6)).slice(0, 5000)) } await a?.close(); model.stop() })
const button = (name: string | RegExp) => a.page.getByRole('button', { name, exact: true })
const results = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)
const start = async (settings: object = {}) => {
  a = await launch({ ...model.settings(), ...settings }, {}, undefined, ['--password-store=gnome-libsecret'])
  await newThread(a.page)
  await openPane(a.page, 'Browser')
}
const visit = async (to: string) => { const bar = a.page.getByLabel('Address'); await bar.fill(to); await bar.press('Enter') }
/** Runs something in the web page itself, as if the user did it there. */
const inPage = (code: string, gesture = true) => a.app.evaluate(({ webContents }, [c, g]) => webContents.getAllWebContents().find((w) => /^http/.test(w.getURL()))!.executeJavaScript(c as string, g as boolean), [code, gesture] as const)
const settings = () => JSON.parse(readFileSync(path.join(a.data, 'settings.json'), 'utf8'))

it('saves passwords, fills them in, and signs the agent in without showing them', async () => {
  await start()
  const { page } = a, here = `http://localhost:${port}`
  await visit(`${here}/login`)
  await page.getByRole('tab', { name: 'Sign in' }).waitFor()
  // The title is there before the page is ready, from when on it is watched for a login.
  await page.waitForTimeout(500)
  await inPage(`document.querySelector('[name=email]').value = 'ada@example.com'; document.querySelector('[name=password]').value = 'S3cret-Pear'; document.querySelector('button').click()`)
  await page.getByText('Save the password of').waitFor()
  snap('save-password')
  await button('Save').click()
  await visit(`${here}/login`)
  await button('Fill in a saved password').click()
  await (await overPage(a)).getByRole('button', { name: 'ada@example.com' }).click()
  await expect.poll(() => inPage(`document.querySelector('[name=password]').value`)).toBe('S3cret-Pear')

  await visit(`${here}/login`)
  model.script = [
    [{ tool: 'browser_open', args: { url: `${here}/login` } }],
    [{ tool: 'browser_sign_in', args: {} }],
    [{ tool: 'browser_elements', args: {} }],
    'Signed in.',
  ]
  await send(page, 'Sign in')
  await button('Use the saved password of ada@example.com').click()
  await waitIdle(page)
  expect(posts.at(-1)).toContain('S3cret-Pear')
  expect(results()[1]).toContain('filled in and sent')
  expect(results()[2]).toContain('Welcome')
  expect(JSON.stringify(model.requests)).not.toContain('S3cret-Pear')
  expect(readFileSync(path.join(a.data, 'browser', 'passwords.bin')).includes('S3cret')).toBe(false)
  await expect(a.app.evaluate(async ({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).resolves.toBe(1)

  // The other way: the user signs in by hand while the agent waits.
  model.script = [[{ tool: 'browser_open', args: { url: `${here}/login` } }], [{ tool: 'browser_sign_in', args: {} }], 'Done.']
  await send(page, 'Again')
  await button('I sign in myself').click()
  await page.getByText('The agent needs you to sign in to').waitFor()
  await button('Hand back').click()
  await waitIdle(page)
  expect(results().at(-1)).toContain('handed the browser back')

  await openSettings(page, 'Passwords')
  await page.getByText('ada@example.com').waitFor()
  expect(await page.getByText('S3cret-Pear').count()).toBe(0)
  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await page.getByText('S3cret-Pear').waitFor()
  await page.getByRole('button', { name: 'Hide', exact: true }).click()
  snap('passwords')
  await page.getByRole('button', { name: /^Delete the password/ }).click()
  await expect.poll(() => page.getByText('ada@example.com').count()).toBe(0)
})

it('keeps history, downloads and cookies, and clears them', async () => {
  await start()
  const { page } = a, here = `http://localhost:${port}`
  await page.getByLabel('Address').waitFor()
  const downloads = execFileSync('mktemp', ['-d']).toString().trim()
  await page.evaluate(async (dir) => { const h = (window as any).zeroth; const s = (await h.invoke('getState', [])).value.settings; await h.invoke('saveSettings', [{ ...s, browser: { ...s.browser, downloads: dir } }]) }, downloads)
  await visit(`${here}/`)
  await page.getByRole('tab', { name: 'Orchard' }).waitFor()
  await visit(`${here}/login`)
  await page.getByRole('tab', { name: 'Sign in' }).waitFor()
  await visit(`${here}/welcome`)
  await page.getByRole('tab', { name: 'Welcome' }).waitFor()
  await inPage(`document.querySelector('a').click()`)
  await expect.poll(() => { try { return readFileSync(path.join(downloads, 'report.txt'), 'utf8') } catch { return '' } }).toBe('MINE')

  const bar = page.getByLabel('Address')
  await bar.fill('orch')
  const over = await overPage(a)
  await over.locator('.guesses').getByText('Orchard').waitFor()
  await over.locator('.guesses').getByText('Search for "orch"').waitFor()
  snap('address-suggestions')
  await over.locator('.guesses').getByText('Orchard').click()
  await page.getByRole('tab', { name: 'Orchard' }).waitFor()

  await button('About this page').click()
  await over.getByText('1 cookie').waitFor()
  await over.getByText('Tools that this page offers the agent: add_to_basket').waitFor()
  snap('site-information')
  await over.getByLabel('The agent may use this site').selectOption('block')
  await expect.poll(() => settings().siteRules.sites).toEqual([{ host: 'localhost', browse: 'block' }])
  await over.getByRole('button', { name: 'Clear data of this site' }).click()
  await over.getByText('0 cookies').waitFor()
  await button('About this page').click()

  await button('More').click()
  snap('browser-menu')
  await over.locator('.more').getByText('History').click()
  await page.locator('.browser-list').getByText('Sign in').waitFor()
  await page.getByLabel('Search the history').fill('welcome')
  await expect.poll(() => page.locator('.browser-list .plain').count()).toBe(1)
  await button('Done').click()
  await button('More').click()
  await over.locator('.more').getByText('Downloads').click()
  await page.getByText('report.txt').waitFor()
  await button('Done').click()

  await openSettings(page, 'Browser')
  await button('Clear…').click()
  await page.getByLabel('Clear data from').selectOption('0')
  await button('Clear now').click()
  await page.getByText('Cleared.').waitFor()
  await page.locator('.sheet').getByRole('button', { name: 'Close' }).click()
  await closeSettings(page)
  await button('More').click()
  await over.locator('.more').getByText('History').click()
  await page.getByText('No pages yet.').waitFor()
})

it('finds text, zooms, adjusts styles and opens links in the panel', async () => {
  await start()
  const { page } = a, here = `http://localhost:${port}`
  await visit(`${here}/`)
  await page.getByRole('tab', { name: 'Orchard' }).waitFor()
  await page.getByLabel('Address').press('Control+f')
  await page.getByLabel('Find in the page').fill('apples')
  await page.getByText('1 of 3').waitFor()
  await button('Next').click()
  await page.getByText('2 of 3').waitFor()
  await page.getByLabel('Find in the page').press('Escape')
  await button('More').click()
  const over = await overPage(a), zoom = over.locator('.zoom').getByTitle('Reset'), fit = parseInt(await zoom.innerText())
  await over.getByRole('button', { name: 'Larger' }).click()
  await expect.poll(async () => parseInt(await zoom.innerText())).toBeGreaterThan(fit + 3)
  await zoom.click()
  await expect.poll(async () => parseInt(await zoom.innerText())).toBe(fit)
  await over.locator('body').press('Escape'); await over.locator('.more').waitFor({ state: 'detached' })

  await button('Comment').click()
  await page.getByText('Click something in the page').waitFor()
  await expect.poll(async () => { await inPage(`{ const e = document.getElementById('price'); for (const t of ['mousedown','mouseup','click']) e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, composed: true })) }`); return page.locator('.picked code').count() }).toBe(1)
  await button('Adjust').click()
  await page.getByLabel('Text size').fill('30px')
  await page.getByLabel('Text colour').fill('#0000ff')
  await expect.poll(() => inPage(`getComputedStyle(document.getElementById('price')).fontSize`)).toBe('30px')
  snap('adjust-styles')
  await page.getByRole('textbox', { name: 'Comment' }).fill('Bigger')
  await button('Add comment').click()
  model.script = [`See [the orchard](${here}/welcome).`]
  await send(page, 'Please')
  await waitIdle(page)
  const sent = JSON.stringify(model.requests.at(-1).messages)
  expect(sent).toContain('font-size: 30px (was 16px)')
  expect(sent).toContain('color: #0000ff (was rgb(200, 0, 0))')

  await page.getByRole('link', { name: 'the orchard' }).click()
  await page.getByRole('tab', { name: 'Welcome' }).waitFor()
  expect(await page.locator('.pane-tabs [role=tab]').count()).toBe(2)
})

it('uses tools of the page and the developer tools, after asking', async () => {
  await start({ browser: { developer: true } })
  const { page } = a, here = `http://localhost:${port}`
  model.script = [
    [{ tool: 'browser_open', args: { url: `${here}/` } }],
    [{ tool: 'browser_site_tool', args: { name: 'add_to_basket', input: { fruit: 'pear' } } }],
    [{ tool: 'browser_devtools', args: { method: 'Runtime.evaluate', params: { expression: 'document.title.length', returnByValue: true } } }],
    [{ tool: 'browser_devtools', args: { method: 'Network.enable' } }],
    [{ tool: 'browser_devtools', args: { method: 'Page.reload', events: 'Network.requestWillBeSent', wait_ms: 1000 } }],
    [{ tool: 'browser_devtools', args: { method: 'Network.getAllCookies' } }],
    [{ tool: 'browser_profile', args: { seconds: 1, reload: true } }],
    [{ tool: 'browser_history', args: { query: 'orchard' } }],
    'Done.',
  ]
  await send(page, 'Go')
  await page.getByRole('heading', { name: 'Use "add_to_basket" of localhost' }).waitFor()
  snap('site-tool')
  await button('Allow once').click()
  await page.getByRole('heading', { name: 'Use the developer tools on localhost' }).waitFor()
  await button('Allow this in this thread').click()
  await page.getByRole('heading', { name: 'Search your browsing history' }).waitFor()
  await button('Allow once').click()
  await waitIdle(page)
  const r = results()
  expect(r[0]).toContain('add_to_basket(fruit)')
  expect(r[1]).toBe('Added pear')
  expect(r[2]).toContain('"value": 7')
  expect(r[4]).toContain('/data.json')
  expect(r[5]).toContain('reaches beyond this page')
  expect(r[6]).toContain('First byte')
  expect(r[7]).toContain('Orchard')
  // Always, for the tools of this site: asked once, and the settings say so.
  const basket = [{ tool: 'browser_site_tool', args: { name: 'add_to_basket', input: { fruit: 'plum' } } }]
  model.script = [basket, basket, 'Twice.']
  await send(page, 'Again')
  await page.getByRole('button', { name: /^Always allow/ }).click()
  await page.getByText('Twice.').waitFor(); await waitIdle(page)
  expect(results().filter((x: string) => x === 'Added plum')).toHaveLength(2)
  await openSettings(page, 'Browser'); await page.locator('.site-rules tr', { hasText: 'localhost' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: '.artifacts/tour/site-tools-settings.png' })
})
