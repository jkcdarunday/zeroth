// Records docs/media/*.gif for the README from the real app: scripts/demo.sh [agent | phone]. The model plays back a script,
// so that it is short and looks the same each time. With LIVE_LLAMA a real model on that llama-server does the work instead, and nothing is prepared for it.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { type Server, createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { TOOLS } from '../src/core/helpers'
import { FakeModel, type Reply } from './fake-model'
import { type App, launch, newThread, openPane, startDisplay, stopDisplay, waitIdle } from './harness'

const wanted = process.env.DEMO, model = new FakeModel(), nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
const [W, H] = (process.env.E2E_SIZE ?? '1600x1000').split('x').map(Number) as [number, number]
let a: App, film: ChildProcess | undefined
const live = process.env.LIVE_LLAMA, label = process.env.LIVE_NAME
/** Passes everything on to the real server and notes what was asked. The model can go by a plainer name than its file. */
let relay: Server | undefined, real = ''
/** When the thread waited for the model, for its next step or for whether a step is safe. Titles are asked for on the side. */
const waits: [number, number][] = []
const startRelay = async () => {
  real = ((await (await fetch(`${live}/v1/models`)).json()) as { data: { id: string }[] }).data[0]!.id
  relay = createServer(async (req, res) => {
    let raw = '', from = 0; for await (const c of req) raw += c
    const gone = new AbortController(); res.on('close', () => gone.abort())
    try {
      let body = raw
      if (raw) { const o = JSON.parse(raw); model.requests.push(o); if (o.tools?.length || /ALLOW/.test(JSON.stringify(o.messages?.[0]))) from = Date.now(); body = JSON.stringify({ ...o, ...(o.model ? { model: real } : {}) }) }
      const r = await fetch(live + req.url!, { method: req.method, headers: { 'content-type': 'application/json' }, body: body || undefined, signal: gone.signal })
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json' })
      if (req.url === '/v1/models') return void res.end((await r.text()).replaceAll(real, label ?? real))
      for await (const part of r.body ?? []) res.write(part)
      res.end()
    } catch { res.destroy() }
    if (from) waits.push([from, Date.now()])
  })
  await new Promise<void>((r) => relay!.listen(0, '127.0.0.1', r))
  model.name = label ?? real; model.url = `http://127.0.0.1:${(relay.address() as { port: number }).port}`
}
beforeAll(async () => { if (wanted) { await startDisplay(); await (live ? startRelay() : model.start()) } })
afterAll(() => { relay?.close(); relay?.closeAllConnections(); model.stop(); stopDisplay() })
afterEach(async () => { film?.kill('SIGINT'); await a?.close() })

const open = async (more: object = {}, files = {}) => {
  if (!live) model.name = 'demo-model'
  const s = model.settings(); s.providers[0]!.name = 'llama-server'
  a = await launch({ ...s, theme: 'dark', defaultApprovalMode: 'review', ...(live ? { defaultEffort: 'low', requestTimeoutSec: 600 } : {}), ...more }, files, undefined, [], (data) => writeFileSync(path.join(data, 'window.json'), JSON.stringify({ x: 0, y: 0, width: W, height: H })))
  model.verdict = 'ALLOW low: this is what the user asked to try'
  await newThread(a.page); return a.page
}
const record = async (name: string) => {
  mkdirSync('.artifacts/demo', { recursive: true })
  film = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'x11grab', '-draw_mouse', '0', '-framerate', '25', '-video_size', `${W}x${H}`, '-i', process.env.E2E_DISPLAY ?? ':98', '-c:v', 'libx264', '-qp', '0', '-preset', 'ultrafast', `.artifacts/demo/${name}.mkv`], { stdio: 'inherit' })
  started = Date.now(); await nap(900)
}
let started = 0
/** Ends the film. Of a real model it also notes how to show it: waiting for the model 10 times as fast, and all that it does at its real speed. */
const cut = async (name: string) => {
  const gone = new Promise((r) => film!.once('exit', r)), end = Date.now(); film!.kill('SIGINT'); await gone; film = undefined
  if (!live) return
  // The first picture comes a moment after the start of the program.
  const length = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', `.artifacts/demo/${name}.mkv`], { encoding: 'utf8' })), zero = end - length * 1000
  const shown = waits.map(([from, to]) => [(from - zero) / 1000, (to - zero) / 1000] as const).filter(([from, to]) => from > 0 && to - from > 0.3)
  console.log('film starts after', zero - started, 'ms; waited', shown.reduce((n, [from, to]) => n + to - from, 0).toFixed(1), 's of', length)
  writeFileSync(`.artifacts/demo/${name}.speed`, ['T', ...shown.map(([from, to]) => `0.9*clip(T-${from.toFixed(2)},0,${(to - from).toFixed(2)})`)].join('-'))
}
const ask = async (page: Page, text: string) => {
  const box = page.getByRole('textbox', { name: 'Message' }); await box.click()
  // Tools are picked from the list that comes with @, which stays long enough to be read. It adds the space behind them.
  for (const part of text.split(/(@\w+) ?/)) {
    if (!part.startsWith('@')) { await box.pressSequentially(part, { delay: 28 }); continue }
    await box.press('@'); await page.getByRole('option', { name: part.slice(1), exact: true }).waitFor(); await nap(900)
    await box.pressSequentially(part.slice(1, 3), { delay: 120 }); await nap(500); await box.press('Enter')
  }
  await nap(400); await box.press('Enter')
  await page.locator('.chat:not([data-status=idle])').waitFor({ timeout: 3000 }).catch(() => {})
}
const after = (ms: number, r: Reply): Reply => async (body: any) => { await nap(ms); return typeof r === 'function' ? r(body) : r }
const said = (body: any) => { const c = body.messages.findLast((m: any) => m.role === 'tool').content; return typeof c === 'string' ? c : c.map((x: any) => x.text ?? '').join('\n') }
/** The number of an element in what the tool said last, found by its text as a model would. */
const on = (tool: string, text: string, more: object = {}): Reply => (body) => {
  const line = said(body).split('\n').find((l: string) => /^\[\d+\]/.test(l) && l.includes(text)); if (!line) throw new Error(`no "${text}" in\n${said(body)}`)
  return [{ tool, args: { ref: Number(/\d+/.exec(line)![0]), ...more } }]
}
const STEPS = ['Write the page', 'Try it in the browser', 'Try it on the phone']
const plan = (now: number): Reply => [{ tool: 'update_plan', args: { steps: STEPS.map((step, i) => ({ step, status: i < now ? 'completed' : i === now ? 'in_progress' : 'pending' })) } }]
const PHONE = { on: true, system: 'android-37.2/google_apis' }, there = existsSync(path.join(TOOLS, 'android/emulator'))
const startPhone = async (page: Page) => {
  await openPane(page, 'Android'); await page.getByRole('button', { name: 'Start', exact: true }).click()
  await page.getByLabel('Screen of the phone').waitFor({ timeout: 120_000 }); await nap(12_000)
}
/** Out of sight, so that it comes up when the agent turns to it. It keeps running. */
const hidePhone = async (page: Page) => {
  await page.getByRole('button', { name: /^Close tab/ }).first().click()
  const hide = page.getByRole('button', { name: 'Hide the side panel' }); if (await hide.isVisible().catch(() => false)) await hide.click()
  await page.getByLabel('Screen of the phone').waitFor({ state: 'detached' }); await nap(800)
}
/** A command in the phone of this test, found by its folder, as the user can have one running too. */
const inPhone = (command: string) => {
  for (const pid of readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    let env: Record<string, string>, args: string[]
    try { args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'); env = Object.fromEntries(readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) } catch { continue }
    const port = Number(args[args.indexOf('-port') + 1])
    if (!env.ANDROID_AVD_HOME?.startsWith(a.data) || !args.includes('-port')) continue
    return execFileSync(path.join(TOOLS, 'android/platform-tools/adb'), ['-s', `127.0.0.1:${port + 1}`, 'shell', command], { env: { ...process.env, ...env }, encoding: 'utf8' })
  }
  throw new Error('The phone does not run.')
}
/** New users start with "Approve for me", so nothing may be asked in the pictures. */
const unasked = (page: Page) => {
  let asked = '', on = true; const box = page.locator('.approval').first()
  void (async () => { while (on) { if (await box.isVisible().catch(() => false)) {
    asked ||= await box.innerText().catch(() => 'something')
    // Whoever watches a real model answers what it asks, and not again and again for the same app.
    if (live) { console.log('ASKED', await box.innerText().catch(() => '')); await nap(1800); const thread = box.getByRole('button', { name: 'Allow this in this thread' }); await (await thread.isVisible() ? thread : box.getByRole('button', { name: 'Allow once' })).click({ timeout: 3000 }).catch(() => {}); await nap(500) }
  } await nap(100) } })()
  return () => { on = false; if (!live) expect(asked).toBe('') }
}
/** What the tools answered in the thread. A real model is also asked for titles and verdicts in between. */
const answers = () => model.requests.filter((r) => r.tools?.length).at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => JSON.stringify(m.content)) as string[]

it.skipIf(wanted !== 'agent' || !there)('an agent writes a page, and tries it in the browser and on the phone', async () => {
  const good = readFileSync('e2e/fixtures/demo-timer.html', 'utf8'), bad = good.replace('list.append(item)', 'list.replaceChildren(item)')
  expect(bad).not.toBe(good)
  const page = await open({ android: PHONE, commandNet: 'all' })
  await startPhone(page)
  // The first start of Chrome asks about accounts and notifications. This phone is only for the recording, so that is marked as seen.
  const prefs = '/data/data/com.android.chrome/shared_prefs/com.android.chrome_preferences.xml', show = 'am start -W -a android.intent.action.VIEW -d http://10.0.2.2:8000/ com.android.chrome'
  inPhone(`pm grant com.android.chrome android.permission.POST_NOTIFICATIONS; ${show}`); await nap(6000)
  inPhone(`am force-stop com.android.chrome; su 0 sed -i 's#</map>#<boolean name="first_run_flow" value="true" /></map>#' ${prefs}; ${show}`)
  await nap(12_000); await page.screenshot({ path: '.artifacts/demo/before.png' }); inPhone('input keyevent 3'); await nap(1500)
  model.script = [
    after(400, plan(0)), after(200, [{ tool: 'write_file', args: { path: 'index.html', content: bad } }]), after(500, plan(1)),
    [{ tool: 'browser_open', args: { url: 'index.html' } }],
    after(900, on('browser_type', 'What will you do', { text: 'Write the README', submit: true })), after(500, [{ tool: 'browser_elements', args: {} }]),
    on('browser_type', 'What will you do', { text: 'Record a demo', submit: true }), after(900, [{ tool: 'browser_screenshot', args: {} }]),
    after(700, [{ tool: 'edit_file', args: { path: 'index.html', old_text: 'list.replaceChildren(item)', new_text: 'list.append(item)' } }]),
    after(500, [{ tool: 'browser_open', args: { url: 'index.html' } }]), after(500, on('browser_type', 'What will you do', { text: 'Write the README', submit: true })),
    [{ tool: 'browser_elements', args: {} }], on('browser_type', 'What will you do', { text: 'Record a demo', submit: true }), [{ tool: 'browser_elements', args: {} }],
    on('browser_click', 'Write the README'), after(900, plan(2)),
    after(200, [{ tool: 'terminal_start', args: { command: 'python3 -m http.server 8000' } }]), after(900, [{ tool: 'android_open', args: { link: 'http://10.0.2.2:8000/' } }]),
    after(700, on('android_type', 'What will you do', { text: 'Try it on the phone', enter: true })), after(500, on('android_tap', 'Start')), after(1200, [{ tool: 'android_look', args: {} }]), after(300, plan(3)),
    'The timer is in `index.html` and works in the browser and on the phone.\n\nWhile trying it I saw that a second task **replaced the first one**. I fixed that and tried again.',
  ]
  await hidePhone(page); await record('agent')
  await ask(page, 'Make a focus timer with a task list as one page. Try it in the @browser and on the @phone'); const done = unasked(page)
  await waitIdle(page, live ? 480_000 : 70_000); await nap(live ? 4000 : 2500); await cut('agent'); done()
  if (live) { await page.screenshot({ path: `.artifacts/demo/${wanted}-end.png` }); console.log((await page.locator('.chat').innerText()).slice(-4000)) }
  // The recording may only claim what happened.
  const seen = answers(); console.log(seen.slice(-6).join('\n').slice(0, 5000))
  if (!live) expect(seen.join('\n')).toMatch(/Try it on the phone[^]*Pause|Pause[^]*Try it on the phone/)
}, live ? 1_200_000 : 300_000)

it.skipIf(wanted !== 'phone' || !there)('an agent uses the phone', async () => {
  const page = await open({ android: PHONE }); await startPhone(page)
  model.script = [
    after(250, [{ tool: 'android_open', args: { app: 'settings' } }]), after(250, [{ tool: 'android_swipe', args: { direction: 'up' } }]), after(250, on('android_tap', 'Display')),
    after(500, on('android_tap', 'Dark theme')), after(500, on('android_tap', 'Use dark theme')), after(1000, [{ tool: 'android_look', args: {} }]), after(300, [{ tool: 'android_key', args: { key: 'home' } }]),
    'Dark theme is on. You find it under **Settings → Display**.',
  ]
  await hidePhone(page); await record('phone')
  await ask(page, 'Turn on dark theme on the @phone')
  const done = unasked(page)
  await waitIdle(page, live ? 900_000 : 90_000); await nap(2500); await cut('phone'); done()
  if (live) { await page.screenshot({ path: `.artifacts/demo/${wanted}-end.png` }); console.log((await page.locator('.chat').innerText()).slice(-4000)) }
  // The recording may only claim what happened.
  if (live) console.log(answers().slice(-4).join('\n').slice(0, 4000))
  else expect(answers().join('\n')).toMatch(/Use dark theme[^\n]*\bon\b|checked/)
}, live ? 1_200_000 : 260_000)
