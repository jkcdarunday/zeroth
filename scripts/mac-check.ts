// Drives the Mac build with a scripted model: see scripts/mac.sh. It runs inside the app's own program, used as Node.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { type Page, chromium } from 'playwright-core'
import { projectStep } from './project-check'
import { scrollStep } from './scroll-check'
import { FakeModel } from '../e2e/fake-model'

const root = process.env.ROOT!, out = path.join(root, 'out'), data = path.join(root, 'data'), work = path.join(root, 'work/app'), bundle = path.join(root, 'app/zeroth.app')
for (const d of [out, data, path.join(work, 'src')]) mkdirSync(d, { recursive: true })
writeFileSync(path.join(work, 'src/kestrel.ts'), 'export const speed = 80\n')
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=T', ...a], { cwd: work }).toString()
git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'x')
const model = new FakeModel(); await model.start()
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ...model.settings(), computerUse: true, selectKey: 'Ctrl+Shift+Y', trustNew: true, welcomed: true, recentWorkspaces: [work] }))
const port = await new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })
// The keychain of the person signed in stays out of it: every build is signed anew here, so macOS would ask them each time.
// Through "open", so that it appears on the screen of the person signed in, and asks for permissions under its own name.
execFileSync('open', ['-n', '--env', `ZEROTH_DATA_DIR=${data}`, bundle, '--args', '--use-mock-keychain', `--remote-debugging-port=${port}`], { env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
let failed = 0, page: Page
const step = async (name: string, run: () => Promise<unknown>) => {
  try { const note = await run(); console.log(`ok    ${name}${typeof note === 'string' ? `: ${note}` : ''}`) } catch (e) {
    failed++; console.log(`FAIL  ${name}: ${(e as Error).message.slice(0, 1500)}`)
    await page?.screenshot({ path: path.join(out, `fail-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {})
  }
}
const need = (ok: unknown, why: string) => { if (!ok) throw new Error(why) }
const last = () => { const c = model.requests.at(-1)?.messages.findLast((m: any) => m.role === 'tool')?.content; return typeof c === 'string' ? c : (c ?? []).map((x: any) => x.text ?? '').join('') }
const say = async (text: string) => { const box = page.getByRole('textbox', { name: 'Message' }); await box.fill(text); await box.press('Enter'); await wait(300) }
const shell = (command: string) => [{ tool: 'shell', args: { command } }]
const allowAll = async (until: string) => { for (let i = 0; i < 40 && !(await page.getByText(until).count()); i++) { await wait(700); const b = page.locator('.approval').getByRole('button', { name: /Allow this in this thread|Allow once/ }).first(); if (await b.count()) await b.click().catch(() => {}) } await page.getByText(until).waitFor() }
try {
  await step('starts', async () => {
    for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l: { url: string }[]) => l.some((t) => t.url.startsWith('file:')), () => false)); i++) { need(i < 60, 'no window'); await wait(1000) }
    page = (await chromium.connectOverCDP(`http://127.0.0.1:${port}`)).contexts()[0]!.pages().find((p) => p.url().startsWith('file:'))!
    page.setDefaultTimeout(20_000)
    await page.getByRole('textbox', { name: 'Message' }).waitFor(); await page.screenshot({ path: path.join(out, 'start.png') })
  })
  await step('trusts its sandbox', async () => { const s = await page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.sandbox); need(s === true, 'the sandbox did not pass its own test') })
  await step('writes in the project from the sandbox', async () => {
    model.script = [shell('uname; echo inside > made.txt; cat made.txt; git status --short'), 'Inside done.']
    await say('inside'); await page.getByText('Inside done.').waitFor(); need(/Darwin[\s\S]*inside[\s\S]*sandboxed/.test(last()), last()); need(!(await page.locator('.approval').count()), 'asked')
  })
  await step('holds back writing outside, .git, keys and the network', async () => {
    model.script = [shell(`echo x > '${root}/outside.txt'; echo x > .git/hook; ls ~/.ssh ~/Library/Keychains; curl -sS -m 5 http://1.1.1.1; echo end`), 'Outside done.']
    await say('outside'); await page.getByText('Outside done.').waitFor()
    need(!existsSync(path.join(root, 'outside.txt')) && !existsSync(path.join(work, '.git/hook')), 'written'); need((last().match(/not permitted/g) ?? []).length >= 3 && /curl/.test(last()), last()); return last().replace(/\s+/g, ' ').slice(0, 500)
  })
  await step('works in a terminal', async () => {
    const id = await page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.threads[0].id)
    const show = page.getByRole('button', { name: 'Show the side panel' }); if (await show.count()) await show.click()
    await page.locator('.new-tab .cards').getByRole('button', { name: 'Terminal', exact: true }).click()
    await page.locator('.xterm-screen').first().click(); await wait(2000); await page.keyboard.type('echo "term-$((6*7))"\r'); await wait(1500); await page.screenshot({ path: path.join(out, 'terminal.png') })
    const said = await page.evaluate(async (id) => { const h = (window as any).zeroth, l = (await h.invoke('getThread', [id])).value.terminals; return JSON.stringify(l.length ? (await h.invoke('terminalReplay', [l[0].id])).value : l) }, id)
    need(said.includes('term-42'), said.slice(-300))
  })
  await step('works in a separate copy', async () => page.evaluate(async (folder) => { const h = (window as any).zeroth, r = await h.invoke('createThread', [folder, { worktree: true }]); if (!r.ok) throw new Error(r.error); return r.value.workspace }, work))
  await step('uses a program on the desktop, but no terminal', async () => {
    let got = ''
    const note = path.join(work, 'note.txt'); writeFileSync(note, '')
    const id = (what: RegExp) => /0x[0-9a-f]+/.exec(got.split('\n').find((l) => what.test(l)) ?? '')?.[0] ?? '0x0'
    model.script = [
      [{ tool: 'screen_open', args: { program: 'TextEdit', file: 'note.txt' } }],
      () => { got = last(); return [{ tool: 'screen_focus', args: { window: id(/TextEdit: note/) } }] },
      () => { got += `\n${last()}`; return [{ tool: 'screen_type', args: { text: 'Kestrel "ü€😀"\nline two', key: 'cmd+s' } }] },
      () => { got += `\n${last()}`; return [{ tool: 'screen_type', args: { key: 'cmd+space' } }] },
      'Desktop done.']
    await say('desktop'); await allowAll('Desktop done.')
    need(readFileSync(note, 'utf8') === 'Kestrel "ü€😀"\nline two' && /belongs to the desktop/.test(last()), `${JSON.stringify(readFileSync(note, 'utf8'))} | ${got} | ${last()}`)
  })
  // Keys of the agent go to one program only, so somebody has to press Cmd+Shift+Y when asked. A file named "press" in the folder says that somebody is there.
  if (existsSync(path.join(root, 'press'))) await step('asks about text selected in another program', async () => {
    model.script = [[{ tool: 'screen_type', args: { key: 'cmd+a' } }], 'Selected done.']
    await say('select'); await allowAll('Selected done.')
    console.log('Press Cmd+Shift+Y now')
    const quick = async () => page.context().pages().find((p) => p.url().endsWith('#quick'))
    for (let i = 0; i < 20 && !(await quick()); i++) await wait(500)
    const q = (await quick())!; need(q, 'the quick chat did not open'); await q.locator('.picked-text, .error').first().waitFor()
    const shown = await q.locator('body').innerText(); await q.screenshot({ path: path.join(out, 'selected.png') })
    need(shown.includes('Kestrel'), shown)
  })
  await step('uses a program behind another', async () => {
    const note = path.join(work, 'behind.txt'), id = () => /0x[0-9a-f]+(?=\] TextEdit: behind)/.exec(last())?.[0] ?? '0x0', front = () => execFileSync('sh', ['-c', 'lsappinfo info -only name $(lsappinfo front)']).toString()
    writeFileSync(note, '')
    let front1 = ''
    model.script = [
      [{ tool: 'screen_open', args: { program: 'TextEdit', file: 'behind.txt' } }],
      () => { execFileSync('open', ['-a', 'Calculator']); execFileSync('sleep', ['3']); return [{ tool: 'screen_view', args: { window: id() } }] },
      [{ tool: 'screen_click', args: { x: 200, y: 200 } }],
      [{ tool: 'screen_type', args: { text: 'Behind ü\nline two', key: 'cmd+s' } }],
      () => { front1 = front(); return [{ tool: 'screen_view', args: { window: id() } }] },
      'Behind done.']
    await say('behind'); await allowAll('Behind done.')
    need(readFileSync(note, 'utf8') === 'Behind ü\nline two' && /Calculator/.test(front1), `${JSON.stringify(readFileSync(note, 'utf8'))} | ${front1} | ${last()}`)
  })
  await step('scrolls faster with Shift', async () => { model.script = [`${'Line.\n\n'.repeat(150)}Lines done.`]; await say('lines'); await page.getByText('Lines done.').waitFor(); await page.waitForTimeout(500); return scrollStep(page) })
  await step('makes a project by its name, and deletes it into the trash', () => projectStep(page, (n) => page.screenshot({ path: path.join(out, `${n}.png`) })))
} finally {
  await page!?.screenshot({ path: path.join(out, 'end.png') }).catch(() => {})
  // It opened these itself.
  for (const p of ['Calculator', 'TextEdit']) { try { execFileSync('pkill', ['-x', p]) } catch {} }
  try { execFileSync('pkill', ['-f', `${bundle}/Contents`.replace(/[.]/g, '[.]')]) } catch {}
  model.stop()
}
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
