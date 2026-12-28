import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPlace } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp) => a.page.getByRole('button', { name, exact: true })
const nav = (name: string) => a.page.locator('.settings nav').getByRole('button', { name, exact: true })

it('lets the user, and not the agent, pick a device for a page', async () => {
  const site = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Port</title><button onclick="navigator.serial.requestPort().then(()=>document.title=\'got\',e=>document.title=e.name)">Connect</button>') })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  try {
    a = await launch(model.settings())
    const { page } = a, url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`
    await a.app.evaluate(({ dialog }) => { const g = globalThis as any; g.asked = []; dialog.showMessageBox = (async (_w: unknown, o: any) => { g.asked.push(o); return { response: g.pick ?? o.cancelId } }) as any })
    const asked = () => a.app.evaluate(() => (globalThis as any).asked as { message: string; buttons: string[] }[])
    await newThread(page)
    model.script = [[{ tool: 'browser_open', args: { url } }], (b) => [{ tool: 'browser_click', args: { ref: Number(/\[(\d+)\][^\n]*Connect/.exec(JSON.stringify(b.messages.at(-1)))![1]) } }], 'Clicked.']
    await send(page, 'connect it'); await waitIdle(page)
    expect(await asked()).toEqual([])
    const tab = (what: string) => a.app.evaluate(async ({ webContents }, [u, w]) => {
      const c = webContents.getAllWebContents().find((x) => x.getURL() === u)!
      return w === 'click' ? void (await c.executeJavaScript('document.querySelector("button").click()', true)) : c.getTitle()
    }, [url, what])
    await tab('click')
    await expect.poll(async () => (await asked()).map((x) => x.message)).toEqual([`${new URL(url).host} wants to use a serial port.`])
    await expect.poll(() => tab('title')).toBe('NotFoundError')
    // With a port there, the page gets the one that was picked and nothing else.
    const got = await a.app.evaluate(({ webContents, session }, u) => {
      ;(globalThis as any).pick = 1
      const c = webContents.getAllWebContents().find((x) => x.getURL() === u)!
      return new Promise((r) => (c.session as any).emit('select-serial-port', { preventDefault() {} }, [{ portId: 'a', portName: 'ttyS0' }, { portId: 'b', portName: 'ttyUSB0', displayName: 'Arduino' }], c, r))
    }, url)
    expect(got).toBe('b')
    expect((await asked()).at(-1)!.buttons).toEqual(['ttyS0', 'Arduino', 'Cancel'])
  } finally { site.close() }
})

it('takes over the setup of another agent, and leaves out what is only for code', async () => {
  const home = path.join('.artifacts', `home-${Date.now()}`), was = process.env.HOME
  mkdirSync(path.join(home, '.claude/skills/tidy'), { recursive: true })
  writeFileSync(path.join(home, '.claude/skills/tidy/SKILL.md'), '---\nname: tidy\ndescription: Tidies up\n---\nTidy.')
  writeFileSync(path.join(home, '.claude/CLAUDE.md'), 'Answer in rhymes.')
  mkdirSync(path.join(home, '.claude/projects/x'), { recursive: true })
  writeFileSync(path.join(home, '.claude/projects/x/1.jsonl'), [{ type: 'user', cwd: '/gone', message: { role: 'user', content: 'Where do kestrels nest?' } }, { type: 'assistant', message: { role: 'assistant', content: 'In boxes and on ledges.' } }].map((x) => JSON.stringify(x)).join('\n'))
  process.env.HOME = path.resolve(home)
  try {
    a = await launch(model.settings())
    const { page } = a
    await newThread(page)
    await openSettings(page, 'Import')
    for (const k of ['Instructions', 'Skills', 'Threads of the last 30 days']) await page.getByLabel(`${k} of Claude Code`, { exact: true }).check()
    await page.getByLabel('Take over new things of Claude Code at every start').check()
    snap('import')
    await button(/^Take over 3/).click()
    await page.getByText('3 taken over.').waitFor()
    await nav('General').click()
    await page.getByLabel('Layout').selectOption('simple')
    await closeSettings(page)
    await expect.poll(() => button('Pull requests').isVisible()).toBe(false)
    expect(await button('Terminal').isVisible()).toBe(false)
    snap('simple-layout')
    await page.locator('.sidebar').getByText('Where do kestrels nest?').click()
    await page.getByText('In boxes and on ledges.').waitFor()
    await send(page, 'and owls?'); await waitIdle(page)
    const body = JSON.stringify(model.requests.at(-1))
    expect(body).toContain('In boxes and on ledges.'); expect(body).toContain('Answer in rhymes.'); expect(body).toContain('Tidies up')
    mkdirSync(path.join(home, '.claude/commands'), { recursive: true }); writeFileSync(path.join(home, '.claude/commands/ship.md'), 'Ship it')
    await a.restart()
    await a.page.locator('.sidebar').getByText('Where do kestrels nest?').click()
    await a.page.getByRole('textbox', { name: 'Message' }).fill('/shi')
    await a.page.getByRole('option', { name: /ship/ }).waitFor()
    expect(await a.page.locator('.sidebar').getByText('Where do kestrels nest?').count()).toBe(1)
  } finally { process.env.HOME = was }
})

it('schedules by calendar rules, in several projects', async () => {
  a = await launch(model.settings())
  const { page } = a, second = path.join(a.workspace, 'sub')
  mkdirSync(second)
  await newThread(page)
  await openPlace(page, 'Scheduled'); await button('New task').click()
  const box = page.getByRole('dialog', { name: 'Scheduled tasks' })
  await box.getByLabel('Name').fill('Report'); await box.getByLabel('What to do').fill('Say hi')
  await box.getByLabel('When', { exact: false }).last().selectOption('')
  await box.getByLabel('Custom (cron or RRULE)').fill('FREQ=MONTHLY;BYDAY=XX')
  await box.getByText('BYDAY=XX does not fit here.').waitFor()
  await box.getByLabel('Custom (cron or RRULE)').fill('FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17')
  await box.getByText(/^Next: Fri.*; Fri.*; Fri/).waitFor()
  await box.getByLabel('Folders, one per line').fill(`${a.workspace}\n${second}\n/nowhere`)
  snap('calendar-rule')
  await button('Save task').click()
  await button('Run now').click()
  await expect.poll(() => model.requests.length).toBe(2)
  await waitIdle(page)
  await openPlace(page, 'Scheduled')
  await box.getByRole('button', { name: 'sub', exact: true }).waitFor()
})
