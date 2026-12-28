import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel, wm: ChildProcess, program: ChildProcess, inside: Browser
const env = { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' }
beforeAll(async () => { await startDisplay(); wm = spawn('openbox', [], { env, stdio: 'ignore' }) })
afterAll(() => { wm.kill(); stopDisplay() })
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await inside?.close().catch(() => {}); program?.kill(); await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const lastTool = () => model.requests.at(-1).messages.findLast((m: any) => m.role === 'tool')
const said = () => { const c = lastTool().content; return typeof c === 'string' ? c : c.map((x: any) => x.text ?? '').join('') }

it('uses a program on the desktop, but neither terminals nor itself', async () => {
  a = await launch({ ...model.settings(), computerUse: true, defaultApprovalMode: 'auto' })
  await newThread(a.page)
  // Any program with a window will do; this one can be looked into.
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-desk-')), page = path.join(dir, 'p.html')
  writeFileSync(page, '<title>Notes program</title><body style="margin:0"><textarea id="t" style="position:fixed;inset:0;font-size:30px"></textarea>')
  program = spawn('chromium', [`--app=file://${page}`, `--user-data-dir=${dir}/profile`, '--remote-debugging-port=9391', '--window-position=900,120', '--window-size=600,400', '--no-first-run'], { env, stdio: 'ignore' })
  for (let i = 0; !inside && i < 60; i++) inside = await chromium.connectOverCDP('http://127.0.0.1:9391').catch(() => new Promise<never>((r) => setTimeout(r, 250) as never))
  const field = inside.contexts()[0]!.pages()[0]!.locator('#t')
  await field.waitFor()

  // Pictures are at most 1280 wide, and this screen is 1600.
  const at = (x: number, y: number) => ({ x: x * 0.8, y: y * 0.8 })
  let clicked = ''
  model.script = [
    [{ tool: 'screen_view', args: { save: 'desk.png' } }],
    [{ tool: 'screen_click', args: at(1200, 350) }],
    () => { clicked = said(); return [{ tool: 'screen_type', args: { text: 'Hëllo from "zeroth"', key: 'Return' } }] },
    [{ tool: 'screen_type', args: { key: 'super+r' } }],
    'Written.',
  ]
  await send(a.page, 'write hello in the notes program')
  await a.page.getByRole('heading', { name: 'See your desktop' }).waitFor()
  await button('Allow this in this thread').click()
  await a.page.getByRole('heading', { name: /Use Chromium on your desktop/i }).waitFor()
  snap('desktop-approval')
  await button('Allow this in this thread').dispatchEvent('click') // the other window may cover it
  await waitIdle(a.page, 60_000)
  expect(clicked).toMatch(/Done\..*1280x800/s)
  expect(clicked).toMatch(/zeroth.*\(off limits\)/)
  expect(await field.inputValue()).toBe('Hëllo from "zeroth"\n')
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('Saved as desk.png (1600x1000)')
  expect(said()).toContain('belongs to the desktop')
  snap('desktop-used')

  // Up close, points count from the corner of the window.
  await field.evaluate((e: HTMLTextAreaElement) => { e.value = ''; e.blur(); (window as any).at = []; addEventListener('mousedown', (m) => (window as any).at.push(m.clientX, m.clientY)) })
  let near = ''
  const id = /\[(0x[0-9a-f]+)\] \S+: Notes program/.exec(clicked)![1]
  model.script = [[{ tool: 'screen_view', args: { window: id } }], () => { near = said(); return [{ tool: 'screen_click', args: { x: 100, y: 120 } }] }, [{ tool: 'screen_type', args: { text: 'near' } }], 'ok']
  await send(a.page, 'closer')
  await waitIdle(a.page, 60_000)
  expect(near).toMatch(/shows only one window\. The picture is \d+x\d+/)
  expect(await field.inputValue()).toBe('near')
  const hit = await inside.contexts()[0]!.pages()[0]!.evaluate(() => (window as any).at as number[])
  expect(Math.abs(hit[0]! - 100)).toBeLessThan(6)
  expect(hit[1]).toBeGreaterThan(80)

  // Opened by the agent itself, and watched in the side panel.
  let opened = ''
  model.script = [[{ tool: 'screen_open', args: { program: 'Featherpad' } }], () => { opened = said(); return 'open' }]
  await send(a.page, 'open an editor')
  await button('Allow this in this thread').dispatchEvent('click')
  await waitIdle(a.page, 60_000)
  expect(opened).toMatch(/Opened: \[0x\w+\] \w*feather/i)
  expect(await a.page.locator('.watch img').count()).toBe(1)
  snap('desktop-watched')
  spawn('pkill', ['-f', 'featherpad'])

  // Its own window and terminals stay out of reach, whatever was allowed before.
  const term = spawn('xterm', ['-geometry', '60x10+950+600'], { env, stdio: 'ignore' })
  await new Promise((r) => setTimeout(r, 1200))
  let first = ''
  model.script = [[{ tool: 'screen_view', args: {} }], [{ tool: 'screen_click', args: at(400, 60) }], () => { first = said(); return [{ tool: 'screen_click', args: at(1000, 650) }] }, 'No luck.']
  await send(a.page, 'now try the others')
  await waitIdle(a.page, 60_000)
  expect(first).toContain('Zeroth itself')
  expect(said()).toContain('is a terminal')
  term.kill()
  expect(existsSync(dir)).toBe(true)
})
