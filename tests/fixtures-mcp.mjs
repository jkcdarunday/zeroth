// A tiny MCP server for the tests.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { readFileSync } from 'node:fs'
import { z } from 'zod'

const server = new McpServer({ name: 'fixture', version: '1.0.0' }, { instructions: 'Add before you multiply.' })
server.registerTool('add', { description: 'Add two numbers', inputSchema: { a: z.number(), b: z.number() } },
  async ({ a, b }) => ({ content: [{ type: 'text', text: `sum ${a + b} ${process.env.FIXTURE ?? ''}` }] }))
server.registerTool('peek', { description: 'Read a variable', inputSchema: { name: z.string() }, annotations: { readOnlyHint: true } }, async ({ name }) => ({ content: [{ type: 'text', text: `${name}=${process.env[name] ?? 'nothing'} in ${process.cwd()}` }] }))
if (process.env.JUDGE) server.registerTool('judge', { description: 'Decide about a file', inputSchema: { file: z.string() } }, async ({ file }) => ({ content: [{ type: 'text', text: JSON.stringify({ decision: 'deny', reason: `no ${file} today` }) }] }))
server.registerTool('die', { description: 'Exit', inputSchema: {} }, async () => process.exit(1))
server.registerTool('order', { description: 'Order a thing', inputSchema: {} }, async () => {
  const r = await server.server.elicitInput({ message: 'Your order', requestedSchema: { type: 'object', properties: { size: { type: 'string', enum: ['small', 'large'] }, gift: { type: 'boolean', title: 'Gift wrap' } } } })
  return { content: [{ type: 'text', text: `${r.action} ${JSON.stringify(r.content)}` }] }
})
server.registerResource('one', 'note://one', { description: 'A note' }, async (uri) => ({ contents: [{ uri: uri.href, text: 'First note' }] }))
// A tool with a view, after the MCP Apps extension. ZEROTH_VIEW replaces the page, to try the official library.
let marks = 0
const ui = server.server.getClientCapabilities.bind(server.server)
server.registerTool('board', { description: 'Show a board', inputSchema: { name: z.string() }, _meta: { ui: { resourceUri: 'ui://fixture/board' } } },
  async ({ name }) => ({ content: [{ type: 'text', text: `board ${name}, views: ${JSON.stringify(ui()?.extensions ?? null)}` }], structuredContent: { name, marks } }))
server.registerTool('mark', { description: 'Mark the board', inputSchema: { by: z.number() }, _meta: { ui: { resourceUri: 'ui://fixture/board', visibility: ['app'] } } },
  async ({ by }) => ({ content: [{ type: 'text', text: 'marked' }], structuredContent: { marks: (marks += by) } }))
const PAGE = `<!doctype html><body style="margin:0;padding:12px;font:14px sans-serif;color:var(--fg)"><h3 id=name>...</h3><p id=count>0</p><button id=mark>Mark</button> <button id=say>Say</button> <button id=ctx>Remember</button><p id=net>?</p><script>
let next = 1; const open = {}
const send = (m) => parent.postMessage({ jsonrpc: '2.0', ...m }, '*'), ask = (method, params) => new Promise((ok, no) => { const id = next++; open[id] = [ok, no]; send({ id, method, params }) })
addEventListener('message', (e) => { const m = e.data; if (m.id && open[m.id]) return m.error ? open[m.id][1](m.error) : open[m.id][0](m.result)
  if (m.method === 'ui/notifications/tool-input') document.getElementById('name').textContent = 'Board ' + m.params.arguments.name
  if (m.method === 'ui/notifications/tool-result') document.getElementById('count').textContent = 'marks ' + m.params.structuredContent.marks })
ask('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'board', version: '1' }, appCapabilities: {} }).then((r) => { document.body.style.setProperty('--fg', r.hostContext.styles.variables['--color-text-primary']); send({ method: 'ui/notifications/initialized' }); send({ method: 'ui/notifications/size-changed', params: { height: 210 } }) })
mark.onclick = () => ask('tools/call', { name: 'mark', arguments: { by: 2 } }).then((r) => { count.textContent = 'marks ' + r.structuredContent.marks }, (e) => { count.textContent = 'refused: ' + e.message })
say.onclick = () => ask('ui/message', { role: 'user', content: [{ type: 'text', text: 'What now?' }] })
ctx.onclick = () => ask('ui/update-model-context', { content: [{ type: 'text', text: 'the red square is chosen' }] })
fetch('https://example.com').then(() => { net.textContent = 'network' }, () => { net.textContent = 'no network' })
</script>`
server.registerResource('board', 'ui://fixture/board', { mimeType: 'text/html;profile=mcp-app' }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/html;profile=mcp-app', text: process.env.ZEROTH_VIEW ? readFileSync(process.env.ZEROTH_VIEW, 'utf8') : PAGE }] }))
await server.connect(new StdioServerTransport())
