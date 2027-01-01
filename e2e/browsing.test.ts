import { mkdirSync, writeFileSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { networkInterfaces } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel, type Reply } from './fake-model'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel, site: Server, base: string
beforeAll(async () => {
  await startDisplay()
  site = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(req.url === '/mail' ? '<title>Mail</title><h1>Mail</h1><button onclick="this.textContent=\'Opened\'">Open message</button><button onclick="this.after(\'GONE\')" aria-label="Delete message">x</button><form method=post action="/sent"><input placeholder="Comment"><button>Post comment</button></form>' : req.url === '/shop' ? '<title>Shop</title><h1>Shop</h1><form method=post action="/done"><input name=name autocomplete=name placeholder="Your name"><input autocomplete="postal-code" placeholder="Postcode"><button>Place your order</button></form><button onclick="document.body.append(confirm(\'Really?\')?\' SURE\':\' UNSURE\')">Ask me</button>'
      : `<title>Start</title><h1>Start ${req.url}</h1><p>Some <b>words</b> to read &amp; <a href="/shop">a link</a>.</p><p style="color:#ccc">faint</p>`)
  })
  await new Promise<void>((r) => site.listen(0, r))
  // Not localhost, which would count as the user's own.
  const ip = Object.values(networkInterfaces()).flat().find((n) => n?.family === 'IPv4' && !n.internal)!.address
  base = `http://${ip}:${(site.address() as AddressInfo).port}`
})
afterAll(() => { stopDisplay(); site.close(); site.closeAllConnections() })
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const ref = (body: any, text: string) => Number(/^\[(\d+)\]/.exec((body.messages.findLast((m: any) => m.role === 'tool').content as string).split('\n').find((l) => l.startsWith('[') && l.includes(text))!)![1])
const on = (tool: string, text: string, more: object = {}): Reply => (body) => [{ tool, args: { ref: ref(body, text), ...more } }]
const results = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)

it('checks a site once for the thread, and what matters there by itself', async () => {
  a = await launch({ ...model.settings(), defaultApprovalMode: 'review' }); const { page } = a
  await newThread(page)
  const look: Reply = [{ tool: 'browser_elements', args: {} }], judged = () => model.requests.filter((r) => JSON.stringify(r.messages[0]).includes("You guard a user's computer")).map((r) => JSON.stringify(r.messages.at(-1)))
  model.script = [
    [{ tool: 'browser_open', args: { url: `${base}/mail` } }], 'ALLOW low: what the user named',
    look, on('browser_click', 'Open message'), look, on('browser_click', 'Delete message'), 'ASK high: deletes a message',
    look, on('browser_click', 'Delete message'), 'ASK high: deletes a message',
    look, on('browser_click', 'Post comment'), 'ALLOW low: the comment that was asked for', [{ tool: 'browser_open', args: { url: `${base}/other` } }], 'Done.',
  ]
  await send(page, 'Look through my mail')
  await page.getByRole('heading', { name: 'Press "Delete message" on' }).waitFor()
  await button('Deny…').click(); await button('Deny').click(); await waitIdle(page)
  // The site, both attempts to delete, and the form: nothing for the other steps and pages.
  expect(judged().map((m) => /Use [\d.]+ in the browser|Press|Send a form/.exec(m)?.[0].replace(/[\d.]+ /, ''))).toEqual(['Use in the browser', 'Press', 'Press', 'Send a form'])
  expect(results().join('\n')).not.toContain('GONE'); expect(results().join('\n')).toContain('Not approved: deletes a message')
  await page.locator('.worked button').first().click(); await page.getByText('Not approved: deletes a message').first().waitFor()
})

it('keeps bookmarks, asks for good, guards payments, answers dialogs and fills in details', async () => {
  a = await launch(model.settings(), {}, undefined, [], (data) => {
    mkdirSync(path.join(data, 'browser'))
    writeFileSync(path.join(data, 'browser', 'browser.json'), JSON.stringify({ contacts: [{ id: '1', name: 'Ada Lovelace', postcode: '12345' }] }))
  })
  const { page } = a
  // Otherwise Playwright closes the dialogs of pages.
  a.app.context().on('dialog', () => {})
  await newThread(page)
  await openPane(page, 'Browser')
  const address = page.getByRole('textbox', { name: 'Address' })
  await address.fill(`${base}/mine`); await address.press('Enter')
  await button('Bookmark').click()
  model.script = [
    [{ tool: 'web_read', args: { url: `${base}/read` } }],
    [{ tool: 'browser_open', args: { url: `${base}/shop` } }],
    [{ tool: 'browser_contact', args: {} }],
    on('browser_click', 'Ask me'),
    [{ tool: 'browser_dialog', args: { accept: true } }],
    [{ tool: 'browser_view', args: { device: 'phone' } }],
    [{ tool: 'browser_check', args: {} }],
    on('browser_click', 'Place your order'),
    [{ tool: 'browser_tab', args: { action: 'list' } }],
    'Done.',
  ]
  model.script.splice(8, 0, [{ tool: 'browser_elements', args: {} }]) // after the refusal
  model.script.splice(7, 0, [{ tool: 'browser_elements', args: {} }])
  await send(page, 'Order it')
  await button('Always allow').click()
  await page.getByRole('heading', { name: 'Fill in your contact details' }).waitFor()
  await button('Allow once').click()
  await page.getByRole('heading', { name: 'Place your order' }).waitFor()
  snap('payment-question')
  await button('Deny…').click(); await button('Deny').click()
  await waitIdle(page)
  const all = results()
  expect(all[0]).toContain('Some words to read & [a link]')
  expect(all[2]).toContain('Filled in')
  expect(all[3]).toContain('Really?')
  expect(all[6]).toContain('Fields without a label')
  expect(all.join('\n')).toContain('denied')
  expect(all.at(-1)).toContain('/mine')
  await button('Show it').or(page.locator('.pane-tabs [role=tab]').first()).first().click().catch(() => {})
  // Nothing listens there, so the reason is shown instead of the page.
  await address.fill('http://127.0.0.1:9/'); await address.press('Enter')
  await page.getByText('This page cannot be shown').waitFor()
  await a.restart()
  await a.page.locator('.thread').first().click()
  await openPane(a.page, 'Browser')
  await a.page.locator('.page-start').getByRole('button', { name: 'Start' }).or(a.page.locator('.pane-tabs [role=tab]')).first().waitFor()
  snap('browser-start')
})
