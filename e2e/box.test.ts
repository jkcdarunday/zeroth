import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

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
  await page.getByLabel('Tool', { exact: true }).fill('check'); snap('hook-server'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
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
  expect(JSON.stringify(model.requests.at(-1).messages.at(-1))).toMatch(/Reykjav/)
})
