import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, closeSettings, launch, newThread, openPane, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-plugins.png' }); await a?.close(); model.stop() })

const SERVER = `import readline from 'node:readline'
const say = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return
  const r = { initialize: { protocolVersion: '2025-06-18', capabilities: { tools: {}, prompts: {} }, serverInfo: { name: 'x', version: '1' } }, 'tools/list': { tools: [] }, 'prompts/list': { prompts: [{ name: 'greet', description: 'A greeting', arguments: [{ name: 'who', required: true }] }] }, 'prompts/get': { messages: [{ role: 'user', content: { type: 'text', text: 'Greet ' + m.params?.arguments?.who + ' like a pirate' } }] } }[m.method]
  say(r ? { id: m.id, result: r } : { id: m.id, error: { code: -32601, message: 'no' } }) })`

it('shows a plugin, tries it, edits a skill, records steps and makes slides', async () => {
  model = new FakeModel(); await model.start()
  a = await launch(model.settings(), {
    'kit/plugin.json': JSON.stringify({ name: 'kit', version: '1.2', description: 'Tools for maps', author: { name: 'Ann' }, mcpServers: './mcp.json', interface: { displayName: 'Map kit', category: 'Work', defaultPrompt: ['Draw a map of the harbour', 'Find the shortest way'], longDescription: 'Everything about maps.' } }),
    'kit/mcp.json': JSON.stringify({ mcpServers: { pirate: { command: 'node', args: ['${PLUGIN_ROOT}/server.mjs'] } } }), 'kit/server.mjs': SERVER,
    'kit/skills/route/SKILL.md': '---\nname: route\ndescription: Finds a way between two places\n---\nLook at the map.',
    'page.html': '<label>Title <input id=t></label><label>Code <input type=password></label><button>Save it</button>',
  })
  const { page, workspace } = a
  await newThread(page)
  await openSettings(page, 'Plugins')
  await page.locator('.tabs-row').getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByText('From a folder, zip, repository or npm').click()
  await page.getByLabel('Plugin source').fill(path.join(workspace, 'kit')); await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Map kit' }).first().click()
  await page.getByText('Starts these MCP servers').waitFor()
  await page.getByRole('button', { name: 'Switch on' }).click()
  await page.getByRole('button', { name: 'Switch off' }).waitFor()
  snap('plugin-page')
  await page.getByRole('button', { name: 'Draw a map of the harbour' }).click()
  await expect.poll(() => page.locator('.chat .composer textarea').inputValue()).toContain('harbour')
  await page.locator('.chat .composer textarea').fill('/pirate')
  await page.getByText('who: A greeting').waitFor()
  model.script = ['Ahoy.']
  await send(page, '/pirate:greet Bo'); await page.getByText('Ahoy.').waitFor(); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('Greet Bo like a pirate')

  await openSettings(page, 'Plugins'); await page.getByRole('tab', { name: /Skills/ }).click()
  await page.locator('.tabs-row').getByRole('button', { name: 'Add', exact: true }).click(); await page.getByText('Write one').click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'my-skill', exact: true }).waitFor()
  await closeSettings(page)

  model.script = [[{ tool: 'make_document', args: { path: 'talk.pptx', content: '# Harbour\n\nA plan\n\n## Ships come earlier\n\n- one\n- two\n' } }, { tool: 'make_document', args: { path: 'talk.pdf', content: '# Harbour\n\n| a | b |\n|--|--|\n| 1 | 2 |' } }], 'Slides made.']
  await send(page, 'slides'); await page.getByText('Slides made.').waitFor(); await waitIdle(page)
  await page.getByRole('button', { name: 'talk.pptx' }).last().click()
  await page.getByText('Ships come earlier').first().waitFor()
  snap('made-slides')

  // What the user shows in the browser becomes the start of a skill.
  const site = createServer((_q, r) => r.setHeader('content-type', 'text/html').end('<title>Form</title><body style="margin:0"><button style="position:fixed;inset:0;width:100%">Save it</button>')).listen(0, '127.0.0.1')
  try {
    await once(site, 'listening')
    model.script = [[{ tool: 'browser_open', args: { url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/` } }], 'Opened.']
    await send(page, 'open'); await page.getByText('Opened.').waitFor(); await waitIdle(page)
    await openPane(page, 'Browser')
    await page.locator('.browser').getByRole('button', { name: 'More', exact: true }).click(); await page.getByText('Teach a skill').click()
    await page.getByText('1 steps so far').waitFor()
    // The page is a native view that Playwright does not see as part of this window.
    await a.app.evaluate(({ webContents }) => { const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Form')!; for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) wc.sendInputEvent({ type, x: 100, y: 100, button: 'left', clickCount: 1 }) })
    await page.getByText('2 steps so far').waitFor()
    await page.getByRole('button', { name: 'Make the skill' }).click()
    await expect.poll(() => page.locator('.chat .composer textarea').inputValue()).toContain('2. Click the button "Save it"')
  } finally { site.close() }
})
