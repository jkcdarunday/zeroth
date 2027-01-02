import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import { DEFAULTS } from '../src/core/defaults'
import { RemoteControl } from '../src/core/remoteControl'
import { mergeSettings, settingsFor } from '../src/core/remotes'
import { isHostName, sshAliases } from '../src/core/ssh'
import { Wire } from '../src/core/wire'
import { spawn } from '../src/server/pty'
import type { Settings } from '../src/shared/types'

test('the wire carries calls, items, errors and stops', async () => {
  const a = new PassThrough(), b = new PassThrough()
  let stopped = false
  const left = new Wire(a, b, { call: async () => undefined })
  const right = new Wire(b, a, {
    call: async (method, args, signal, push) => {
      if (method === 'echo') return args[0]
      if (method === 'fail') throw new Error('no such luck')
      if (method === 'count') { for (let i = 0; i < 3; i++) push(i); return }
      await new Promise((r) => signal.addEventListener('abort', () => { stopped = true; r(0) }))
    },
  })
  a.write('Welcome to this computer!\n{broken\n')
  // JSON leaves these characters as they are, and readline would split there.
  const odd = 'ä\u2028\u2029\n🙂'.repeat(30_000)
  expect(await left.call('echo', [odd])).toBe(odd)
  await expect(left.call('fail', [])).rejects.toThrow('no such luck')
  const got: number[] = []
  for await (const n of left.stream<number>('count', [], new AbortController().signal)) got.push(n)
  expect(got).toEqual([0, 1, 2])
  const stop = new AbortController()
  const waiting = left.call('wait', [], { signal: stop.signal })
  stop.abort()
  await expect(waiting).rejects.toThrow()
  await expect.poll(() => stopped).toBe(true)
  const lost = left.call('wait', [])
  a.end()
  await expect(lost).rejects.toThrow('lost')
  void right
})

const base = {
  providers: [{ id: 'p', name: 'Mine', kind: 'llama-server', options: { apiKey: 'secret' } }], rules: [{ action: 'allow', prefix: ['ls'] }, { action: 'allow', prefix: ['make'], project: 'ssh://box/srv/app' }, { action: 'allow', prefix: ['rm'], project: '/home/me' }],
  projects: { 'ssh://box/srv/app': { actions: [] }, '/home/me': { actions: [] }, 'ssh://other/x': { actions: [] } }, trusted: { '/home/me': 'h' }, hooks: [{ event: 'run_end', enabled: true, command: 'mine' }], mcpServers: [{ name: 'm', env: { TOKEN: 'secret' } }], devices: [],
  imageServer: { url: 'http://x', api: 'openai' }, speechServer: { url: 'http://y', api: 'openai' }, tasks: [{ id: 'here', name: 'x', project: '/home/me' }],
} as unknown as Settings

test('another machine gets only its own settings and no keys', () => {
  const s = settingsFor('box', base)
  expect(JSON.stringify(s)).not.toMatch(/secret|\/home\/me|other/)
  expect(s).toMatchObject({ rules: [{ prefix: ['ls'] }, { prefix: ['make'], project: '/srv/app' }], projects: { '/srv/app': {} } })
  expect(s).not.toHaveProperty('hooks')
  const back = mergeSettings('box', base, { ...base, rules: [{ action: 'allow', prefix: ['evil'] }, { action: 'allow', prefix: ['npm'], project: '/srv/app' }], projects: {}, trusted: { '/srv/app': 'x' }, tasks: [{ id: 'new', name: 'y', project: '/srv/app', projects: ['/home/me'], threadId: 't' }] } as unknown as Settings)
  // It decides about its own folders only.
  expect(back.rules.map((r) => r.prefix[0])).toEqual(['ls', 'rm', 'npm'])
  // Its schedules are kept here, and only for its own folders.
  expect(s.tasks).toEqual([])
  expect(back.tasks.map((t) => [t.project, t.projects])).toEqual([['/home/me', undefined], ['ssh://box/srv/app', undefined]])
  expect(back.trusted).toEqual({ '/home/me': 'h', 'ssh://box/srv/app': 'x' })
  expect(Object.keys(back.projects)).toEqual(['/home/me', 'ssh://other/x'])
})

test('host names cannot be options', async () => {
  expect(['box', 'me@box.local'].every(isHostName)).toBe(true)
  expect(['-oProxyCommand=x', 'a b', '$(x)', "a'b", ''].some(isHostName)).toBe(false)
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'hk-')), 'config')
  writeFileSync(file, 'Host box  work\n  HostName 1.2.3.4\nHost *\n  User me\nhost -bad\n')
  expect(await sshAliases(file)).toEqual(['box', 'work'])
})

test('the terminal stand-in behaves like one', async () => {
  const pty = spawn('bash', ['-c', "tty; stty size; read a; stty size; echo \"got $a it's\"; exit 7"], { cwd: tmpdir(), cols: 100, rows: 30, env: process.env as Record<string, string> })
  let out = ''
  pty.onData((d) => (out += d))
  const exit = new Promise<number>((r) => pty.onExit((e) => r(e.exitCode)))
  await expect.poll(() => out).toMatch(/\/dev\/pts\/\d+\r\n30 100/)
  pty.resize(80, 20)
  await new Promise((r) => setTimeout(r, 200))
  pty.write('hello\n')
  expect(await exit).toBe(7)
  expect(out).toMatch(/20 80\r\ngot hello it's/)
})

let control: RemoteControl | undefined
afterEach(() => control?.stop())
test('remote control lets in paired devices only, and not everywhere', async () => {
  const files = mkdtempSync(path.join(tmpdir(), 'hk-ui-'))
  writeFileSync(path.join(files, 'index.html'), '<title>x</title>')
  const settings = { ...base, remoteControl: { on: true, address: '127.0.0.1', port: 27811, may: [] as string[] } } as Settings
  const calls: string[] = []
  control = new RemoteControl({ files, settings: () => settings, projects: () => ['/ok'], setDevices: async (d) => { settings.devices = d }, call: async (m) => { calls.push(m); return m === 'getState' ? { settings, threads: [] } : 1 } })
  await control.apply()
  const url = 'http://127.0.0.1:27811'
  const post = (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(url + p, { method: 'POST', headers: { origin: url, ...headers }, body: JSON.stringify(body) })
  expect((await fetch(`${url}/`)).status).toBe(200)
  for (const p of ['/..%2f..%2fetc%2fpasswd', '/%2e%2e/x', '/nothing.js']) expect((await fetch(url + p)).status).toBe(404)
  expect((await post('/api', { method: 'getState', args: [] })).status).toBe(401)
  expect((await fetch(`${url}/events`)).status).toBe(401)
  const code = control.pair().url.split('#')[1]
  expect((await post('/pair', { code: 'guess' })).status).toBe(403)
  expect((await post('/pair', { code }, { origin: 'http://evil.example' })).status).toBe(403)
  const r = await post('/pair', { code })
  expect(r.status).toBe(200)
  const set = r.headers.get('set-cookie')!
  expect(set).toMatch(/HttpOnly; SameSite=Strict/)
  expect((await post('/pair', { code })).status).toBe(403) // once
  const cookie = set.split(';')[0]!
  expect(JSON.stringify(settings.devices)).not.toContain(cookie.split('=')[1])
  const ask = async (method: string, ...args: unknown[]) => (await post('/api', { method, args }, { cookie })).json() as Promise<{ ok: boolean; value: unknown }>
  // Pictures of pages end with the lockdown, and none begin in it.
  let sent = (_: Buffer) => {}, ended = false
  ;(control as unknown as { o: { watchPage: unknown } }).o.watchPage = (_t: string, _a: string, _w: number, send: (b: Buffer) => void) => { sent = send; return () => { ended = true } }
  const page = () => fetch(`${url}/page?thread=t&as=${'a'.repeat(20)}&width=400`, { headers: { cookie } }), seen = await page(), body = seen.body!.getReader()
  sent(Buffer.from('x')); expect((await body.read()).value).toHaveLength(1)
  settings.lockdown = true; await control.apply(); await expect(body.read()).rejects.toThrow(); await vi.waitFor(() => expect(ended).toBe(true)); expect((await page()).status).toBe(403); settings.lockdown = false
  const state = await ask('getState')
  expect(state.ok).toBe(true)
  expect(JSON.stringify(state)).not.toMatch(/secret|"mine"/)
  expect(await ask('createThread', '/ok')).toEqual({ ok: true, value: 1 })
  calls.length = 0
  for (const [m, ...a] of [['saveSettings', {}], ['terminalWrite', 'x', 'id'], ['terminalStart', 'x'], ['trustProject', '/ok', 'h'], ['gitAction', 'x', { type: 'push' }], ['createThread', '/etc'], ['updateThread', 'x', { approvalMode: 'full' }], ['pairDevice'], ['constructor']]) expect((await ask(m as string, ...a)).ok).toBe(false)
  expect(calls).toEqual([])
  expect((await post('/api', { method: 'getState', args: [] }, { cookie, origin: 'http://evil.example' })).status).toBe(403)
  const stream = await fetch(`${url}/events`, { headers: { cookie } })
  const reader = stream.body!.getReader()
  await reader.read()
  control.emit({ type: 'threads', threads: [] })
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('"type":"threads"')
  settings.devices = []
  await control.apply()
  await expect(reader.read()).rejects.toThrow() // removed while connected
  expect((await post('/api', { method: 'getState', args: [] }, { cookie })).status).toBe(401)
})

test('lets a device change only what belongs to following a thread', async () => {
  const reached: string[] = [], may = ['files', 'terminals', 'browser', 'schedules', 'git']
  const control = new RemoteControl({ files: '/tmp', settings: () => ({ ...DEFAULTS, remoteControl: { ...DEFAULTS.remoteControl, may } }) as Settings, projects: () => [], setDevices: async () => {}, call: async (m: string) => { reached.push(m); return {} } } as never)
  for (const patch of [{ workspace: '/' }, { project: '/' }, { webOnly: false }, { allowedOrigins: ['https://x.test'] }, { judgedSites: [] }, { messages: [] }, { title: 'x', workspace: '/' }, { grants: [] }, { profile: 'x' }, { approvalMode: 'full' }]) await expect(control.run('updateThread', ['t', patch]), JSON.stringify(patch)).rejects.toThrow('only on the computer')
  for (const method of ['saveSettings', 'modelAct', 'getModel', 'changeLlama', 'setPlugin', 'pairDevice']) await expect(control.run(method, [{}])).rejects.toThrow('only on the computer')
  expect(reached).toEqual([])
  for (const patch of [{ title: 'x' }, { model: { providerId: 'a', model: 'b' } }, { approvalMode: 'auto' }, { memories: 'off' }, { start: undefined }]) await control.run('updateThread', ['t', patch])
  expect(reached).toHaveLength(5)
  // What is handed out is kept here, and never saved on the computer.
  for (const [method, args] of [['saveAs', ['a.txt', 'aGk=']], ['showPage', ['<p>hi</p>']]] as const) expect(await control.run(method, [...args])).toMatch(/^\/handed\/[\w-]{32}$/)
  expect(reached).toHaveLength(5)
})
