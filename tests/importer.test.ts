import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { conversation, findImports, otherHooks, takeImports, tomlServers } from '../src/core/importer'

const put = (home: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); writeFileSync(path.join(home, f), t) } }
const lines = (...l: object[]) => l.map((x) => JSON.stringify(x)).join('\n')

it('reads MCP servers from a TOML file', () => {
  expect(tomlServers('model = "x"\n[mcp_servers.docs]\ncommand = "npx" # run\nargs = [\n  "-y",\n  "a, b]",\n]\nenabled = false\n[mcp_servers.docs.env]\nKEY = "v=\\"1\\""\n[mcp_servers."web-one"]\nurl = \'https://x.example/mcp\'\nhttp_headers = { "X-A" = "b" }\n[other]\ncommand = "no"')).toEqual({
    docs: { command: 'npx', args: ['-y', 'a, b]'], enabled: false, disabled: true, env: { KEY: 'v="1"' } }, 'web-one': { url: 'https://x.example/mcp', http_headers: { 'X-A': 'b' }, headers: { 'X-A': 'b' } },
  })
})
it('keeps what was said and leaves out the rest', () => {
  const claude = conversation(lines({ type: 'user', isMeta: true, message: { role: 'user', content: 'meta' } }, { type: 'user', cwd: '/p', timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: 'fix it' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', name: 'Bash', input: {} }] } }, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'out' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed.' }] } }, { type: 'ai-title', aiTitle: 'A fix' }))
  expect(claude).toMatchObject({ project: '/p', title: 'A fix' })
  expect(claude.messages.map((m) => [m.role, m.text])).toEqual([['user', 'fix it'], ['assistant', 'Looking.\n\nFixed.']])
  const codex = conversation(lines({ type: 'session_meta', payload: { cwd: '/q' } }, { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] } }, { type: 'response_item', payload: { type: 'function_call', name: 'shell' } }, { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hi' }] } }))
  expect(codex).toMatchObject({ project: '/q', messages: [{ text: 'hello' }, { text: 'hi' }] })
  expect(conversation(lines({ role: 'user', message: { content: [{ type: 'text', text: '<timestamp>x</timestamp><user_query>\nwhy\n</user_query>' }] } })).messages[0]!.text).toBe('why')
})
it('takes hooks over switched off, under our names', () => {
  expect(otherHooks({ hooks: { PreToolUse: [{ matcher: 'Bash|Edit', hooks: [{ type: 'command', command: 'check' }] }], Unknown: [{ hooks: [{ command: 'x' }] }] } })).toEqual([{ event: 'before_tool', foreign: 'PreToolUse', command: 'check', enabled: false, tools: 'Bash|Edit', timeout: 600 }])
})
it('finds and copies what the user chose', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'hk-home-')), data = mkdtempSync(path.join(tmpdir(), 'hk-data-')), project = path.join(home, 'work')
  put(home, {
    'work/a.txt': '', '.claude/CLAUDE.md': 'Be brief.', '.claude/skills/tidy/SKILL.md': '---\nname: tidy\n---\nTidy.', '.claude/skills/tidy/extra.txt': 'x', '.claude/commands/git/ship.md': 'Ship $ARGUMENTS', '.claude/agents/critic.md': '---\nname: critic\ndescription: d\ntools: Read, Bash\nmodel: opus\n---\nCriticise.',
    '.claude.json': JSON.stringify({ mcpServers: { docs: { command: 'npx', args: ['docs'] } }, projects: { [project]: {}, '/gone': {} } }), '.cursor/mcp.json': '{"mcpServers":{"web":{"url":"https://x.example"},"bad":{}}}',
    [`.claude/projects/${project.replace(/[^A-Za-z0-9]/g, '-')}/memory/pnpm.md`]: '---\ndescription: uses pnpm\n---\nUses pnpm.',
    '.claude/projects/-work/0b.jsonl': lines({ type: 'user', cwd: project, message: { role: 'user', content: 'fix it' } }, { type: 'assistant', message: { role: 'assistant', content: 'Done.' } }),
  })
  const items = await findImports(home, {})
  expect(items.map((i) => `${i.source} ${i.kind} ${i.name}`)).toEqual(['Claude Code instructions CLAUDE.md', 'Claude Code skill tidy', 'Claude Code command git-ship', 'Claude Code agent critic', 'Claude Code mcp docs', 'Cursor mcp web', `Claude Code project ${project}`, 'Claude Code memory uses pnpm', 'Claude Code thread fix it'])
  const got: string[] = []
  const to = { data, instructions: (t: string) => { got.push(t) }, server: (s: { name: string }) => s.name === 'docs', hook: () => {}, memory: (m: { text: string }) => { got.push(m.text) }, plugin: async () => {}, rule: () => true, deny: () => {}, theme: () => {}, project: (p: string) => { got.push(p) }, thread: async (t: { title: string }) => { got.push(t.title) } }
  const r = await takeImports(items, to)
  expect(got).toEqual(['From Claude Code:\nBe brief.', project, 'Uses pnpm.', 'fix it'])
  expect(r.problems).toEqual(['web: there is one of that name already'])
  expect(readFileSync(path.join(data, 'skills/tidy/extra.txt'), 'utf8')).toBe('x')
  expect(readFileSync(path.join(data, 'workflows/git-ship.md'), 'utf8')).toBe('Ship $ARGUMENTS')
  expect(readFileSync(path.join(data, 'agents/critic.md'), 'utf8')).toBe('---\nname: critic\ndescription: d\n---\nCriticise.')
  expect((await takeImports(items.slice(1, 2), to)).problems).toEqual(['tidy: there is one of that name already'])
})
