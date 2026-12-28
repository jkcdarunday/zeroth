import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { createServer as createSecure } from 'node:https'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(async () => { await startDisplay(); model = new FakeModel(); await model.start() })
afterAll(async () => { await a?.close(); model.stop(); stopDisplay() })

it('keeps a history of the computer, and reports to a collector', async () => {
  a = await launch({ ...model.settings(), telemetry: { url: process.env.OTEL ?? '', content: false }, history: { on: true, days: 7, exclude: [], pictures: true, sumUp: false } })
  const { page } = a, env = { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' }, wm = spawn('openbox', [], { env, stdio: 'ignore' })
  model.script = [[{ tool: 'shell', args: { command: 'echo measured' } }], 'Measured.']
  await send(page, 'measure')
  await waitIdle(page)
  const other = spawn('xterm', ['-T', 'Kestrel notes', '-geometry', '60x10+950+600'], { env, stdio: 'ignore' })
  // Nothing is noted while nobody is there, and a screen that was open before counts from its last movement.
  execFileSync('xdotool', ['mousemove', '40', '40', 'mousemove', '60', '60'], { env })
  await page.waitForTimeout(24_000)
  other.kill(); wm.kill()
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Computer history' }).click()
  await page.waitForTimeout(1500)
  snap('computer-history')
  expect(await page.evaluate(async () => (await (window as any).zeroth.invoke('computerHistory', [])).value.entries.length)).toBeGreaterThan(0)
}, 90_000)

it('finds, checks and downloads a newer version', async () => {
  await a?.close()
  // The desktop would open the folder in a browser, which outlives the test.
  const bin = mkdtempSync(path.join(tmpdir(), 'hk-open-')), before = process.env.PATH
  writeFileSync(path.join(bin, 'xdg-open'), `#!/bin/sh\necho "$PWD $1" >> ${bin}/opened\n`, { mode: 0o755 }); process.env.PATH = `${bin}:${before}`
  const body = Buffer.from('a package'), sha256 = createHash('sha256').update(body).digest('hex'), names = ['deb', 'rpm', 'pacman', 'appimage']
  let sum = 'f'.repeat(64)
  const server = createServer((q, r) => r.end(q.url === '/latest.json' ? JSON.stringify({ version: '9.1.0', notes: 'Herons are faster.', files: Object.fromEntries(names.map((k) => [`linux-x64-${k}`, { name: 'zeroth-9.bin', sha256: sum, size: body.length }])) }) : body))
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  a = await launch({ ...model.settings(), updates: { url: `http://127.0.0.1:${(server.address() as { port: number }).port}` } })
  const { page } = a, file = path.join(a.data, 'updates/zeroth-9.bin')
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('button', { name: 'Look now' }).click()
  await page.getByText('Herons are faster.').waitFor()
  await page.getByRole('button', { name: /^Download and open/ }).scrollIntoViewIfNeeded()
  snap('update')
  await page.getByRole('button', { name: /^Download and open/ }).click()
  await page.getByText('not the one that was announced').waitFor()
  expect(existsSync(file)).toBe(false)
  sum = sha256
  await page.getByRole('button', { name: 'Look now' }).click()
  await page.getByRole('button', { name: /^Download and open/ }).click()
  await page.getByText('The package was opened').waitFor()
  // The desktop opens it in its own time.
  await expect.poll(() => (existsSync(path.join(bin, 'opened')) ? readFileSync(path.join(bin, 'opened'), 'utf8') : ''), { timeout: 10_000 }).toContain(a.data)
  expect(readFileSync(file, 'utf8')).toBe('a package')
  server.close(); process.env.PATH = before
}, 60_000)

it('reaches its model through a proxy, with a certificate of the company', async () => {
  await a?.close()
  // A server that only the proxy can find, with a certificate that only the user's file vouches for.
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-ca-')), run = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' })
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Heron CA')
  run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'k.pem', '-out', 'r.pem', '-subj', '/CN=models.heron.example')
  writeFileSync(path.join(dir, 'x'), 'subjectAltName=DNS:models.heron.example\n')
  run('x509', '-req', '-in', 'r.pem', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'c.pem', '-days', '2', '-extfile', 'x')
  const inner = new URL(model.url), secure = createSecure({ key: readFileSync(path.join(dir, 'k.pem')), cert: readFileSync(path.join(dir, 'c.pem')) }, (q, r) => { q.pipe(request({ host: inner.hostname, port: inner.port, path: q.url, method: q.method, headers: q.headers }, (x) => { r.writeHead(x.statusCode!, x.headers); x.pipe(r) })) })
  await new Promise<void>((ok) => secure.listen(0, '127.0.0.1', ok))
  const asked: string[] = [], proxy = createServer((_, r) => { r.statusCode = 400; r.end() }).on('connect', (q, socket) => { asked.push(q.url!); const s = connect((secure.address() as { port: number }).port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); s.pipe(socket).pipe(s) }); s.on('error', () => socket.destroy()); socket.on('error', () => s.destroy()) })
  await new Promise<void>((ok) => proxy.listen(0, '127.0.0.1', ok))
  const s = model.settings()
  s.providers[0]!.options.baseUrl = 'https://models.heron.example'
  a = await launch({ ...s, proxy: `http://127.0.0.1:${(proxy.address() as { port: number }).port}`, certificates: path.join(dir, 'ca.pem') })
  model.script = ['Through the proxy.']
  await send(a.page, 'hello')
  await a.page.getByText('Through the proxy.').waitFor({ timeout: 20_000 })
  expect(asked).toContain('models.heron.example:443')
  secure.closeAllConnections(); secure.close(); proxy.close()
}, 60_000)

it.skipIf(!process.env.LIVE_FETCH)('fetches Node.js and Python for the agent', async () => {
  await a?.close()
  process.env.XDG_CACHE_HOME = mkdtempSync(path.resolve('.artifacts/cache-')) // not in /tmp, which the sandbox hides
  a = await launch(model.settings())
  await a.page.evaluate(async () => { const r = await (window as any).zeroth.invoke('changeHelpers', ['install']); if (!r.ok) throw new Error(r.error) })
  const bin = path.join(process.env.XDG_CACHE_HOME, 'zeroth/tools')
  model.script = [[{ tool: 'shell', args: { command: `${bin}/node/bin/node -e "console.log(6*7)"; ${bin}/node/bin/npm --version; ${bin}/python/bin/python3 -c "import ssl; print(6*8)"; echo $PATH` } }], 'Both work.']
  await send(a.page, 'try them'); await waitIdle(a.page)
  const said = JSON.stringify(model.requests.at(-1).messages.at(-1)); console.log(said)
  expect(said).toContain('42'); expect(said).toContain('48'); expect(said).toContain(`${bin}/python/bin`)
}, 400_000)

it.skipIf(!process.env.LIVE_LLAMA)('describes how the user writes', async () => {
  await a?.close()
  a = await launch({ ...model.settings(), providers: [...model.settings().providers, { id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: process.env.LIVE_LLAMA } }] })
  const said = ['hey, quick one: can you check why the login page is so slow? no rush at all, whenever you get to it', 'cool, thanks! lets keep the old cache for now, dont wanna break stuff right before the weekend', 'hm not sure about that name.. maybe call it kestrel? short names ftw, long ones are a pain to type',
    'nice!! ship it :) and maybe drop a line in the readme so ppl know about the new flag', 'btw the tests were kinda flaky yesterday, could you have a look? no biggie if its just my laptop', 'ok so.. i think we should split this in two, one for the ui and one for the api. wdyt?']
  model.script = said.map(() => 'Ok.')
  for (const text of said) { await send(a.page, text); await waitIdle(a.page) }
  const model2 = (await (await fetch(`${process.env.LIVE_LLAMA}/v1/models`)).json()).data[0].id
  await a.page.evaluate(async (m) => { const h = (window as any).zeroth, s = (await h.invoke('getState', [])).value.settings; await h.invoke('saveSettings', [{ ...s, defaultModel: { providerId: 'llama', model: m } }]) }, model2)
  const r = await a.page.evaluate(() => (window as any).zeroth.invoke('describeWriting', [])); console.log(JSON.stringify(r))
  expect(r.ok).toBe(true); expect(r.value.length).toBeGreaterThan(40)
}, 400_000)

// ntfy and Mailpit in containers: NTFY=http://zeroth-ntfy MAIL=zeroth-mail MAIL_CERT=<its certificate>.
it.skipIf(!process.env.NTFY || !process.env.MAIL)('tells a phone and a mailbox when something is finished', async () => {
  await a?.close()
  const about = ['questions', 'approvals', 'finished']
  a = await launch({ ...model.settings(), certificates: path.resolve(process.env.MAIL_CERT!), channels: [
    { id: 'n', kind: 'push', on: true, about, options: { url: `${process.env.NTFY}/kestrel` } },
    { id: 'm', kind: 'mail', on: true, about, options: { host: process.env.MAIL, port: '1025', user: 'me', password: 'x', from: 'zeroth@example.com', to: 'me@example.com' } }] })
  for (const id of ['n', 'm']) expect(await a.page.evaluate((c) => (window as any).zeroth.invoke('testChannel', [c]), id)).toMatchObject({ ok: true })
  model.script = ['Der Käfig für den Turmfalken ist gebaut.']
  await send(a.page, 'build the cage'); await waitIdle(a.page); await a.page.waitForTimeout(2500)
  const pushed = await (await fetch(`${process.env.NTFY}/kestrel/json?poll=1`)).text(), list = await (await fetch(`http://${process.env.MAIL}:8025/api/v1/messages`)).json() as { messages: { ID: string; Subject: string }[] }
  const last = await (await fetch(`http://${process.env.MAIL}:8025/api/v1/message/${list.messages[0]!.ID}`)).json() as { Text: string }
  console.log(pushed, list.messages.map((m) => m.Subject), last.Text)
  expect(pushed).toContain('Käfig'); expect(last.Text).toContain('Käfig')
}, 60_000)
