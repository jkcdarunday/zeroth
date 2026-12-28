import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const server = (env: Record<string, string> = {}) => ({ mcpServers: [{ name: 'fixture', enabled: true, type: 'stdio', command: 'node', args: [path.resolve('tests/fixtures-mcp.mjs')], env }] })
const board = [{ tool: 'mcp_call', args: { server: 'fixture', tool: 'board', arguments: { name: 'Kestrel' } } }]

it('shows the view of an MCP tool, which works only through its own server', async () => {
  a = await launch({ ...model.settings(), ...server() })
  const { page } = a
  await newThread(page)
  model.script = [[{ tool: 'mcp_list_tools', args: { server: 'fixture' } }], board, 'There it is.']
  await send(page, 'show the board')
  await button('Allow once').click()
  await waitIdle(page)
  const said = JSON.stringify(model.requests.at(-1).messages)
  expect(said).toContain('io.modelcontextprotocol/ui')
  // A tool that is only for the view is not offered to the model.
  expect(said).not.toContain('Mark the board')
  const view = page.frameLocator('.mcp-app iframe')
  await view.getByText('Board Kestrel').waitFor()
  await view.getByText('marks 0').waitFor()
  await view.getByText('no network').waitFor()
  await expect.poll(() => page.locator('.mcp-app iframe').evaluate((f) => (f as HTMLElement).offsetHeight)).toBe(210)
  await view.getByRole('button', { name: 'Mark' }).click()
  await page.getByRole('heading', { name: 'The board view wants to use mark from fixture' }).waitFor()
  snap('mcp-app')
  await button(/^Deny/, false).click()
  const really = page.locator('.approval').getByRole('button', { name: 'Deny', exact: true })
  if (await really.count()) await really.click()
  await view.getByText('refused: The user denied this.').waitFor()
  await view.getByRole('button', { name: 'Mark' }).click()
  await button('Allow once').click()
  await view.getByText('marks 2').waitFor()
  // It can suggest words and context, but the user sends them.
  await view.getByRole('button', { name: 'Remember' }).click()
  await view.getByRole('button', { name: 'Say' }).click()
  await expect.poll(() => page.getByRole('textbox', { name: 'Message' }).inputValue()).toBe('What now?')
  model.script = ['ok']
  await page.getByRole('textbox', { name: 'Message' }).press('Enter')
  await expect.poll(() => JSON.stringify(model.requests.at(-1).messages.at(-1))).toContain('the red square is chosen')
  // A finished thread keeps the view as it was, without starting it again.
  await view.getByText('marks 2').waitFor()
})

const official = process.env.MCP_APPS // app-with-deps.js of @modelcontextprotocol/ext-apps
it.skipIf(!official)('works with the official library', async () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'hk-view-')), 'view.html')
  // The page has no network to load a module from, so the library goes into it, as servers do too.
  const code = readFileSync(official!, 'utf8'), at = code.lastIndexOf('export{')
  const App = /(\S+) as App[,}]/.exec(code.slice(at).replaceAll(',', ', ').replace('}', ' }').replace(/ as App\s/, ' as App}'))![1]
  writeFileSync(file, `<!doctype html><p id=a>...</p><p id=b></p><p id=c></p><script type="module">${code.slice(0, at).replaceAll('</script', '<\\/script')}
    const app = new ${App}({ name: 'official', version: '1.0.0' }, {})
    app.ontoolinput = (p) => { document.getElementById('a').textContent = 'input ' + p.arguments.name }
    app.ontoolresult = async (r) => { document.getElementById('b').textContent = 'result ' + r.structuredContent.name; const m = await app.callServerTool({ name: 'mark', arguments: { by: 5 } }); document.getElementById('c').textContent = 'marks ' + m.structuredContent.marks }
    app.connect().catch((e) => { document.getElementById('a').textContent = 'failed ' + e.message })
  </script>`)
  a = await launch({ ...model.settings(), ...server({ ZEROTH_VIEW: file }), mcpAllowed: ['fixture/board', 'fixture/mark'] })
  await newThread(a.page)
  model.script = [board, 'ok']
  await send(a.page, 'show the board')
  await waitIdle(a.page)
  const view = a.page.frameLocator('.mcp-app iframe')
  await view.getByText('input Kestrel').waitFor()
  await view.getByText('result Kestrel').waitFor()
  await view.getByText('marks 5').waitFor()
})
