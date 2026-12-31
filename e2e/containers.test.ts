import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, choose } from './harness'

const podman = (...args: string[]) => execFileSync('podman', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
const ready = (() => { try { podman('image', 'exists', 'docker.io/library/debian:stable-slim'); return true } catch { return false } })()
let a: App, model: FakeModel, base: string
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start(); mkdirSync(path.join(homedir(), '.cache', 'hk-live'), { recursive: true }); base = mkdtempSync(path.join(homedir(), '.cache', 'hk-live', 'e2e-')) })
afterEach(async (t) => {
  if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/tour/fail-containers.png' }).catch(() => {})
  await a?.close(); model.stop()
  for (const n of podman('ps', '-a', '--filter', `label=zeroth.folder=${base}/Shop Front`, '--format', '{{.Names}}').split('\n').filter(Boolean)) podman('rm', '-f', '-t', '0', n)
  rmSync(base, { recursive: true, force: true })
})

it.skipIf(!ready)('makes a project with a container of its own, and works in it', async () => {
  a = await launch({ ...model.settings(), defaultMode: 'auto', projectsFolder: base })
  const { page } = a, results = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)
  page.setDefaultTimeout(8000)
  await newThread(page)
  await page.getByRole('button', { name: 'Create project' }).click()
  const dialog = page.getByRole('dialog', { name: 'Create project' })
  await dialog.getByLabel('Name').fill('Shop Front')
  await dialog.getByText(`${base}/Shop Front`).waitFor()
  await dialog.getByText('Where commands run').click()
  await dialog.getByLabel('Commands run').selectOption('keeps')
  await dialog.getByLabel('Made from').fill('debian:stable-slim'); await dialog.getByLabel('Made from').press('Tab')
  snap('new-project-with-a-container')
  await dialog.getByRole('button', { name: 'Create project' }).click()
  const tag = page.getByRole('button', { name: 'Container', exact: true })
  await expect.poll(() => tag.getAttribute('title'), { timeout: 60_000 }).toContain('Running'); expect(existsSync(`${base}/Shop Front`)).toBe(true)

  // The agent installs something, uses it later, and cannot see this computer.
  model.script = [
    [{ tool: 'shell', args: { command: 'id -u; echo "#!/bin/sh\necho installed" > /usr/local/bin/tool; chmod +x /usr/local/bin/tool; echo hi > made.txt' } }],
    [{ tool: 'shell', args: { command: `tool; ls ${homedir()}; cat /etc/os-release | head -1` } }],
    [{ tool: 'terminal_start', args: { command: 'while :; do echo tick; sleep 1; done', name: 'Ticker' } }],
    'Installed.',
  ]
  await send(page, 'Set it up'); await waitIdle(page, 40_000)
  const said = results()
  expect(said[0]).toMatch(/^0\n/); expect(said[0]).toContain('in the container (debian:stable-slim); network open'); expect(said[1]).toMatch(/installed\n[\s\S]*Debian/); expect(said[2]).toMatch(/tick/)
  expect(readFileSync(`${base}/Shop Front/made.txt`, 'utf8')).toBe('hi\n')
  expect(JSON.stringify(model.requests.at(-1).messages[0])).toContain('Container: commands run in a Linux container')

  const deny = async () => { await page.getByRole('button', { name: 'Deny…' }).click(); await page.locator('.approval').getByRole('button', { name: 'Deny', exact: true }).click() }
  // Even with full access, leaving the container asks.
  await page.getByRole('button', { name: 'Permissions' }).click(); await page.getByRole('menuitem', { name: /Full access/ }).or(page.getByRole('menuitemradio', { name: /Full access/ })).first().click(); await expect.poll(() => page.getByRole('button', { name: 'Permissions' }).innerText()).toContain('Full access')
  model.script = [[{ tool: 'shell', args: { command: 'tool' } }], [{ tool: 'shell', args: { command: `touch ${base}/escaped`, unsandboxed: true, reason: 'I want out' } }], [{ tool: 'write_file', args: { path: `${base}/written`, content: 'x' } }], 'Stayed inside.']
  await send(page, 'Now leave')
  await page.getByRole('heading', { name: 'Run command on this computer, outside the container' }).waitFor()
  snap('leaving-the-container-asks')
  await deny()
  await page.getByRole('heading', { name: /Edit outside the workspace/ }).waitFor(); await deny()
  await waitIdle(page); expect(existsSync(`${base}/escaped`) || existsSync(`${base}/written`)).toBe(false); expect(results().at(-3)).toContain('installed')

  await tag.click(); snap('container-menu')
  await page.getByRole('menuitem', { name: 'Open a terminal in it' }).click()
  await page.locator('.xterm').first().waitFor(); await page.locator('.xterm').first().click(); await page.keyboard.type('hostname; tool\n')
  await expect.poll(async () => (await page.locator('.xterm-rows').first().innerText()).replace(/\u00a0/g, ' '), { timeout: 10_000 }).toMatch(/container\s[\s\S]*installed/)
  snap('terminal-in-the-container')

  await openSettings(page, 'Projects')
  await page.getByText('Setup of the container').scrollIntoViewIfNeeded(); snap('container-settings')
  page.on('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: 'Start afresh' }).click()
  await expect.poll(() => { try { return podman('exec', podman('ps', '--filter', `label=zeroth.folder=${base}/Shop Front`, '--format', '{{.Names}}'), 'sh', '-c', 'ls /usr/local/bin | wc -l') } catch { return '' } }, { timeout: 40_000 }).toBe('0')
  const name = podman('ps', '--filter', `label=zeroth.folder=${base}/Shop Front`, '--format', '{{.Names}}')
  await a.close()
  expect(podman('inspect', '--format', '{{.State.Running}}', name)).toBe('false')
}, 170_000)

it.skipIf(!ready)('opens the servers of a container made from a devcontainer.json in the browser', async () => {
  mkdirSync(`${base}/Shop Front/.devcontainer`, { recursive: true })
  // Pages of the first server ask the second, as most projects do.
  const answer = (port: number, body: string) => `(perl -MIO::Socket::INET -e '$s = IO::Socket::INET->new(Listen => 20, LocalAddr => "127.0.0.1", LocalPort => ${port}, ReuseAddr => 1) or die; while ($c = $s->accept) { if (fork) { close $c; next } while (<$c>) { last if /^\\r?$/ } print $c "HTTP/1.1 200 OK\\r\\ncontent-type: text/html\\r\\naccess-control-allow-origin: *\\r\\nconnection: close\\r\\n\\r\\n${body}"; exit }' >/dev/null 2>&1 &)`
  writeFileSync(`${base}/Shop Front/.devcontainer/devcontainer.json`, JSON.stringify({ image: 'debian:stable-slim', runArgs: ['--privileged'], containerEnv: { SHOP: 'open' }, postStartCommand: answer(4821, 'from the second') }))
  // The computer uses the port of the first server itself.
  const taken = createServer((_, r) => r.end('the computer')).listen(4820, '127.0.0.1')
  a = await launch({ ...model.settings(), defaultMode: 'auto' })
  const { page } = a; page.setDefaultTimeout(8000)
  try {
    await newThread(page)
    await page.getByRole('button', { name: 'Create project' }).click()
    const dialog = page.getByRole('dialog', { name: 'Create project' })
    await choose(a, `${base}/Shop Front`); await dialog.getByRole('button', { name: 'Add', exact: true }).click(); await dialog.getByText('Where commands run').click(); await page.waitForTimeout(700)
    await dialog.getByLabel('Commands run').selectOption('keeps')
    await expect.poll(() => dialog.getByLabel('Made from').inputValue()).toBe('./.devcontainer/devcontainer.json')
    await dialog.getByText('Not taken over').waitFor(); expect(await dialog.innerText()).toContain('runArgs'); snap('container-from-the-project')
    await dialog.getByRole('button', { name: 'Create project' }).click()
    const tag = page.getByRole('button', { name: 'Container', exact: true })
    await expect.poll(() => tag.innerText(), { timeout: 40_000 }).toBe('devcontainer.json')
    model.script = [
      [{ tool: 'shell', args: { command: `echo "$SHOP"; ${answer(4820, `<h1>The shop</h1><p id=x></p><script>fetch(\\"http://localhost:4821/\\").then(function(r){return r.text()}).then(function(t){x.textContent=t})</script>`)}; for i in $(seq 100); do grep -q ":12D4 .* 0A " /proc/net/tcp && break; sleep 0.1; done` } }],
      [{ tool: 'browser_open', args: { url: 'http://localhost:4820' } }], [{ tool: 'browser_read', args: {} }], [{ tool: 'web_read', args: { url: 'http://localhost:4821' } }], 'See http://localhost:4821/ too.',
    ]
    await send(page, 'Serve it'); await waitIdle(page, 40_000)
    const said = model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string)
    expect(said[0]).toContain('open'); expect(said[1]).toContain('The shop'); expect(said[2]).toContain('from the second'); expect(said[3]).toContain('from the second')
    await tag.hover(); await page.waitForTimeout(1200); await tag.click(); await page.getByRole('menuitem', { name: 'localhost:4820' }).waitFor(); snap('servers-of-the-container')
    await page.getByRole('menuitem', { name: 'localhost:4820' }).click()
    await expect.poll(() => a.app.evaluate(({ webContents }) => Promise.all(webContents.getAllWebContents().filter((w) => /localhost:\d+/.test(w.getURL())).map((w) => w.executeJavaScript('document.body.innerText'))).then((x) => x.join('|'))), { timeout: 10_000 }).toMatch(/The shop\s+from the second.*The shop\s+from the second/s)
    snap('page-from-the-container')
  } finally { taken.close() }
}, 120_000)
