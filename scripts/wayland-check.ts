// Drives the built app on the Wayland desktop it is started in. scripts/wayland.sh makes hidden ones.
import { execSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Page, chromium } from 'playwright-core'
import { FakeModel } from '../e2e/fake-model.ts'

const [editor, terminal, pressStop] = process.argv.slice(2) as [string, string, string]
const dir = mkdtempSync(path.join(tmpdir(), 'hk-wayland-')), note = path.join(dir, 'note.txt'), data = process.env.DATA || path.join(dir, 'data'), work = path.join(dir, 'work')
mkdirSync(data, { recursive: true }); mkdirSync(work); writeFileSync(note, '')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const model = new FakeModel(); await model.start()
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ ...(process.env.LIVE_LLAMA ? { providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: process.env.LIVE_LLAMA } }], defaultEffort: 'low' } : model.settings()), computerUse: true, recentWorkspaces: [work] }))
const start = (file: string, args: string[], env = {}) => spawn(file, args, { stdio: 'ignore', env: { ...process.env, ...env } })
// APP is an installed one, which must work as it is.
const { APP, ALLOW, LIVE_LLAMA } = process.env
const app = start(APP || path.resolve('node_modules/electron/dist/electron'), [...(APP ? [] : [path.resolve('.'), '--no-sandbox']), '--disable-gpu', '--remote-debugging-port=9556'], { ZEROTH_DATA_DIR: data })
const others = [app]
let failed = 0, page: Page
const step = async (name: string, run: () => Promise<unknown>) => { try { await run(); console.log(`ok    ${name}`) } catch (e) {
  failed++; console.log(`FAIL  ${name}: ${(e as Error).message.replaceAll('\n', ' ').slice(0, 900)}\n      The thread ends with: ${(await page?.locator('.chat').innerText().catch(() => ''))?.replace(/\s+/g, ' ').slice(-400)}`)
} }
const need = (ok: unknown, why: string) => { if (!ok) throw new Error(why) }
const results = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => (typeof m.content === 'string' ? m.content : m.content.map((x: any) => x.text ?? '').join('')))
const said = () => results().at(-1) as string
const id = (re: RegExp) => { const line = said().split('\n').find((l) => re.test(l)); need(line, `no window like ${re} in ${said()}`); return /\[([^\]]+)\]/.exec(line!)![1]! }
const ask = async (text: string, script: FakeModel['script'], approvals: RegExp[] = []) => {
  model.script = script
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill(text); await box.press('Enter')
  for (const a of approvals) { await page.getByText(a).first().waitFor(); await page.getByRole('button', { name: 'Allow this in this thread' }).dispatchEvent('click'); await wait(300) }
  for (let i = 0; model.script.length; i++) { need(i < 200, `stopped at: ${said()}`); await wait(100) }
  await wait(400); await page.locator('[data-status=idle]').first().waitFor()
}
const fresh = async () => {
  await page.locator('.sidebar').getByRole('button', { name: 'New thread', exact: true }).click()
  await page.getByRole('button', { name: 'Start thread' }).click(); await page.locator('.chat.fresh').waitFor()
}
const name = (command: string) => new RegExp(path.basename(command), 'i')
try {
  await step('starts', async () => {
    for (let i = 0; !(await fetch('http://127.0.0.1:9556/json/list').then((r) => r.json()).then((l: { url: string }[]) => l.some((t) => t.url.startsWith('file:')), () => false)); i++) { need(i < 60, 'no window'); await wait(500) }
    page = (await chromium.connectOverCDP('http://127.0.0.1:9556')).contexts()[0]!.pages().find((p) => p.url().startsWith('file:'))!
    page.setDefaultTimeout(20_000)
    await fresh()
    others.push(start(terminal, [])); await wait(1500); others.push(start(editor, [note])); await wait(3000)
  })
  if (LIVE_LLAMA) {
    // Also: KDE does not ask again, since the user's yes was kept in DATA.
    await step('the real model writes into a program by looking at it', async () => {
      const box = page.getByRole('textbox', { name: 'Message' })
      await box.fill('note.txt is open in KWrite on my desktop. Use the desktop tools to write the line "Kestrel über Turin" in it and save it. Then tell me which buttons its toolbar has.'); await box.press('Enter')
      const allow = setInterval(() => void page.getByRole('button', { name: 'Allow this in this thread' }).dispatchEvent('click', undefined, { timeout: 500 }).catch(() => {}), 1000)
      await page.locator('[data-status=idle]').first().waitFor({ state: 'detached' }).catch(() => {})
      await page.locator('[data-status=idle]').first().waitFor({ timeout: 400_000 }).finally(() => clearInterval(allow))
      await wait(1000)
      console.log((await page.locator('.chat').innerText()).replace(/\n+/g, '\n').slice(-1500))
      need(readFileSync(note, 'utf8').trim() === 'Kestrel über Turin', `the file says ${JSON.stringify(readFileSync(note, 'utf8'))}`)
    })
  } else {
  let list = '', close = ''
  await step('sees the windows', async () => {
    await ask('look', [[{ tool: 'screen_view', args: {} }], () => { list = said(); return 'Seen.' }], [/See your desktop/])
    need(/note\.txt/.test(list), list)
    for (const own of [/zeroth.*\(off limits\)/i, new RegExp(`${name(terminal).source}.*\\(off limits\\)`, 'i')]) need(own.test(list), `not off limits: ${own} in ${list}`)
  })
  await step('clicks, types and saves', async () => {
    // KDE asks the user about mouse and keyboard at the first click.
    if (ALLOW) void page.getByText('Running screen_click').waitFor().then(() => wait(2500)).then(() => execSync(ALLOW, { timeout: 20_000 }))
    const text = 'Kestrel "ümlaut" €5 я\nline Two'
    await ask('write', [[{ tool: 'screen_view', args: {} }], () => [{ tool: 'screen_view', args: { window: id(/note\.txt/) } }],
      () => { close = said(); const [, w, h] = /is (\d+)x(\d+)/.exec(close)!; return [{ tool: 'screen_click', args: { x: Number(w) / 2, y: Number(h) / 2 } }] },
      [{ tool: 'screen_type', args: { text, key: 'ctrl+s' } }], () => { close += said(); return 'Written.' }], [/on your desktop/])
    await wait(800)
    need(/shows only one window/.test(close), close)
    need(readFileSync(note, 'utf8').trimEnd() === text, `the file says ${JSON.stringify(readFileSync(note, 'utf8'))}; ${results().slice(-3).join(' / ')}`)
  })
  await step('double-clicks, drags and scrolls', async () => {
    await ask('more', [[{ tool: 'screen_click', args: { x: 60, y: 200, double: true } }], [{ tool: 'screen_click', args: { x: 60, y: 200, to_x: 200, to_y: 240 } }], [{ tool: 'screen_scroll', args: { x: 100, y: 200, direction: 'down' } }], 'Done.'])
    for (const r of results().slice(-3)) need(/^Done\./.test(r), r)
  })
  for (const [what, re, why] of [['terminals', name(terminal), /terminal/], ['itself', /zeroth/i, /zeroth itself/]] as const) {
    await step(`refuses ${what}`, async () => { await fresh(); await ask('no', [[{ tool: 'screen_view', args: {} }], () => [{ tool: 'screen_focus', args: { window: id(re) } }], 'Refused.'], [/See your desktop/]); need(why.test(said()), said()) })
  }
  await step('stops the agent with ctrl+alt+Escape from another program', async () => {
    await fresh()
    model.script = [[{ tool: 'shell', args: { command: 'sleep 60' } }], 'Not stopped.']
    const box = page.getByRole('textbox', { name: 'Message' }); await box.fill('wait'); await box.press('Enter')
    await page.locator('.approval, [data-status=tool]').first().waitFor()
    execSync(pressStop, { timeout: 20_000 })
    await page.locator('[data-status=idle]').first().waitFor({ timeout: 5000 })
    need(model.script.length === 1, 'it went on')
  })
  }
} finally { for (const p of others) p.kill(); model.stop() }
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
