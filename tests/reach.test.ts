import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { editLine, editorCommand, findInFolders, saveFile } from '../src/core/files'
import { parseVerdict } from '../src/core/goalJudge'
import { imageTool } from '../src/core/tools/image'
import type { ToolContext } from '../src/core/tools/types'
import { hostMatches } from '../src/core/hosts'
import { parseLink } from '../src/core/links'
import { NetProxy, isLocalAddress } from '../src/core/netProxy'
import { loadSkills, readSkill } from '../src/core/skills'
import { exec, sandboxArgv, sandboxAvailable, sandboxEnv } from '../src/core/tools/sandbox'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'hk-reach-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

it('matches hosts exactly, or everything below them', () => {
  expect(hostMatches(['example.com'], 'EXAMPLE.com.')).toBe(true)
  for (const h of ['a.example.com', 'badexample.com', 'example.com.evil.org']) expect(hostMatches(['example.com'], h), h).toBe(false)
  for (const h of ['a.example.com', 'a.b.example.com', 'example.com']) expect(hostMatches(['*.example.com'], h), h).toBe(true)
  for (const h of ['badexample.com', 'example.com.evil.org', '']) expect(hostMatches(['*.example.com', ''], h), h).toBe(false)
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']) expect(isLocalAddress(ip), ip).toBe(true)
  for (const ip of ['1.1.1.1', '2606:4700::1111', '172.32.0.1']) expect(isLocalAddress(ip), ip).toBe(false)
})

it('lets sandboxed commands reach allowed hosts and nothing else', async (ctx) => {
  if (!(await sandboxAvailable())) return ctx.skip()
  const web: Server = createServer((req, res) => res.end(`hello from ${req.headers.host}`))
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const { port } = web.address() as AddressInfo
  const socket = path.join(dir, 'net.sock')
  const proxy = new NetProxy(socket, async () => '127.0.0.1', [port])
  proxy.hosts = ['localhost', 'sneaky.example']
  await proxy.start()
  const box = { files: [{ path: 'closed', access: 'none' as const }, { path: '*.lock', access: 'read' as const }], reads: [], net: { socket, hosts: proxy.hosts, socks: true } }
  const project = path.join(dir, 'p'); mkdirSync(path.join(project, 'closed'), { recursive: true }); writeFileSync(path.join(project, 'closed/a'), 'secret'); writeFileSync(path.join(project, 'x.lock'), 'kept')
  const run = async (command: string, level: 'workspace-write' | 'read-only' = 'workspace-write') =>
    (await exec(sandboxArgv(level, project, command, [], box), { cwd: project, env: sandboxEnv(level), signal: new AbortController().signal, timeoutMs: 15_000 })).output
  // curl skips the proxy for localhost, so it is told not to.
  const get = (host: string, extra = '') => `curl -s -m 5 --noproxy "" ${extra} http://${host}:${port}/ || echo failed`
  try {
    expect(await run(get('localhost'))).toBe(`hello from localhost:${port}`)
    expect(await run(get('localhost', '--proxytunnel'))).toBe(`hello from localhost:${port}`)
    expect(await run(get('other.example'))).toContain('not a host the user allows')
    expect(await run(get('sneaky.example'))).toContain('points into the local network')
    expect(await run(`curl -s -m 5 --noproxy "" http://localhost:1/`)).toContain('port 1 is not allowed')
    expect(await run(`curl -s -m 5 --noproxy "*" http://127.0.0.1:${port}/ || echo failed`)).toBe('failed\n')
    expect(await run(get('localhost'), 'read-only')).toBe('failed\n')
    expect(await run(get('localhost', '--socks5-hostname 127.0.0.1:47699'))).toBe(`hello from localhost:${port}`)
    const asked: string[] = []
    proxy.ask = async (h) => { asked.push(h); return h === 'fine.example' }
    expect(await run(`${get('fine.example')}; ${get('bad.example')}`)).toContain('bad.example is not a host')
    expect(asked).toEqual(['fine.example', 'bad.example'])
    expect(await run('cat closed/a; echo x > x.lock; cat x.lock; echo y > free && cat free')).toMatch(/No such file[\s\S]*Read-only[\s\S]*kept\s*y/i)
    expect(await run('exit 0; echo no')).toBe('')
    expect(await run(`echo "a  b" 'c'`)).toBe('a  b c\n')
  } finally { await proxy.stop(); web.close(); web.closeAllConnections() }
})

it('reads links without trusting them', () => {
  expect(parseLink('zeroth://thread/1234-abcd')).toEqual({ type: 'thread', id: '1234-abcd' })
  expect(parseLink('zeroth://new?project=/home/me/x&prompt=Do%20it')).toEqual({ type: 'new', project: '/home/me/x', prompt: 'Do it' })
  expect(parseLink('zeroth://new?project=../x')).toEqual({ type: 'new' })
  for (const bad of ['zeroth://thread/..%2f..', 'https://thread/12345678', 'zeroth://run/12345678', 'zeroth://']) expect(parseLink(bad), bad).toBeUndefined()
})

it('edits files only where they are still as shown', async () => {
  writeFileSync(path.join(dir, 'a.txt'), 'one\r\ntwo\r\nthree\n')
  await editLine(dir, [], 'a.txt', 2, 'two', 'TWO\nand more')
  expect(readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('one\r\nTWO\r\nand more\r\nthree\n')
  await expect(editLine(dir, [], 'a.txt', 1, 'uno', 'x')).rejects.toThrow('changed in the meantime')
  await expect(saveFile(dir, [], 'a.txt', 'old', 'x')).rejects.toThrow('changed in the meantime')
  mkdirSync(path.join(dir, '.git')); writeFileSync(path.join(dir, '.git/config'), '')
  await expect(saveFile(dir, [], '.git/config', '', 'x')).rejects.toThrow('cannot be changed')
  await expect(saveFile(path.join(dir, '.git'), [], '../a.txt', '', 'x')).rejects.toThrow('cannot be changed')
  expect(editorCommand('code -g {file}:{line}', '/a b/$& c.ts', 7)).toEqual(['code', '-g', '/a b/$& c.ts:7'])
  expect(editorCommand('"/opt/my editor/run" -n', '/x', 1)).toEqual(['/opt/my editor/run', '-n', '/x'])
})

it('finds files of all folders, and workflows for the user only', async () => {
  const other = path.join(dir, 'other'), main = path.join(dir, 'main')
  for (const d of [other, main]) { mkdirSync(d); writeFileSync(path.join(d, 'heron.ts'), ''); execFileSync('git', ['init', '-q'], { cwd: d }) }
  expect(await findInFolders(main, [other, '/nowhere'], 'heron')).toEqual(['heron.ts', path.join(other, 'heron.ts')])
  mkdirSync(path.join(main, '.agents/workflows'), { recursive: true })
  writeFileSync(path.join(main, '.agents/workflows/ship.md'), '---\ndescription: Get it out\n---\n1. Test\n2. Tag\n')
  const ship = (await loadSkills(main, [])).find((s) => s.name === 'ship')!
  expect(ship).toMatchObject({ description: 'Get it out', workflow: true, source: 'project' })
  expect(await readSkill(ship)).toBe('1. Test\n2. Tag')
})

it('takes only a clear yes from the goal check', () => {
  expect(parseVerdict('Part one: shown.\n**MET**')).toEqual({ met: true, reason: '' })
  expect(parseVerdict('MET\nNOT MET: the page is empty')).toEqual({ met: false, reason: 'the page is empty' })
  for (const vague of ['', 'It is met, I think', 'MET, if the user agrees', 'UNMET']) expect(parseVerdict(vague).met, vague).toBe(false)
})

it('makes pictures with either kind of server, and asks before writing where it may not', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200)]).toString('base64')
  const seen: { url: string; body: any }[] = []
  const s = createServer(async (req, res) => { let raw = ''; for await (const c of req) raw += c; seen.push({ url: req.url!, body: JSON.parse(raw) }); res.end(JSON.stringify(req.url!.startsWith('/sdapi') ? { images: [png] } : { data: [{ b64_json: png }] })) })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  const ctx = (mode: string) => ({ workspace: dir, access: () => undefined, folders: [], mode, signal: new AbortController().signal, approve: async () => { throw new Error('denied') } }) as unknown as ToolContext
  try {
    const r = await imageTool({ url: `${url}/v1/`, api: 'openai', model: 'flux' }).run({ prompt: 'a heron', path: 'art/a.png', width: 513 }, ctx('auto'))
    expect(r.images).toEqual([{ mime: 'image/png', base64: png }])
    expect(readFileSync(path.join(dir, 'art/a.png')).toString('base64')).toBe(png)
    await imageTool({ url, api: 'a1111' }).run({ prompt: 'x', path: 'b.png' }, ctx('auto'))
    expect(seen).toEqual([{ url: '/v1/images/generations', body: { prompt: 'a heron', size: '512x1024', n: 1, response_format: 'b64_json', model: 'flux' } }, { url: '/sdapi/v1/txt2img', body: { prompt: 'x', width: 1024, height: 1024 } }])
    for (const [args, mode] of [[{ prompt: 'x', path: '../c.png' }, 'auto'], [{ prompt: 'x', path: 'c.png' }, 'read-only'], [{ prompt: 'x', path: 'c.sh' }, 'auto']] as const) await expect(imageTool({ url, api: 'a1111' }).run(args, ctx(mode))).rejects.toThrow()
    expect(seen).toHaveLength(2)
  } finally { s.close(); s.closeAllConnections() }
})
