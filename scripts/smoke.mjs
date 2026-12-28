// Opens a packaged app with empty data and looks whether its window comes up: node scripts/smoke.mjs PROGRAM [PICTURE]
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const [program, picture] = process.argv.slice(2), data = mkdtempSync(path.join(tmpdir(), 'zeroth-smoke-')), nap = (ms) => new Promise((r) => setTimeout(r, ms))
const port = await new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) }) })
const env = { ...process.env, ZEROTH_DATA_DIR: data }
let screen
if (process.platform === 'linux' && !process.env.DISPLAY) { env.DISPLAY = ':96'; screen = spawn('Xvfb', [':96', '-screen', '0', '1600x1000x24'], { stdio: 'ignore' }); await nap(1000) }
// The command for the terminal is in the package too.
const help = await new Promise((ok) => { let text = ''; const p = spawn(program, ['--help'], { env }); p.stdout.on('data', (d) => { text += d }); p.on('error', () => ok({})); p.on('close', (code) => ok({ code, text })) })
if (help.code !== 0) throw new Error(`--help ended with ${help.code}`)
const home = path.dirname(path.resolve(program)), bin = path.join(home, process.platform === 'darwin' ? '../Resources/bin' : 'resources/bin'), win = process.platform === 'win32'
for (const name of ['0th', 'zeroth']) {
  const r = win ? spawnSync('cmd.exe', ['/d', '/c', path.join(bin, `${name}.cmd`), '--help'], { encoding: 'utf8' }) : spawnSync(path.join(bin, name), ['--help'], { encoding: 'utf8' })
  if (r.status !== 0 || !r.stdout.includes('0th run')) throw new Error(`${name} --help: ${r.status} ${r.stdout} ${r.stderr} ${r.error ?? ''}`)
}
let log = '', left
const app = spawn(program, [`--remote-debugging-port=${port}`, ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])], { env })
for (const s of [app.stdout, app.stderr]) s.on('data', (d) => { log += d })
app.on('exit', (code) => { left = code ?? 'a signal' })
try {
  let page
  for (let i = 0; i < 120 && !page; i++) {
    if (left !== undefined) throw new Error(`The app ended with ${left}`)
    await nap(500)
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => [])
    if (list.some((t) => t.url.startsWith('file:'))) page = (await chromium.connectOverCDP(`http://127.0.0.1:${port}`)).contexts()[0].pages().find((p) => p.url().startsWith('file:'))
  }
  if (!page) throw new Error('No window came up')
  await page.waitForSelector('.app', { timeout: 30_000 }); await nap(1500)
  if (picture) await page.screenshot({ path: picture })
  console.log(`It opens: ${await page.title()}`)
} catch (e) { console.error(log.slice(-4000)); console.error(e); process.exitCode = 1 } finally {
  app.kill(); for (let i = 0; i < 20 && left === undefined; i++) await nap(500)
  if (left === undefined) app.kill('SIGKILL')
  screen?.kill(); try { rmSync(data, { recursive: true, force: true, maxRetries: 5 }) } catch { /* Windows still holds a file */ }
}
process.exit()
