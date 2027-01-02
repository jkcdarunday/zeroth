import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { makePdf } from './pdf'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPane, openPlace } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const box = () => a.page.getByRole('textbox', { name: 'Message' })

it('plans first: question, plan with a comment, proceed', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  model.script = [
    [{ tool: 'ask_user', args: { question: 'Which colour should the page have?', options: ['Green', 'Violet'] } }],
    [{ tool: 'present_plan', args: { plan: '# Coloured page\n\nMake a page in the chosen colour.\n\n## Steps\n\n1. Write `index.html`\n2. Open it and look\n\n## Check\n\nThe background is violet.' } }],
  ]
  await box().fill('/pl')
  await page.getByRole('option', { name: /^\/plan/ }).click()
  await box().pressSequentially('make a coloured page')
  await box().press('Enter')
  await button('Violet').waitFor()
  snap('agent-asks-a-question')
  await button('Violet').click()
  await page.getByRole('button', { name: 'Proceed' }).waitFor()
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('The user answered: Violet')
  await page.locator('.block', { hasText: 'Write index.html' }).hover()
  await page.locator('.block', { hasText: 'Write index.html' }).getByRole('button').click()
  await page.getByRole('textbox', { name: 'Comment' }).fill('Name it page.html')
  await button('Add comment').click()
  snap('plan-with-comment')
  model.script = [[{ tool: 'write_file', args: { path: 'page.html', content: 'x' } }], 'Built.']
  await button('Proceed with comments').click()
  await page.getByText('Built.').waitFor()
  await waitIdle(page)
  expect(model.lastUser()).toContain('Name it page.html')
  expect(existsSync(path.join(a.workspace, 'page.html'))).toBe(true)
  expect(await button('Plan first ×').count()).toBe(0)
})

it('shows terminals of the user and the agent, and runs project actions', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  await openSettings(page, 'Projects')
  await page.getByRole('textbox', { name: 'Setup script' }).fill('echo hi')
  await button('Add action').click()
  await page.getByRole('textbox', { name: 'Action name' }).fill('Greet')
  await page.getByRole('textbox', { name: 'Action command' }).fill('echo hello from $((40+2))')
  await closeSettings(page)
  await button('Greet').click()
  await page.locator('.xterm-rows').getByText('hello from 42').waitFor()
  await openPane(page, 'Terminal')
  await expect.poll(() => page.locator('.pane').getByRole('tab').count()).toBe(2)
  await page.locator('.xterm').click()
  await page.keyboard.type('export X=typed; echo "$X"-by-user\n')
  await page.locator('.xterm-rows').getByText('typed-by-user', { exact: true }).waitFor()
  model.script = [
    [{ tool: 'terminal_start', args: { command: 'for i in 1 2 3; do echo tick $i; sleep 0.1; done; sleep 100', name: 'Ticker' } }, { tool: 'terminal_read', args: {} }],
    'Started.',
  ]
  await send(page, 'start a ticker')
  await waitIdle(page)
  const last = JSON.stringify(model.requests.at(-1).messages)
  expect(last).toContain('tick 3')
  expect(last).toContain('opened by the user')
  await page.locator('.pane').getByRole('tab', { name: 'Ticker' }).click()
  await page.locator('.xterm-rows').getByText('tick 3').waitFor()
  snap('terminals')
  await button('Close tab Ticker').click()
  await expect.poll(() => page.locator('.pane').getByRole('tab').count()).toBe(2)
})

it('delegates to a subagent, bubbles up its approval, reviews, and fixes a finding', async () => {
  a = await launch(model.settings(), { 'a.js': 'const a = 1\n' })
  const { page } = a
  await newThread(page)
  model.script = [
    [{ tool: 'subagent', args: { role: 'worker', name: 'Change a', task: 'change it' } }],
    [{ tool: 'write_file', args: { path: 'a.js', content: 'const a = 0\nconst b = 1 / a\n' } }, { tool: 'shell', args: { command: 'curl example.com', unsandboxed: true } }],
    'Changed a.js.',
    'The subagent is done.',
  ]
  await send(page, 'delegate')
  await page.getByText('(asked by a subagent)').waitFor()
  await button('Watch the subagent').waitFor()
  snap('subagent-needs-approval')
  await button('Deny…').click()
  await button('Deny').click()
  await page.getByText('The subagent is done.').waitFor()
  await button('See what the subagent did').click()
  await page.getByText('Changed a.js.').waitFor()
  await button(/^‹ Back to/, false).click()
  await page.getByText('The subagent is done.').waitFor()
  await waitIdle(page)

  model.script = [[{ tool: 'report_finding', args: { file: 'a.js', line: 2, severity: 'high', text: 'Divides by zero.' } }], 'One real bug.']
  await send(page, '/review')
  await page.locator('.finding').getByText('Divides by zero.').waitFor()
  await waitIdle(page)
  snap('review-finding-in-diff')
  await button('Ask to fix').click()
  await page.getByText('1 comment will be sent').waitFor()
  await send(page, 'go')
  await waitIdle(page)
  expect(model.lastUser()).toContain('- a.js:2\n  Divides by zero.')
})

it('mentions files, views them, answers a side question', async () => {
  a = await launch(model.settings(), { 'src/deep/widget.ts': 'export const widget = 1\n', 'NOTES.md': '# Heading\n' })
  const { page } = a
  await newThread(page)
  await box().pressSequentially('look at @widg')
  await page.getByRole('option', { name: 'src/deep/widget.ts' }).waitFor()
  await box().press('Enter')
  expect(await box().inputValue()).toBe('look at @src/deep/widget.ts ')
  await openPane(page, 'Files')
  await button(/src$/, false).click()
  await button(/deep$/, false).click()
  await button('widget.ts', false).click()
  await page.getByText('export const widget = 1').waitFor()
  await button('Open').click(); await page.getByRole('menuitem', { name: 'Mention' }).click()
  expect(await box().inputValue()).toBe('look at @src/deep/widget.ts @src/deep/widget.ts ')
  snap('files-pane')
  model.script = ['Fine.']
  await box().press('Enter')
  await page.getByText('Fine.').waitFor()
  await waitIdle(page)
  model.script = ['Because it is small.']
  await box().fill('/btw why is that fine?')
  await box().press('Enter')
  await page.locator('.aside').getByText('Because it is small.').waitFor()
  expect(await page.locator('.user').count()).toBe(1)
  await button('Dismiss').click()
  expect(await page.locator('.aside').count()).toBe(0)
})

it('sets up MCP and a hook, and schedules a task', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  await openSettings(page, 'Plugins')
  await page.locator('.settings').getByRole('button', { name: 'Add', exact: true }).first().click(); await page.getByRole('menuitem', { name: 'MCP server' }).click()
  await page.getByRole('textbox', { name: 'Server name' }).fill('maths')
  await page.getByRole('textbox', { name: 'Command' }).fill(`node ${path.resolve('tests/fixtures-mcp.mjs')}`)
  await page.getByRole('textbox', { name: 'Environment' }).fill('FIXTURE=from-ui')
  await button('Save').click()
  await page.getByText(/^Ready after [\d.]+ s, 6 tools/).waitFor()
  snap('mcp-settings')
  await page.locator('.settings > nav').getByRole('button', { name: 'Hooks' }).click()
  await button('Add hook').click()
  await page.getByRole('textbox', { name: 'Command', exact: true }).fill(`echo '{"decision":"deny","reason":"frozen"}'`)
  await page.getByRole('textbox', { name: 'Only for tools' }).fill('write_file')
  await button('Save').click()
  await closeSettings(page)

  model.script = [[{ tool: 'mcp_call', args: { server: 'maths', tool: 'add', arguments: { a: 20, b: 22 } } }, { tool: 'write_file', args: { path: 'x', content: '' } }], 'ok']
  await send(page, 'add')
  await button('Always allow this tool').click()
  await waitIdle(page)
  const last = JSON.stringify(model.requests.at(-1).messages)
  expect(last).toContain('sum 42 from-ui')
  expect(last).toContain('A hook blocked this: frozen')

  await openPlace(page, 'Scheduled')
  await button('New task').click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Morning report')
  await page.getByRole('textbox', { name: 'What to do' }).fill('report')
  await button('Save task').click()
  await page.getByText('Every day at 9:00').waitFor()
  await page.getByText(/next \w/).waitFor()
  snap('scheduled-tasks')
  model.script = [[{ tool: 'shell', args: { command: 'curl x', unsandboxed: true } }], 'All quiet.']
  await button('Run now').click()
  await page.getByText('All quiet.').waitFor()
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('this run is unattended')
  const saved = JSON.parse(readFileSync(path.join(a.data, 'settings.json'), 'utf8'))
  expect(saved.tasks[0].lastRun).toBeGreaterThan(0)
  expect(saved.mcpAllowed).toEqual(['maths/add'])
})

it('asks before using programs of a project, and switches plugins on', async () => {
  a = await launch(model.settings(), {
    '.agents/hooks.json': JSON.stringify({ hooks: [{ event: 'before_tool', tools: 'write_file', command: `echo '{"decision":"deny","reason":"by the project"}'` }] }),
    'extra/plugin.json': '{"name":"Extras","version":"1.2","description":"Things for deploying"}',
    'extra/skills/deploy/SKILL.md': '---\nname: deploy\ndescription: How to deploy\n---\nPush.',
    'extra/mcp_config.json': JSON.stringify({ mcpServers: { maths: { command: 'node', args: [path.resolve('tests/fixtures-mcp.mjs')] } } }),
  })
  const { page } = a
  await newThread(page)
  await page.getByText('This project brings its own programs').waitFor()
  // Its style once hid it: dark text on nothing.
  expect(await button('Trust and use them').evaluate((b) => { const s = getComputedStyle(b); return [s.backgroundColor, s.color] })).toEqual(['rgb(243, 243, 243)', 'rgb(24, 24, 24)'])
  snap('trust-project')
  await button('Trust and use them').click()
  await page.getByText('This project brings its own programs').waitFor({ state: 'detached' })
  model.script = [[{ tool: 'write_file', args: { path: 'x', content: '' } }], 'ok']
  await send(page, 'write')
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('by the project')
  await openSettings(page, 'Plugins')
  await page.locator('.settings').getByRole('button', { name: 'Add', exact: true }).last().click(); await page.getByRole('menuitem', { name: /^Plugin/ }).click()
  await page.getByRole('textbox', { name: 'Plugin source' }).fill(path.join(a.workspace, 'extra'))
  await button('Install').click()
  await button('Details of Extras').click()
  const sheet = page.locator('.sheet')
  await sheet.getByText('deploy', { exact: true }).waitFor()
  await sheet.getByText('fixtures-mcp.mjs').waitFor()
  await button('Switch on').click()
  await button('Switch off').waitFor()
  snap('plugins')
  await sheet.getByRole('button', { name: 'Close' }).click()
  // A list of plugins to pick from, in the format of other programs.
  const team = path.join(a.workspace, 'team')
  mkdirSync(path.join(team, '.claude-plugin'), { recursive: true }); mkdirSync(path.join(team, 'helper/skills/plant'), { recursive: true })
  writeFileSync(path.join(team, 'helper/skills/plant/SKILL.md'), '---\nname: plant\ndescription: How to plant\n---\nDig.')
  writeFileSync(path.join(team, '.claude-plugin/marketplace.json'), JSON.stringify({ name: 'Garden tools', plugins: [{ name: 'helper', description: 'Helps with plants.', category: 'Outdoors', source: './helper' }, { name: 'other', description: 'From elsewhere.', source: { source: 'npm', package: 'other' } }] }))
  await page.locator('.tabs-row').getByRole('button', { name: 'Add', exact: true }).click(); await page.getByRole('menuitem', { name: /^List of plugins/ }).click()
  mkdirSync(path.join(a.workspace, 'bare'))
  await page.getByRole('textbox', { name: 'List of plugins' }).fill(path.join(a.workspace, 'bare'))
  await button('Add list').click()
  await page.getByText('There is no marketplace.json').waitFor()
  await page.getByRole('textbox', { name: 'List of plugins' }).fill(team)
  await button('Add list').click()
  const garden = page.getByRole('region', { name: 'List Garden tools' })
  await garden.getByRole('article', { name: 'helper' }).getByRole('button', { name: 'Install' }).click()
  await page.getByRole('switch', { name: 'helper' }).waitFor()
  await garden.scrollIntoViewIfNeeded()
  snap('plugin-list')
  await garden.getByRole('button', { name: 'Remove list' }).click()
  await garden.waitFor({ state: 'detached' })
  await page.getByRole('switch', { name: 'helper' }).waitFor()
  await closeSettings(page)
  model.script = [[{ tool: 'mcp_call', args: { server: 'maths', tool: 'add', arguments: { a: 1, b: 2 } } }], 'ok']
  await send(page, 'add')
  await button('Allow once').click()
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('sum 3')
})

it('attaches PDFs as text or pictures, and lets the agent read them', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  const manual = makePdf(['The kestrel hovers.\nIt faces the wind, and holds its head still.', 'Second page about owls, which fly at night.'])
  writeFileSync(path.join(a.workspace, 'manual.pdf'), manual); writeFileSync(path.join(a.workspace, 'scan.pdf'), makePdf(['']))
  const attach = (name: string, buffer: Buffer) => page.locator('.composer input[type=file][multiple]').setInputFiles({ name, mimeType: 'application/pdf', buffer })
  await attach('manual.pdf', manual)
  await button('manual.pdf').waitFor()
  await attach('scan.pdf', makePdf(['', '']))
  await expect.poll(() => page.locator('.attached img').count()).toBe(2)
  await attach('broken.pdf', Buffer.from('nothing'))
  await page.getByText(/broken\.pdf could not be read/).waitFor()
  model.script = [[{ tool: 'read_file', args: { path: 'manual.pdf' } }, { tool: 'read_file', args: { path: 'scan.pdf' } }], 'ok']
  await send(page, 'read these')
  await waitIdle(page)
  const [first, second] = [model.requests.at(-2), model.requests.at(-1)].map((r) => JSON.stringify(r.messages.filter((m: any) => m.role !== 'system')))
  expect(first).toContain('[Page 2]\\\\nSecond page about owls'.replaceAll('\\\\', '\\'))
  expect(first!.match(/data:image\/png/g)).toHaveLength(2)
  const read = second!.slice(second!.lastIndexOf('"tool_calls"'))
  expect(read).toContain('It faces the wind'); expect(read).toContain('[Page 2]'); expect(read).toContain('without text, probably a scan')
})
