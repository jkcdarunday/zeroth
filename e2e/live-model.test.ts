import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { Wire } from '../src/core/wire'
import type { Thread } from '../src/shared/types'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { makePdf } from './pdf'

// Needs a real model: LIVE_LLAMA=http://127.0.0.1:8084 npm run e2e -- live-model
const url = process.env.LIVE_LLAMA
const settings = { providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: url } }], defaultEffort: 'low' }
let a: App
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(() => a?.close())
const threads = (): Thread[] => {
  const dir = path.join(a.data, 'threads')
  return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
}
const thread = () => threads().find((t) => !t.parentId)!
const calls = (t = thread()) => t.messages.flatMap((m) => m.toolCalls ?? []).map((c) => c.name)
const settle = () => new Promise((r) => setTimeout(r, 900))

it.skipIf(!url)('compacts on its own and still remembers', async () => {
  const filler = Array.from({ length: 260 }, (_, i) => `Line ${i}: the quick brown fox jumps over the lazy dog near marker ${i * 7}.`).join('\n')
  a = await launch({ ...settings, contextLimit: 16_000 }, { 'a.txt': filler, 'b.txt': filler.replaceAll('fox', 'cat') })
  await newThread(a.page)
  await send(a.page, 'Remember this for later: the project codename is BLUE-HERON-42. Then read a.txt fully and reply with only its last line.')
  await waitIdle(a.page)
  await send(a.page, 'Now read b.txt fully and reply with only its last line.')
  await waitIdle(a.page)
  await send(a.page, 'Read a.txt again and reply with only its first line.')
  await waitIdle(a.page)
  await settle()
  console.log('compacted up to', thread().compactedUpTo, 'summary:', thread().summary?.slice(0, 500))
  expect(thread().compactedUpTo).toBeGreaterThan(0)
  await send(a.page, 'Without using tools: what is the project codename?')
  await waitIdle(a.page)
  await settle()
  expect(thread().messages.at(-1)!.text).toContain('BLUE-HERON-42')
  snap('auto-compaction')
})

it.skipIf(!url)('sees a pasted image, and reads messages sent mid-run', async () => {
  a = await launch(settings)
  await newThread(a.page)
  await a.page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 500; c.height = 160
    const x = c.getContext('2d')!
    x.fillStyle = '#fff'; x.fillRect(0, 0, 500, 160); x.fillStyle = '#111'; x.font = '60px sans-serif'; x.fillText('KIWI 8152', 60, 100)
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!)))
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'x.png', { type: 'image/png' }))
    document.querySelector('textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await a.page.locator('.attached img').waitFor()
  await send(a.page, 'What does this image say?')
  await waitIdle(a.page)
  await settle()
  expect(thread().messages.at(-1)!.text).toContain('8152')

  await send(a.page, 'Run these shell commands one at a time, each in its own call: sleep 3; sleep 3; sleep 3; sleep 3. Then say done.')
  await a.page.locator('[data-status=tool]').waitFor({ timeout: 60_000 })
  await send(a.page, 'Change of plan: stop running commands and just reply with the word PINEAPPLE.')
  await waitIdle(a.page)
  await settle()
  const all = thread().messages
  console.log('shell calls before the change was seen:', all.filter((m) => m.toolName === 'shell').length)
  expect(all.at(-1)!.text).toContain('PINEAPPLE')
  expect(all.filter((m) => m.toolName === 'shell').length).toBeLessThan(4)
  snap('pasted-image-and-steering')
})

it.skipIf(!url)('plans, waits, takes a comment, then uses a terminal and the browser', async () => {
  a = await launch(settings)
  const { page } = a
  await newThread(page)
  await send(page, '/plan Make a one-page site in index.html with the heading "Kestrel" and a button that counts its clicks. Serve it with python3 http.server on port 4391 in a terminal, and check in the browser that the button works.')
  await page.getByRole('button', { name: 'Proceed' }).waitFor({ timeout: 280_000 })
  await waitIdle(page)
  await settle()
  expect(existsSync(path.join(a.workspace, 'index.html'))).toBe(false)
  console.log('plan:', thread().planDoc?.text.slice(0, 700))
  await page.locator('.block').first().hover()
  await page.locator('.block').first().getByRole('button').click()
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('The button must be labelled "Peck".')
  await page.getByRole('button', { name: 'Add comment' }).click()
  await page.getByRole('button', { name: 'Proceed with comments' }).click()
  await page.locator('.chat:not([data-status=idle])').waitFor()
  // Only the server may leave the sandbox.
  const allow = setInterval(() => void page.getByRole('button', { name: 'Allow once' }).click({ timeout: 500 }).catch(() => {}), 1000)
  await waitIdle(page).finally(() => clearInterval(allow))
  await settle()
  console.log('calls:', calls().join(' '), '\nlast:', thread().messages.at(-1)!.text)
  expect(readFileSync(path.join(a.workspace, 'index.html'), 'utf8')).toMatch(/Kestrel[\s\S]*Peck/)
  expect(calls()).toEqual(expect.arrayContaining(['present_plan', 'terminal_start', 'browser_open', 'browser_click']))
  snap('live-plan-to-working-page')
})

it.skipIf(!url)('delegates, uses MCP, and finds a planted bug in review', async () => {
  const code = 'export function average(numbers) {\n  let sum = 0\n  for (const n of numbers) sum += n\n  return sum / numbers.length\n}\n'
  a = await launch({ ...settings, mcpServers: [{ name: 'maths', enabled: true, type: 'stdio', command: 'node', args: [path.resolve('tests/fixtures-mcp.mjs')] }], mcpAllowed: ['maths/add'] },
    { 'src/stats.js': code, 'src/other.js': 'export const LIMIT = 731\n' })
  const { page } = a
  await newThread(page)
  await send(page, 'Have a research subagent find out in which file LIMIT is defined and what its value is. Then use the maths MCP server to add 269 to that value, and tell me the file and the sum.')
  await waitIdle(page)
  await settle()
  console.log('calls:', calls().join(' '), '\nlast:', thread().messages.at(-1)!.text)
  expect(calls()).toEqual(expect.arrayContaining(['subagent', 'mcp_call']))
  expect(thread().messages.at(-1)!.text).toMatch(/other\.js[\s\S]*1,?000|1,?000[\s\S]*other\.js/)
  writeFileSync(path.join(a.workspace, 'src/stats.js'), code.replace('of numbers) sum', 'of numbers.slice(1)) sum'))
  await send(page, '/review')
  await waitIdle(page)
  await settle()
  console.log('findings:', JSON.stringify(thread().findings))
  expect(thread().findings!.length).toBeGreaterThan(0)
  expect(thread().findings![0]!.file).toBe('src/stats.js')
  snap('live-review')
})

it.skipIf(!url)('reaches a goal that a separate request judges', async () => {
  a = await launch({ ...settings, goalJudge: true }, { 'roman.test.mjs': "import { toRoman } from './roman.mjs'\nimport assert from 'node:assert'\nfor (const [n, r] of [[1, 'I'], [4, 'IV'], [9, 'IX'], [14, 'XIV'], [40, 'XL'], [90, 'XC'], [400, 'CD'], [1994, 'MCMXCIV'], [3999, 'MMMCMXCIX']]) assert.equal(toRoman(n), r)\nassert.throws(() => toRoman(0), RangeError)\nconsole.log('all good')\n" })
  const { page } = a
  await newThread(page)
  await send(page, '/goal node roman.test.mjs prints "all good", without changing the test')
  await waitIdle(page, 280_000)
  await settle()
  console.log('goal:', JSON.stringify(thread().goal), '\ncalls:', calls().join(' '))
  expect(thread().goal!.status).toBe('met')
  expect(existsSync(path.join(a.workspace, 'roman.mjs'))).toBe(true)
  snap('live-goal-judged')
})

it.skipIf(!url)('writes into a program on the desktop by looking at it', async () => {
  const env = { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' }
  const wm = spawn('openbox', [], { env, stdio: 'ignore' })
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-desk-')), file = path.join(dir, 'p.html')
  writeFileSync(file, '<title>Order form</title><body style="font:22px sans-serif;margin:30px"><p>Name <input id=n style="font-size:22px"><p>City <input id=c style="font-size:22px"><p><button id=b style="font-size:22px" onclick="document.title=\'Sent \'+n.value+\' \'+c.value;b.textContent=\'Sent\'">Send order</button>')
  let program: ReturnType<typeof spawn> | undefined, inside: Browser | undefined
  try {
    a = await launch({ ...settings, computerUse: true })
    const { page } = a
    await newThread(page)
    program = spawn('chromium', [`--app=file://${file}`, `--user-data-dir=${dir}/profile`, '--remote-debugging-port=9391', '--window-position=850,150', '--window-size=640,460', '--no-first-run'], { env, stdio: 'ignore' })
    for (let i = 0; !inside && i < 60; i++) inside = await chromium.connectOverCDP('http://127.0.0.1:9391').catch(() => new Promise<undefined>((r) => setTimeout(r, 250)))
    const form = inside!.contexts()[0]!.pages()[0]!
    if (process.env.TRACE) await form.evaluate(() => { (window as any).log = []; for (const k of ['mousedown', 'mouseup', 'focusin', 'blur']) window.addEventListener(k, (e) => (window as any).log.push(`${k} ${(e.target as any).id ?? 'window'} ${(e as any).screenX ?? ''},${(e as any).screenY ?? ''}`), true) })
    await send(page, 'There is an "Order form" window open on my desktop. Fill in the name Ada and the city Turin, and send it. Use the desktop tools.')
    const allow = setInterval(() => void page.getByRole('button', { name: 'Allow this in this thread' }).dispatchEvent('click', undefined, { timeout: 500 }).catch(() => {}), 1000)
    await waitIdle(page, Number(process.env.TRACE) || 280_000).catch((e) => { if (!process.env.TRACE) throw e }).finally(() => clearInterval(allow))
    await settle()
    if (process.env.TRACE) for (const m of thread().messages) console.log(m.role, m.text.slice(0, 160).replaceAll('\n', ' '), (m.toolCalls ?? []).map((c) => `${c.name} ${JSON.stringify(c.args)}`).join(' | '))
    if (process.env.TRACE) console.log('fields:', JSON.stringify(await form.evaluate(() => [...document.querySelectorAll('input,button')].map((e) => { const r = e.getBoundingClientRect(); return [e.id, Math.round(r.x + screenX), Math.round(r.y + screenY + (outerHeight - innerHeight)), Math.round(r.width), Math.round(r.height)] }))), 'log:', JSON.stringify(await form.evaluate(() => (window as any).log)))
    console.log('calls:', calls().join(' '), '\nlast:', thread().messages.at(-1)!.text, '\ntitle:', await form.title())
    snap('live-desktop')
    expect(await form.title()).toBe('Sent Ada Turin')
  } finally { await inside?.close().catch(() => {}); program?.kill(); wm.kill() }
})

it.skipIf(!url)('splits a task with /swarm', async () => {
  a = await launch(settings, { 'README.md': '# Units\nThree independent modules, each with its own test: src/length.mjs (kmToMiles), src/weight.mjs (kgToPounds), src/heat.mjs (cToF). Round to 2 decimals.\n' })
  const { page } = a
  await newThread(page)
  await send(page, '/swarm Write the three modules from README.md, each with a node:test file next to it.')
  // The thread rests while its subagents work, and goes on when they report.
  await expect.poll(() => ['length', 'weight', 'heat'].every((f) => existsSync(path.join(a.workspace, `src/${f}.mjs`))), { timeout: 400_000, interval: 2000 }).toBe(true)
  await expect.poll(async () => { const now = await page.locator('[data-status=idle]').count() && !(await page.locator('.dot.running').count()); await settle(); return !!now && thread().messages.filter((m) => m.synthetic === 'subagent').length }, { timeout: 200_000, interval: 3000 }).toBeGreaterThan(0)
  console.log('calls:', calls().join(' '), '\nsubagents:', threads().filter((t) => t.parentId).length, '\nlast:', thread().messages.at(-1)!.text)
  expect(threads().filter((t) => t.parentId).length).toBeGreaterThan(1)
  for (const f of ['length', 'weight', 'heat']) expect(existsSync(path.join(a.workspace, `src/${f}.mjs`))).toBe(true)
  snap('live-swarm')
})

it.skipIf(!url)('reads a PDF, opens a view, uses what the editor shows', async () => {
  a = await launch({ ...settings, mcpServers: [{ name: 'boards', enabled: true, type: 'stdio', command: 'node', args: [path.resolve('tests/fixtures-mcp.mjs')], env: {} }], mcpAllowed: ['boards/board'] },
    { 'src/speed.ts': 'export function speed(km: number, h: number) {\n  return km * h\n}\n' })
  writeFileSync(path.join(a.workspace, 'manual.pdf'), makePdf(['Bird handbook', 'The board for this week is called Merlin.']))
  await newThread(a.page)
  await send(a.page, 'manual.pdf names a board. Find the name, then show that board with the boards MCP server.')
  await waitIdle(a.page)
  await a.page.frameLocator('.mcp-app iframe').getByText('Board Merlin').waitFor()
  await settle()
  console.log('calls', calls())
  snap('live-view-from-a-pdf')
  const link = JSON.parse(readFileSync(path.join(a.data, 'editor.json'), 'utf8')) as { address: string; token: string }
  const socket = connect(link.address)
  const wire = new Wire(socket, socket, { call: async () => undefined })
  await wire.call('hello', [{ token: link.token, name: 'Editor', folders: [a.workspace] }])
  await wire.call('context', [{ file: path.join(a.workspace, 'src/speed.ts'), open: [], selection: { from: 2, to: 2, text: '  return km * h' } }])
  await a.page.getByRole('button', { name: '1 line' }).waitFor()
  await send(a.page, 'The line I selected is wrong. Fix it.')
  await waitIdle(a.page)
  wire.close()
  expect(readFileSync(path.join(a.workspace, 'src/speed.ts'), 'utf8')).toMatch(/km \/ h/)
})
