// Drives the Windows build, under Wine (scripts/wine.sh) or on Windows itself (scripts/windows.sh), where ROOT is a folder of its own.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { type Page, chromium } from 'playwright-core'
import { openPane } from '../e2e/harness'
import { projectStep } from './project-check'
import { scrollStep } from './scroll-check'
import { FakeModel } from '../e2e/fake-model.ts'

const real = process.platform === 'win32'
const C = real ? process.env.ROOT! : path.join(process.env.WINEPREFIX!, 'drive_c'), out = process.env.OUT ?? '/tmp/windows'
const win = (p: string) => `${real ? C : 'C:'}\\${p}`
const run = (file: string, args: string[], env = {}) => spawn(real ? file : 'wine', real ? args : [file, ...args], { env: { ...process.env, ...env }, stdio: 'ignore', detached: true })
rmSync(path.join(C, 'data'), { recursive: true, force: true }); rmSync(path.join(C, 'work'), { recursive: true, force: true })
mkdirSync(path.join(C, 'data')); mkdirSync(path.join(C, 'work/app/src'), { recursive: true }); mkdirSync(out, { recursive: true })
// Wine's PowerShell is an empty stand-in that ends at once.
if (!real) rmSync(path.join(C, 'windows/system32/WindowsPowerShell'), { recursive: true, force: true })
const app = path.join(C, 'work/app'), git = (...a: string[]) => execFileSync('git', ['-c', 'safe.directory=*', ...a], { cwd: app }).toString()
writeFileSync(path.join(app, 'src/kestrel.ts'), 'export const speed = 80\n')
git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('add', '-A'); git('commit', '-qm', 'x')
const model = new FakeModel(); await model.start()
const site = createServer((_, res) => res.end('<title>Fixture</title><h1>Kestrel page</h1><button onclick="this.textContent=\'Clicked\'">Press</button>'))
await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${(site.address() as { port: number }).port}/`
writeFileSync(path.join(C, 'data/settings.json'), JSON.stringify({ ...model.settings(), computerUse: true, selectKey: 'Ctrl+Shift+Y', trustNew: true, welcomed: true, recentWorkspaces: [win('work\\app')] }))
const port = await new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })
const notepads = () => (real ? execFileSync('tasklist', ['/fi', 'imagename eq notepad.exe', '/fo', 'csv', '/nh']).toString().split('\n').flatMap((l) => Number(l.split('","')[1]) || []) : [])
const before = notepads(), opened: number[] = []
const child = run(path.join(C, 'app/zeroth.exe'), [...(real ? [] : ['--no-sandbox', '--disable-gpu']), `--remote-debugging-port=${port}`], { ZEROTH_DATA_DIR: win('data') })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
let failed = 0, page: Page
const step = async (name: string, run: () => Promise<unknown>) => {
  try { const note = await run(); console.log(`ok    ${name}${typeof note === 'string' ? `: ${note}` : ''}`) } catch (e) {
    failed++; console.log(`FAIL  ${name}: ${(e as Error).message.slice(0, 3000)}`)
    await page?.screenshot({ path: path.join(out, `fail-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {})
  }
}
const need = (ok: unknown, why: string) => { if (!ok) throw new Error(why) }
const last = () => JSON.stringify(model.requests.at(-1)?.messages ?? '')
const say = async (text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter'); await wait(300) }
const idle = () => page.locator('[data-status=idle]').first().waitFor()
try {
  await step('starts', async () => {
    for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l: { url: string }[]) => l.some((t) => t.url.startsWith('file:')), () => false)); i++) { need(i < 90, `no window; ${child.exitCode === null ? 'running' : `ended with ${child.exitCode}`}; ${await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.text(), (e: Error) => String(e.cause ?? e))}`); await wait(1000) }
    page = (await chromium.connectOverCDP(`http://127.0.0.1:${port}`)).contexts()[0]!.pages().find((p) => p.url().startsWith('file:'))!
    page.setDefaultTimeout(20_000)
    await page.waitForSelector('.app')
  })
  await step('opens a project', async () => {
    await page.locator('.sidebar').getByRole('button', { name: 'New thread', exact: true }).click()
    await page.getByRole('textbox', { name: 'Message' }).waitFor()
  })
  await step('writes, edits, reads and searches files', async () => {
    model.script = [[{ tool: 'write_file', args: { path: 'src/new/made.ts', content: 'one\n' } }], [{ tool: 'edit_file', args: { path: 'src\\new\\made.ts', old_text: 'one', new_text: 'two' } }], [{ tool: 'read_file', args: { path: 'src/new/made.ts' } }], [{ tool: 'search', args: { pattern: 'speed' } }], [{ tool: 'list_dir', args: {} }], 'Files done.']
    await say('files'); await page.getByText('Files done.').waitFor(); await idle()
    need(readFileSync(path.join(app, 'src/new/made.ts'), 'utf8') === 'two\n', 'not edited')
    need(/src[\\/]+kestrel\.ts:1/.test(last()), `search: ${last().slice(-500)}`)
  })
  await step('keeps the agent inside the project', async () => {
    model.script = [[{ tool: 'write_file', args: { path: '..\\out.txt', content: 'x' } }], 'Tried.']
    await say('escape'); await page.locator('.approval').waitFor(); await page.locator('.approval').getByRole('button', { name: /^Deny/ }).click()
    const sure = page.locator('.approval').getByRole('button', { name: 'Deny', exact: true }); if (await sure.count()) await sure.click()
    await idle(); need(!existsSync(path.join(C, 'work/out.txt')), 'written')
  })
  await step('asks before every command, and runs it', async () => {
    model.script = [[{ tool: 'shell', args: { command: 'uname -s; pwd; echo $((6*7))' } }], 'Command done.']
    await say('command'); await page.locator('.approval').getByRole('button', { name: 'Allow once' }).click(); await page.getByText('Command done.').waitFor()
    need(/MINGW/.test(last()) && last().includes('42'), last().slice(-600)); return 'bash of Git for Windows'
  })
  await step('stops a command with everything it started', async () => {
    model.script = [[{ tool: 'shell', args: { command: 'sleep 300 & sleep 300' } }], 'x']
    await say('long'); await page.locator('.approval').getByRole('button', { name: 'Allow once' }).click(); await wait(2500)
    await page.getByRole('button', { name: 'Stop', exact: true }).click(); await idle(); await wait(1500)
    model.script = []
    const left = (real ? execFileSync('tasklist', ['/fi', 'imagename eq sleep.exe']) : execFileSync('ps', ['axo', 'pid,ppid,stat,args'])).toString().split('\n').filter((l) => /sleep\.exe|bash\.exe/.test(l) && !l.includes('defunct')); need(!left.length, left.join(' ; '))
  })
  await step('shows changes', async () => {
    await openPane(page, 'Changes'); await page.locator('.pane').getByText('made.ts').first().waitFor(); await page.screenshot({ path: path.join(out, 'changes.png') })
  })
  await step('works in a terminal', async () => {
    await openPane(page, 'Terminal')
    const open = page.getByRole('button', { name: /New terminal|Open a terminal/ }); if (await open.count()) await open.first().click()
    await page.locator('.xterm-screen').first().click(); await wait(2500); await page.keyboard.type(real ? 'echo "term-$env:OS"\r' : 'set /a 40+2 & echo term-%OS%\r'); await wait(3000)
    await page.screenshot({ path: path.join(out, 'terminal.png') })
    const id = await page.evaluate(async () => { const s = (await (window as any).zeroth.invoke('getState', [])).value; const t = (await (window as any).zeroth.invoke('getThread', [s.threads[0].id])).value.terminals.at(-1); return (await (window as any).zeroth.invoke('terminalReplay', [t.id])).value })
    need(JSON.stringify(id).includes('term-Windows_NT'), JSON.stringify(id).slice(-400))
  })
  await step('browses', async () => {
    model.script = [[{ tool: 'browser_open', args: { url } }], [{ tool: 'browser_read', args: {} }], 'Browsed.']
    await say('browse')
    for (let i = 0; i < 3 && !(await page.getByText('Browsed.').count()); i++) { await wait(2500); const b = page.locator('.approval').getByRole('button', { name: /Allow/ }).first(); if (await b.count()) await b.click() }
    await page.getByText('Browsed.').waitFor(); need(last().includes('Kestrel page'), last().slice(-500))
  })
  await step('works in a separate copy and brings it back', async () => {
    const r = await page.evaluate(async (folder) => {
      const call = async (m: string, ...a: unknown[]) => { const x = await (window as any).zeroth.invoke(m, a); if (!x.ok) throw new Error(`${m}: ${x.error}`); return x.value }
      const t = await call('createThread', folder, { worktree: true, withChanges: true })
      const there = (await call('readFile', t.id, 'src/new/made.ts')); const note = await call('handOff', t.id); return { workspace: t.workspace, there, note }
    }, win('work\\app'))
    need(JSON.stringify(r.there).includes('two'), JSON.stringify(r)); return r.workspace
  })
  await step('uses a program on the desktop, but no terminal', async () => {
    const note = path.join(C, 'work/note.txt'); writeFileSync(note, '\ufeff')
    opened.push(run('notepad', [win('work\\note.txt')]).pid!, (real ? run('conhost.exe', ['cmd.exe']) : run('wineconsole', ['cmd'])).pid!)
    await wait(5000)
    let list = '', near = '', refused = ''
    const said = () => { const c = model.requests.at(-1).messages.findLast((m: any) => m.role === 'tool').content; return typeof c === 'string' ? c : c.map((x: any) => x.text ?? '').join('') }
    const id = (what: RegExp) => list.split('\n').find((l) => what.test(l))?.match(/0x[0-9a-f]+/)?.[0] ?? 'none'
    model.script = [
      [{ tool: 'screen_view', args: {} }],
      () => { list = said(); return [{ tool: 'screen_view', args: { window: id(/notepad/i) } }] },
      () => { near = said(); return [{ tool: 'screen_click', args: { x: 150, y: 150 } }] },
      [{ tool: 'screen_type', args: { text: 'Kestrel "ü€😀"\nline two', key: 'ctrl+s' } }],
      () => { near += said(); return [{ tool: 'screen_focus', args: { window: id(/cmd\.exe|WindowsTerminal|conhost/i) } }] },
      () => { refused = said(); return [{ tool: 'screen_type', args: { key: 'ctrl+Escape' } }] },
      'Desktop done.',
    ]
    await say('desktop')
    for (let i = 0; i < 20 && !(await page.getByText('Desktop done.').count()); i++) { await wait(1200); const b = page.locator('.approval').getByRole('button', { name: 'Allow this in this thread' }).first(); if (await b.count()) await b.dispatchEvent('click') }
    if (!real) execFileSync('scrot', ['-o', path.join(out, 'desktop.png')])
    const text = readFileSync(note, 'utf8').replace(/^\uFEFF/, '')
    need(text === 'Kestrel "ü€😀"\r\nline two', `${JSON.stringify(text)} | ${list} | ${near} | ${refused} | ${last().slice(-300)}`)
    need(/is a terminal/.test(refused), refused); need(last().includes('belongs to the desktop'), last().slice(-300))
  })
  if (real) await step('asks about text selected in another program', async () => {
    let list = ''
    const said = () => { const c = model.requests.at(-1).messages.findLast((m: any) => m.role === 'tool').content; return typeof c === 'string' ? c : c.map((x: any) => x.text ?? '').join('') }
    model.script = [[{ tool: 'screen_view', args: {} }], () => { list = said(); return [{ tool: 'screen_focus', args: { window: list.split('\n').find((l) => /notepad/i.test(l))?.match(/0x[0-9a-f]+/)?.[0] ?? 'none' } }] }, [{ tool: 'screen_type', args: { key: 'ctrl+a' } }], [{ tool: 'screen_type', args: { key: 'ctrl+shift+y' } }], 'Selected done.']
    await say('select'); await page.getByText('Selected done.').waitFor()
    const quick = async () => page.context().pages().find((p) => p.url().endsWith('#quick'))
    for (let i = 0; i < 20 && !(await quick()); i++) await wait(500)
    const q = (await quick())!; need(q, `the quick chat did not open: ${JSON.stringify(model.requests.at(-1).messages.slice(-6).map((m: any) => m.content)).slice(0, 1200)}`); await q.locator('.picked-text, .error').first().waitFor()
    const shown = await q.locator('body').innerText(); await q.screenshot({ path: path.join(out, 'selected.png') })
    need(shown.includes('Kestrel'), shown)
  })
  if (real) await step('holds commands back from writing outside, without asking', async () => {
    const outside = path.join(C, 'outside.txt'), got: string[] = []
    const limit = (on: boolean) => page.evaluate(async (windowsSandbox) => { const h = (window as any).zeroth, { settings } = (await h.invoke('getState', [])).value; const r = await h.invoke('saveSettings', [{ ...settings, windowsSandbox }]); if (!r.ok) throw new Error(r.error) }, on)
    await limit(true)
    model.script = [
      [{ tool: 'shell', args: { command: 'Set-Content -Path inside.txt -Value one; Get-Content inside.txt; git status --short | Select-Object -First 2' } }],
      () => { got.push(last()); return [{ tool: 'shell', args: { command: `Set-Content -Path '${win('outside.txt')}' -Value two` } }] },
      () => { got.push(last()); return 'Held back.' }]
    await say('sandbox'); await page.getByText('Held back.').waitFor()
    await limit(false)
    need(/one/.test(got[0]!) && /writes only in the workspace/.test(got[0]!), got[0]!.slice(-500)); need(!existsSync(outside) && /denied/i.test(got[1]!), got[1]!.slice(-500))
  })
  // With WSL=NAME: a Linux there, with Node 22 and git, and a repository in ~/zeroth-test/app.
  if (process.env.WSL) await step('works in a project inside WSL', async () => {
    const name = process.env.WSL!, inside = (c: string) => execFileSync('wsl.exe', ['-d', name, '--exec', 'sh', '-c', c]).toString().trim(), folder = inside('rm -rf ~/.zeroth ~/zeroth-test/app/made.txt; echo ~/zeroth-test/app')
    const listed = await page.evaluate(async () => JSON.stringify((await (window as any).zeroth.invoke('sshAliases', [])).value ?? ''))
    await page.evaluate(async (name) => { const h = (window as any).zeroth, { settings } = (await h.invoke('getState', [])).value; const r = await h.invoke('saveSettings', [{ ...settings, sshHosts: [`wsl:${name}`] }]); if (!r.ok) throw new Error(r.error) }, name)
    await page.evaluate((name) => void (window as any).zeroth.invoke('connectHost', [`wsl:${name}`]), name)
    let hosts = ''
    for (let i = 0; !/"on"/.test(hosts); i++) { need(i < 90, hosts); await wait(1000); hosts = await page.evaluate(async () => JSON.stringify((await (window as any).zeroth.invoke('getState', [])).value.hosts)) }
    await page.locator('.sidebar').getByRole('button', { name: 'New thread', exact: true }).click()
    await page.getByRole('button', { name: 'Computer' }).click(); await page.getByRole('menuitemradio', { name: `wsl:${name}` }).click()
    await page.getByPlaceholder('/path/to/project').fill(folder); await page.getByText(/A git repository, on/).waitFor(); await page.getByRole('button', { name: 'Open', exact: true }).click()
    model.script = [[{ tool: 'write_file', args: { path: 'made.txt', content: 'from Windows ü\n' } }], [{ tool: 'shell', args: { command: 'uname -r; pwd; cat made.txt; git status --short' } }], 'Linux done.']
    await say('linux'); for (let i = 0; i < 60 && !(await page.getByText('Linux done.').count()); i++) { const b = page.getByRole('button', { name: 'Allow once' }); if (await b.count()) await b.click(); await wait(500) }
    await page.getByText('Linux done.').waitFor(); await page.screenshot({ path: path.join(out, 'wsl.png') })
    need(/WSL2|microsoft/i.test(last()) && last().includes('from Windows ü') && inside('cat ~/zeroth-test/app/made.txt') === 'from Windows ü', last().slice(-900))
    return `${listed.includes(name) ? 'listed by itself' : `not listed: ${listed}`}`
  })
  await step('listens for editors', async () => { const l = JSON.parse(readFileSync(path.join(C, 'data/editor.json'), 'utf8')); need(l.address.startsWith('\\\\.\\pipe\\'), l.address); return l.address.slice(0, 20) })
  await step('scrolls faster with Shift', async () => { model.script = [`${'Line.\n\n'.repeat(150)}Lines done.`]; await say('lines'); await page.getByText('Lines done.').waitFor(); await page.waitForTimeout(500); return scrollStep(page) })
  await step('makes a project by its name, and deletes it into the trash', () => projectStep(page, (n) => page.screenshot({ path: path.join(out, `${n}.png`) })))
} finally {
  await page!?.screenshot({ path: path.join(out, 'end.png') }).catch(() => {})
  // Only what was started here: this may be a computer that someone uses.
  if (real) for (const pid of [child.pid!, ...opened, ...notepads().filter((p) => !before.includes(p))]) { try { execFileSync('taskkill', ['/f', '/t', '/pid', String(pid)], { stdio: 'ignore' }) } catch {} }
  else { try { process.kill(-child.pid!, 'SIGKILL') } catch {}; execFileSync('wineserver', ['-k']) }
  model.stop(); site.close()
}
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
