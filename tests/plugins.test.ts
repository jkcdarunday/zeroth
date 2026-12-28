import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { catalogue, installFrom, look } from '../src/core/catalogue'
import { installPlugin, loadPlugin, loadPlugins } from '../src/core/packs'
import { PluginProcesses } from '../src/core/pluginProcesses'
import { installSkills, loadSkills } from '../src/core/skills'
import { parseSource } from '../src/core/sources'
import { parseYaml } from '../src/core/yaml'
import { makeDocx, makePptx, makeXlsx } from '../src/shared/ooxml'
import { pictureOf } from '../src/core/tools/document'
import { readZip, writeZip, zipText } from '../src/shared/zip'

let dir: string
const put = (f: string, text: string) => { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text) }
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'hk-plug-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('understands where plugins come from', () => {
  expect(parseSource('https://github.com/a/b/tree/main/skills/x')).toEqual({ kind: 'git', url: 'https://github.com/a/b.git', ref: 'main', path: 'skills/x' })
  expect(parseSource('a/b/skills/x@v1')).toEqual({ kind: 'git', url: 'https://github.com/a/b.git', ref: 'v1', path: 'skills/x' })
  expect(parseSource('git@host.test:a/b.git#dev:sub')).toEqual({ kind: 'git', url: 'git@host.test:a/b.git', ref: 'dev', path: 'sub' })
  expect(parseSource('npm:@a/b@1.2.0')).toEqual({ kind: 'npm', name: '@a/b', version: '1.2.0' })
  for (const bad of ['ext::sh -c id', '-oProxyCommand=x@h:y', 'https://h/x#--upload-pack', 'https://h/x#main:../..', 'ssh://-oProxyCommand=x/y']) expect(() => parseSource(bad)).toThrow('Give a folder')
})

it('reads plugins with everything in their manifest, zipped too', async () => {
  put('p/.codex-plugin/plugin.json', JSON.stringify({
    name: 'maps', version: '2', mcpServers: { 'map-server': { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/s.mjs', '${CLAUDE_PLUGIN_DATA}'] } }, skills: './more', author: { name: 'Ann' },
    processes: { ticker: { command: 'echo "$PLUGIN_DATA"; exit 0' } }, interface: { displayName: 'Maps', defaultPrompt: ['Draw a map'], logo: './l.svg', screenshots: ['../../secret.png'] } }))
  put('p/more/route/SKILL.md', '---\nname: route\ndescription: Finds a way\npaths: "*.gpx"\n---\nGo.'); put('p/l.svg', '<svg/>'); put('p/commands/trip.md', '---\ndescription: Plan\n---\nPlan $1')
  put('p/more/route/agents/openai.yaml', 'interface:\n  display_name: "Route"\n  default_prompt: Find a way home\npolicy:\n  allow_implicit_invocation: false\ndependencies:\n  tools:\n    - type: "mcp"\n      value: "maps"\n      url: "https://m.test/mcp"\n')
  const files = await Promise.all(['p/.codex-plugin/plugin.json', 'p/more/route/SKILL.md', 'p/more/route/agents/openai.yaml', 'p/l.svg', 'p/commands/trip.md'].map((f) => [f, readFileSync(path.join(dir, f))] as [string, Uint8Array]))
  writeFileSync(path.join(dir, 'maps.zip'), await writeZip([...files, ['p/../../evil', 'x']]))
  const root = path.join(dir, 'data', 'plugins')
  expect(await installPlugin(root, path.join(dir, 'maps.zip'))).toBe('maps')
  const p = (await loadPlugin(path.join(root, 'maps'), 'maps', undefined, true))!
  expect(p).toMatchObject({ name: 'Maps', author: 'Ann', skills: ['route'], prompts: ['Draw a map'], pictures: [], enabled: false, icon: expect.stringContaining('data:image/svg'), source: path.join(dir, 'maps.zip') })
  expect(p.pack!.servers[0]!.args).toEqual([path.join(root, 'maps/s.mjs'), path.join(dir, 'data/plugin-data/maps')])
  const skills = await loadSkills(dir, p.places.skills)
  expect(skills.find((s) => s.name === 'route')).toMatchObject({ title: 'Route', prompt: 'Find a way home', paths: '*.gpx', workflow: true, needs: [{ name: 'maps', url: 'https://m.test/mcp' }] })
  expect(skills.find((s) => s.name === 'trip')).toMatchObject({ workflow: true })
  const run = new PluginProcesses()
  run.sync(await loadPlugins(root, { maps: p.hash }))
  await expect.poll(() => run.list('maps')).toMatchObject([{ name: 'ticker', running: false, code: 0, log: `${path.join(dir, 'data/plugin-data/maps')}\n` }])
  run.close()
})

it('takes a folder of skills as a list', async () => {
  put('repo/skills/one/SKILL.md', '---\nname: one\ndescription: First\n---\nDo'); put('repo/skills/one/a.txt', 'x'); put('repo/deep/skills/two/SKILL.md', '---\ndescription: Second\n---\nDo')
  const at = (s: string) => path.join(dir, s)
  expect((await catalogue(at('lists'), at('repo'))).plugins).toMatchObject([{ name: 'two', skill: true }, { name: 'one', title: 'one', description: 'First', category: 'Skills' }])
  expect(await look(at('lists'), at('repo'), 'one')).toMatchObject({ about: 'Do' })
  await installFrom(at('lists'), at('plugins'), at('mine'), at('repo'), 'one')
  expect(readFileSync(at('mine/one/a.txt'), 'utf8')).toBe('x')
  expect(await installSkills(at('mine'), at('repo'))).toEqual(expect.arrayContaining(['one', 'two']))
})

it('reads small YAML', () => {
  expect(parseYaml('a: 1\nb:\n- x: "y: z" \n  l: [1, two]\n- plain # note\nc: |\n  one\n  two\nd:\n  e: true\n')).toEqual({ a: 1, b: [{ x: 'y: z', l: [1, 'two'] }, 'plain'], c: 'one\ntwo', d: { e: true } })
})

it('writes Office files', async () => {
  const md = '# Report & more\n\nHello **bold** *it* `code` [link](https://x.test/?a=1&b=2)\n\n## Points\n\n- one\n  - inner\n- two\n\n1. first\n2. second\n\n![chart](c.png)\n\n## Table\n\n| A | B |\n|---|--:|\n| x | 1 |\n\n> said\n\n```js\nlet a = 1 < 2\n```\n'
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), find = async () => pictureOf(png)
  const out = process.env.OFFICE_OUT ?? dir
  mkdirSync(out, { recursive: true })
  const docx = await makeDocx(md, 'T', find), pptx = await makePptx(md, 'T', find), xlsx = await makeXlsx([{ name: 'Costs/2026', rows: [['Item', 'Price', 'Day'], ['A', 2, '2026-01-31'], ['B', 3.5, '12%'], ['Sum', '=SUM(B2:B3)', true]] }, { rows: [['only']] }])
  for (const [n, d] of [['a.docx', docx], ['a.pptx', pptx], ['a.xlsx', xlsx]] as const) writeFileSync(path.join(out, n), d)
  expect(await zipText(readZip(docx), 'word/document.xml')).toContain('Report &amp; more')
  expect([...readZip(pptx).keys()].filter((n) => /slides\/slide\d/.test(n))).toHaveLength(3)
  expect(await zipText(readZip(xlsx), 'xl/worksheets/sheet1.xml')).toContain('<f>SUM(B2:B3)</f>')
})
