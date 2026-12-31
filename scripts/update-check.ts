// Updates the app while it runs and an agent works, on Windows or a Mac: see scripts/windows.sh and scripts/mac.sh.
//   Windows: SETUP is the installer of the next version; ROOT\app is where the first one was installed.
//   macOS: NEXT is the next bundle; it takes the place of ROOT/app/zeroth.app.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { type Page, chromium } from 'playwright-core'
import { FakeModel } from '../e2e/fake-model.ts'

const root = process.env.ROOT!, mac = process.platform === 'darwin', out = path.join(root, 'out'), data = path.join(root, 'data'), work = path.join(root, 'work'), bundle = path.join(root, 'app/zeroth.app')
for (const d of [data, work]) rmSync(d, { recursive: true, force: true })
for (const d of [out, data, work]) mkdirSync(d, { recursive: true })
const model = new FakeModel(); await model.start()
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ...model.settings(), trustNew: true, welcomed: true, recentWorkspaces: [work] }))
const port = await new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })
const start = () => {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: undefined }
  if (mac) execFileSync('open', ['-n', '--env', `ZEROTH_DATA_DIR=${data}`, bundle, '--args', '--use-mock-keychain', `--remote-debugging-port=${port}`], { env })
  else spawn(path.join(root, 'app/zeroth.exe'), [`--remote-debugging-port=${port}`], { env: { ...env, ZEROTH_DATA_DIR: data }, stdio: 'ignore', detached: true }).unref()
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const there = () => fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l: { url: string }[]) => l.some((t) => t.url.startsWith('file:')), () => false)
const connect = async () => {
  for (let i = 0; !(await there()); i++) { if (i > 90) throw new Error('no window'); await wait(1000) }
  const page = (await chromium.connectOverCDP(`http://127.0.0.1:${port}`)).contexts()[0]!.pages().find((p) => p.url().startsWith('file:'))!
  page.setDefaultTimeout(20_000); await page.waitForSelector('.app'); return page
}
const version = (p: Page) => p.evaluate(() => (window as any).zeroth.invoke('diagnostics', []).then((r: any) => /\d+\.\d+\.\d+[\w.-]*/.exec(r.value)?.[0])) as Promise<string>
let page: Page, failed = 0
const step = async (name: string, run: () => Promise<unknown>) => {
  try { const note = await run(); console.log(`ok    ${name}${typeof note === 'string' ? `: ${note}` : ''}`) } catch (e) { failed++; console.log(`FAIL  ${name}: ${(e as Error).message.slice(0, 1200)}`); await page?.screenshot({ path: path.join(out, `fail-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {}) }
}
const need = (ok: unknown, why: string) => { if (!ok) throw new Error(why) }
let old = '', seconds = mac ? 25 : 90
try {
  start()
  await step('starts', async () => { page = await connect(); return (old = await version(page)) })
  await step('has an agent at work, and something half typed', async () => {
    await page.locator('.sidebar').getByRole('button', { name: 'New thread', exact: true }).click(); await page.locator('.chat.fresh').waitFor()
    model.script = ['Kestrels hover.', [{ tool: 'shell', args: { command: `echo began > began.txt; sleep ${seconds}; echo done > done.txt` } }], 'All done.']
    const box = page.getByRole('textbox', { name: /Message/ })
    await box.fill('What do kestrels do?'); await box.press('Enter'); await page.getByText('Kestrels hover.').waitFor(); await page.locator('[data-status=idle]').first().waitFor()
    await box.fill('take your time'); await box.press('Enter')
    for (let i = 0; i < 30 && !existsSync(path.join(work, 'began.txt')); i++) { await wait(500); const b = page.locator('.approval').getByRole('button', { name: 'Allow once' }); if (await b.count()) await b.click().catch(() => {}) }
    need(existsSync(path.join(work, 'began.txt')), 'the command did not begin'); await box.fill('half typed'); await wait(300)
  })
  if (mac) {
    await step('is replaced, notices it, and goes on', async () => {
      rmSync(bundle, { recursive: true }); execFileSync('ditto', [process.env.NEXT!, bundle])
      await page.locator('.new-version').waitFor({ timeout: 60_000 }); await page.screenshot({ path: path.join(out, 'noticed.png') }); return page.locator('.new-version').innerText()
    })
    await step('restarts by itself once the agent is done', async () => {
      const card = page.locator('.new-version'); await card.getByRole('button', { name: 'Restart' }).click()
      await card.getByRole('button', { name: 'When done' }).click({ timeout: 4000 }).catch(() => {})
      for (let i = 0; await there(); i++) { need(i < 180, 'did not quit'); await wait(500) }
      need(existsSync(path.join(work, 'done.txt')), 'quit before the command was done')
    })
  } else {
    await step('the installer runs', async () => {
      const began = Date.now(), p = spawn(process.env.SETUP!, ['/S', `/D=${path.join(root, 'app')}`], { stdio: 'ignore', windowsVerbatimArguments: true, env: { ...process.env, ZEROTH_DATA_DIR: data } })
      let gone = 0; const look = setInterval(() => void there().then((x) => { if (!x) gone ||= Date.now() - began }), 300)
      const code = await new Promise((r) => { p.on('exit', r); p.on('error', r) }); clearInterval(look); need(code === 0, `ended with ${code}`)
      return `took ${Math.round((Date.now() - began) / 1000)} s; the app was gone after ${gone / 1000} s; the command ${existsSync(path.join(work, 'done.txt')) ? 'ended' : 'was cut off'}`
    })
    await wait(2000); if (!(await there())) start()
  }
  await step('is the new version', async () => { page = await connect(); const now = await version(page); need(now !== old, `still ${now}`); return now })
  await step('kept the thread, and what was half typed', async () => {
    await page.getByText('Kestrels hover.').waitFor(); await page.getByText('take your time').first().waitFor()
    await wait(1500); await page.screenshot({ path: path.join(out, 'after.png') })
    const draft = await page.getByRole('textbox', { name: /Message/ }).inputValue()
    return `draft "${draft}"; the end of the thread: ${(await page.locator('.timeline .column').innerText()).slice(-160).replace(/\s+/g, ' ')}`
  })
  await step('can go on', async () => { need(!(await page.locator('.new-version').count()), 'still says that it was replaced'); model.script = ['Still here.']; const box = page.getByRole('textbox', { name: /Message/ }); await box.fill('go on'); await box.press('Enter'); await page.getByText('Still here.').waitFor() })
} finally {
  if (mac) spawnSync('pkill', ['-f', `${bundle}/Contents/MacOS`]); else spawnSync('taskkill', ['/f', '/im', 'zeroth.exe'])
  model.stop()
}
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0)
