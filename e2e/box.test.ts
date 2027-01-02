import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('offers the thinking that the model knows, sends a sketch, keeps going, and shows marks in sent messages', async () => {
  model.template = "{% if reasoning_effort == 'low' %}a{% elif reasoning_effort in ['high', 'max'] %}b{% endif %}"
  a = await launch({ ...model.settings(), formatted: true }, { 'a.js': '// TODO: count the birds\n' }); const { page } = a; page.setDefaultTimeout(5000)
  await newThread(page)
  await page.getByRole('button', { name: 'Work on a note in a.js' }).waitFor()
  await page.getByRole('button', { name: 'Reasoning effort' }).click()
  expect(await page.getByRole('menuitemradio').allInnerTexts()).toEqual(['Default', 'Low', 'High', 'Maximum'])
  await page.keyboard.press('Escape')
  const add = async (name: string) => { await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByRole('menu').getByText(name, { exact: true }).click() }
  await add('Draw a sketch')
  const b = (await page.getByLabel('Paper').boundingBox())!
  await page.mouse.move(b.x + 80, b.y + 80); await page.mouse.down(); await page.mouse.move(b.x + 300, b.y + 200, { steps: 8 }); await page.mouse.up()
  await page.getByRole('radio', { name: 'Red' }).click(); await page.mouse.move(b.x + 300, b.y + 80); await page.mouse.down(); await page.mouse.move(b.x + 80, b.y + 200, { steps: 8 }); await page.mouse.up()
  snap('sketch'); await page.locator('.sketch').getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('.attached img').waitFor()
  await add('Keep going')
  model.script = ['A cross.']; await send(page, 'What is this in `code`?'); await waitIdle(page)
  await page.locator('.user .sent-code').waitFor()
  expect(JSON.stringify(model.requests[0].messages)).toContain('data:image/png')
  model.script = [[{ tool: 'write_file', args: { path: 'nest.txt', content: 'twigs' } }], 'Built.', 'Nothing is left.']
  await send(page, 'Build it'); await page.getByText('Nothing is left.').waitFor(); snap('keeps-going')
})

it('asks hooks around each request, and lists language servers and icons for actions', async () => {
  a = await launch({ ...model.settings(), hooks: [{ event: 'before_model', enabled: true, command: 'echo asked >> asked.txt' }, { event: 'interrupt', enabled: true, command: 'echo cut > cut.txt' }, { event: 'after_model', enabled: true, async: true, command: 'true' }] }); const { page } = a; page.setDefaultTimeout(5000)
  await newThread(page); model.script = ['Here.']; await send(page, 'hi'); await waitIdle(page)
  const read = (f: string) => { try { return readFileSync(path.join(a.workspace, f), 'utf8').trim() } catch { return '' } }
  expect(read('asked.txt')).toBe('asked')
  model.script = [() => new Promise((r) => setTimeout(() => r('late'), 4000))]; await send(page, 'wait')
  await page.getByRole('button', { name: 'Stop' }).click(); await expect.poll(() => read('cut.txt')).toBe('cut')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Hooks', exact: true }).click(); await page.getByRole('button', { name: 'Settings of hook 1' }).click()
  await page.getByRole('button', { name: 'Ask an MCP server' }).or(page.getByRole('radio', { name: 'Ask an MCP server' })).first().click()
  await page.getByLabel('Tool', { exact: true }).fill('check'); snap('hook-server'); await page.keyboard.press('Escape'); await page.getByLabel('Tool', { exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Configuration', exact: true }).click()
  await page.getByText('Language servers', { exact: true }).first().scrollIntoViewIfNeeded(); await page.getByText('rust-analyzer').first().waitFor(); snap('language-servers')
})

it('keeps both answers, looks things up in a long attachment, and steps through findings', async () => {
  a = await launch({ ...model.settings(), presets: [{ name: 'Terse', instructions: 'ONE WORD' }] }); const { page } = a; page.setDefaultTimeout(5000)
  await newThread(page)
  const long = Array.from({ length: 30_000 }, (_, i) => (i === 25_000 ? 'the heron stands here' : `line ${i}`)).join('\n')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'birds.txt', mimeType: 'text/plain', buffer: Buffer.from(long) })
  await page.locator('.pill', { hasText: 'birds.txt' }).waitFor()
  model.script = [(b) => { const at = /All of it lies in (\S+):/.exec(JSON.stringify(b.messages))![1]!; return [{ tool: 'search', args: { pattern: 'heron', path: at } }] }, 'First.']
  await send(page, 'Where is the heron?'); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages.at(-1))).toContain('the heron stands here')
  model.script = ['Second.']; await page.getByRole('button', { name: 'Answer again' }).click(); await page.getByText('Second.').waitFor(); await waitIdle(page)
  await page.getByText('2 of 2').waitFor(); snap('two-answers'); await page.getByRole('button', { name: 'Earlier answer' }).click(); await page.getByText('First.').waitFor()
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByRole('menuitem', { name: /^Preset/ }).hover(); await page.getByRole('menuitemradio', { name: 'Terse' }).click()
  const finding = (line: number, severity: string) => ({ tool: 'report_finding', args: { file: 'README.md', line, severity, text: `Problem ${line}` } })
  model.script = [[{ tool: 'write_file', args: { path: 'README.md', content: 'a\nb\nc\n' } }], 'Done.']; await send(page, 'write'); await waitIdle(page)
  await page.evaluate(async (fs) => { const h = (window as any).zeroth, t = (await h.invoke('getState', [])).value.threads.find((x: any) => !x.empty); await h.invoke('updateThread', [t.id, { findings: fs }]) }, [1, 3].map((n) => ({ id: `f${n}`, ...finding(n, n === 3 ? 'high' : 'low').args })))
  await page.getByText('2 findings').waitFor(); await page.getByRole('button', { name: 'Next finding' }).click(); await page.locator('.finding.now', { hasText: 'Problem 3' }).waitFor(); snap('findings-in-turn')
  await page.getByRole('button', { name: 'Ask to fix all' }).click(); await page.getByText('2 comments will be sent').waitFor()
})

/** Asks the company Exa for real. */
it.skipIf(!process.env.LIVE_SEARCH)('searches with Exa once the user chose it', async () => {
  a = await launch(model.settings()); const { page } = a; page.setDefaultTimeout(5000)
  await newThread(page); await openSettings(page, 'Configuration')
  await page.getByRole('combobox', { name: 'Web search' }).selectOption('exa'); await page.getByText('go to the company Exa').waitFor(); snap('search-exa')
  await page.getByRole('button', { name: 'Back to Zeroth' }).click()
  model.script = [[{ tool: 'web_search', args: { query: 'capital of Iceland' } }], 'Done.']; await send(page, 'Search'); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages.at(-1))).toMatch(/Reykjav|no more free searches/)
})

it('lets an MCP server decide about a step, opens the window of an extension, and records what is slow', async () => {
  const addon = mkdtempSync(path.join(tmpdir(), 'hk-addon-'))
  writeFileSync(path.join(addon, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Nest counter', version: '1', action: { default_popup: 'popup.html' } })); writeFileSync(path.join(addon, 'popup.html'), '<title>Nests</title><h1>Three nests</h1>')
  a = await launch({ ...model.settings(), browser: { extensions: [{ path: addon, on: true }] }, mcpServers: [{ name: 'fixture', enabled: true, type: 'stdio', command: 'node', args: [path.resolve('tests/fixtures-mcp.mjs')], env: { JUDGE: '1' } }],
    hooks: [{ event: 'before_tool', enabled: true, command: '', tools: 'write_file', mcp: { server: 'fixture', tool: 'judge', input: { file: '${args.path}' } } }] }); const { page } = a; page.setDefaultTimeout(8000)
  // The file manager it would open outlives the app, and the test would wait for it.
  await a.app.evaluate(({ shell }) => { shell.showItemInFolder = () => {} })
  await newThread(page); model.script = [[{ tool: 'write_file', args: { path: 'nest.txt', content: 'x' } }], 'Refused.']; await send(page, 'write'); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages.at(-1))).toContain('no nest.txt today')
  await openPane(page, 'Browser'); await page.locator('.toolbar, form').getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name: 'Nest counter' }).or(page.getByRole('button', { name: 'Nest counter' })).first().click()
  await expect.poll(async () => (await a.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()))).join()).toMatch(/chrome-extension:.*popup\.html/)
  await page.getByText('Nests').first().waitFor(); snap('extension-window')
  await page.getByRole('button', { name: 'Help and more' }).click(); await page.getByRole('menuitem', { name: 'What’s new and troubleshooting' }).click(); await page.getByRole('dialog', { name: 'Help' }).getByRole('tab').last().click(); await page.getByRole('button', { name: 'Record', exact: true }).click(); await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Stop and save' }).click(); const at = (await page.getByText(/^Saved as /).innerText()).slice(9); expect(at).toMatch(/\.pftrace$/); expect(readFileSync(at).length).toBeGreaterThan(10_000)
})

it('asks for what a recipe needs, answers about selected text, and shows parts of the panel in windows of their own', async () => {
  const pages = createServer((_, res) => res.setHeader('content-type', 'text/html').end('<title>Heronry</title><h1>Nine herons</h1>')); await new Promise<void>((ok) => pages.listen(0, '127.0.0.1', ok)); const at = `http://localhost:${(pages.address() as { port: number }).port}/`
  try {
    a = await launch({ ...model.settings(), selectKey: 'Ctrl+Alt+Y' }); const { page } = a; page.setDefaultTimeout(6000)
    await newThread(page); await openSettings(page, 'Plugins')
    await page.locator('.settings').getByRole('button', { name: 'Add', exact: true }).first().click(); await page.getByRole('menuitem', { name: 'New recipe' }).click()
    await page.getByLabel('Name of the recipe').fill('compare'); await page.getByLabel('Task of the recipe').fill('Compare three $PRODUCT, and sort them by $ORDER.')
    await page.getByLabel('Question for PRODUCT').fill('What kind of thing?'); await page.getByLabel('Choices for ORDER').fill('price, weight'); snap('recipe'); await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('button', { name: 'Back to Zeroth' }).click()
    await page.getByRole('textbox', { name: 'Message' }).fill('/compare'); await page.keyboard.press('Enter')
    await page.getByLabel('What kind of thing?').fill('nest "boxes"'); await page.getByLabel('Order').selectOption('weight'); snap('recipe-form')
    model.script = ['Box A.']; await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.getByText('Box A.').waitFor(); await waitIdle(page)
    expect(model.requests.at(-1).messages.map((m: { content: unknown }) => JSON.stringify(m.content).replaceAll('\\', '')).join()).toContain('Compare three nest "boxes", and sort them by weight.')
    // Selected text, as another program would have it.
    await a.app.evaluate(async ({ clipboard }) => { await clipboard.selection.writeText('Der Reiher steht im Wasser') })
    execFileSync('xdotool', ['key', 'ctrl+alt+y'], { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY } })
    await expect.poll(() => a.app.windows().some((w) => w.url().endsWith('#quick'))).toBe(true); const quick = a.app.windows().find((w) => w.url().endsWith('#quick'))!
    await quick.getByText('Der Reiher steht im Wasser').waitFor(); await quick.screenshot({ path: '.artifacts/tour/selected.png' }); model.script = ['The heron stands in the water.']; await quick.getByRole('button', { name: 'Translate' }).click()
    await quick.getByText('The heron stands in the water.').waitFor(); await quick.screenshot({ path: '.artifacts/tour/translated.png' }); await quick.getByRole('button', { name: 'Hide' }).click()
    // Parts of the panel.
    model.script = [[{ tool: 'write_file', args: { path: 'README.md', content: 'heron\n' } }], 'Written.']; await send(page, 'write'); await waitIdle(page)
    const apart = async (tab: string, kind: string) => { await page.locator('.pane-tabs').getByRole('tab', { name: tab }).click({ button: 'right' }); await page.getByRole('menuitem', { name: 'In a window of its own' }).click(); const find = () => a.app.windows().find((w) => decodeURIComponent(w.url()).includes(`"${kind}"`)); await expect.poll(() => !!find()).toBe(true); return find()! }
    await openPane(page, 'Changes'); const changes = await apart('Changes', 'changes'); await changes.getByText('+heron').waitFor(); await changes.screenshot({ path: '.artifacts/tour/apart-changes.png' })
    await openPane(page, 'Browser'); await page.getByRole('textbox', { name: 'Address' }).fill(at); await page.keyboard.press('Enter'); await page.getByRole('tab', { name: 'Heronry' }).waitFor()
    const browser = await apart('Heronry', 'browser'); await page.getByText('These pages are in a window of their own').waitFor()
    const where = () => a.app.evaluate(({ BaseWindow, webContents }) => BaseWindow.getAllWindows().map((w) => w.contentView.children.some((v) => { const c = (v as Electron.WebContentsView).webContents; return c && c.getURL().includes('localhost') && v.getBounds().width > 200 })))
    await page.waitForTimeout(1200); await browser.screenshot({ path: '.artifacts/tour/apart-page.png' }); execFileSync('scrot', ['-o', '.artifacts/tour/apart-browser.png'], { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY } })
    await browser.close(); await expect.poll(async () => (await where()).filter(Boolean).length).toBe(1); await page.getByText('These pages are in a window of their own').waitFor({ state: 'hidden' })
  } finally { pages.close() }
})

it('lets another agent do the work of a thread', async () => {
  const command = `node ${path.resolve('tests/fixtures-acp.mjs')}`, s = model.settings()
  a = await launch({ ...s, providers: [...s.providers, { id: 'other', name: 'Testling', kind: 'agent', options: { command } }], defaultApprovalMode: 'auto' }, {}, undefined, [], (dir) => { process.env.ACP_STORE = path.join(dir, 'acp.json') })
  const { page } = a, pick = async (name: string) => { await page.locator('.composer').getByRole('button', { name: 'Model', exact: true }).click(); await page.getByRole('menu').getByText(name, { exact: true }).last().click() }
  page.setDefaultTimeout(7000)
  await newThread(page); model.script = ['A heron.']; await send(page, 'Which bird?'); await waitIdle(page)
  await pick('Testling'); await send(page, 'Please write it')
  await page.getByRole('heading', { name: 'Testling: Write egg.txt' }).waitFor(); snap('other-agent-asks')
  await page.getByRole('button', { name: 'Always allow edits' }).click(); await page.getByText('Answer: yy.').waitFor(); await waitIdle(page); await page.screenshot({ path: '.artifacts/tour/agent.png' })
  // The earlier talk went along, and the session goes on.
  await send(page, 'and now?'); await page.getByText('small heard: and now?').waitFor(); await waitIdle(page)
  await pick('Big one'); await send(page, 'you there?'); await page.getByText('big heard: you there?').waitFor(); await waitIdle(page)
  await send(page, 'wait'); await page.getByText('Waiting.').waitFor(); await send(page, 'sorry, go on'); await page.getByText('big heard: sorry, go on').waitFor(); await waitIdle(page)
  // Back with a model, which gets everything.
  await pick('fake-model'); model.script = ['An egg.']; await send(page, 'What was it?'); await page.getByText('An egg.').waitFor()
  const sent = JSON.stringify(model.requests.at(-1).messages); for (const w of ['ls -a', 'egg.txt', 'Answer: yy.']) expect(sent).toContain(w)
  await openSettings(page, 'Model providers'); await page.getByRole('button', { name: 'Settings of Testling' }).click(); await page.waitForTimeout(400); await page.screenshot({ path: '.artifacts/tour/agent-settings.png' })
})
