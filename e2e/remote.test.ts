import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPane } from './harness'

let a: App, model: FakeModel, temp: string, sshd: ChildProcess | undefined
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start(); temp = mkdtempSync(path.join(tmpdir(), 'hk-far-')) })
let far: import('playwright-core').Page | undefined
afterEach(async (t) => { if (t.task.result?.state === 'fail') await far?.screenshot({ path: '.artifacts/fail-phone.png' }).catch(() => {}); far = undefined; if (t.task.result?.state === 'fail') await a?.page.screenshot({ path: `.artifacts/fail-${t.task.name.slice(0, 8)}.png` }).catch(() => {}); await a?.close(); model.stop(); sshd?.kill(); sshd = undefined; rmSync(temp, { recursive: true, force: true }) })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })

/** A real SSH server that stands in for another machine, with a home folder of its own. */
function machine() {
  const f = (n: string) => path.join(temp, n)
  const home = f('home'), project = path.join(home, 'app')
  mkdirSync(project, { recursive: true })
  for (const k of ['host', 'me']) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', f(k)])
  writeFileSync(f('sshd'), `Port 2299\nListenAddress 127.0.0.1\nHostKey ${f('host')}\nAuthorizedKeysFile ${f('me.pub')}\nStrictModes no\nPidFile none\nUsePAM no\nSetEnv HOME=${home}\n`)
  writeFileSync(f('known'), `[127.0.0.1]:2299 ${readFileSync(f('host.pub'), 'utf8')}`)
  writeFileSync(f('config'), `Host farbox\n  HostName 127.0.0.1\n  Port 2299\n  IdentityFile ${f('me')}\n  IdentitiesOnly yes\n  UserKnownHostsFile ${f('known')}\n`)
  process.env.HK_SSH_CONFIG = f('config')
  process.env.PATH = `${path.resolve('e2e/fake-bin')}:${process.env.PATH}`
  sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', f('sshd')], { stdio: 'ignore' })
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project })
  writeFileSync(path.join(project, 'far.txt'), 'far away\n')
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('add', '-A'); git('commit', '-qm', 'x')
  return { home, project }
}

it('works on a project of another machine over SSH', async () => {
  const { home, project } = machine()
  rmSync(path.join(temp, 'known'))
  a = await launch({ ...model.settings(), defaultApprovalMode: 'ask', sshHosts: ['farbox', 'nowhere'] })
  const { page } = a
  await page.getByRole('dialog', { name: 'Connect to farbox' }).waitFor()
  snap('is-this-the-right-computer')
  await button('It is, connect').click()
  await page.getByText(/Could not connect to nowhere/).waitFor()
  await expect.poll(() => page.locator('.offline').count()).toBe(1)
  await newThread(page)
  await button('Computer').click()
  await page.getByRole('menuitemradio', { name: 'farbox' }).click()
  await page.getByRole('dialog', { name: 'Create project' }).getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByPlaceholder('/path/to/project').fill(project); await button('Use this folder').click()
  await page.getByText(/A git repository, on/).waitFor() // it sees the repository there
  snap('new-project-on-another-computer')
  await page.locator('.new-project').getByRole('button', { name: 'Create project' }).click()
  await page.locator('.start-strip').getByText('farbox').waitFor()
  model.script = [[{ tool: 'shell', args: { command: 'cat far.txt; echo "$HOME"; touch made.txt' } }], 'It is far away.']
  await send(page, 'look around')
  await button('Allow once').click()
  await waitIdle(page)
  await page.getByText('It is far away.').waitFor()
  expect(existsSync(path.join(project, 'made.txt'))).toBe(true)
  const seen = JSON.stringify(model.requests.at(-1).messages)
  expect(seen).toContain('far away')
  expect(seen).toContain(home)
  // Keys of the user stay here.
  expect(readFileSync(path.join(home, '.zeroth', 'settings.json'), 'utf8')).not.toContain(model.url)
  await openPane(page, 'Changes')
  await page.locator('.pane').getByText('made.txt').first().waitFor()
  await openPane(page, 'Terminal')
  await page.locator('.xterm').or(button(/New terminal|Open a terminal|\+/, false)).first().waitFor()
  snap('project-over-ssh')

  // The connection breaks while the agent works there, which goes on, and comes back by itself.
  model.script = [[{ tool: 'shell', args: { command: 'sleep 4; echo late > late.txt; echo finished-alone' } }], 'Survived.']
  await send(page, 'take your time')
  await button('Allow once').click()
  await page.waitForTimeout(1200)
  execFileSync('pkill', ['-f', '^/usr/bin/ssh .*farbox'])
  await page.locator('.offline', { hasText: 'farbox' }).waitFor()
  await page.getByText('Survived.').waitFor()
  await waitIdle(page)
  expect(existsSync(path.join(project, 'late.txt'))).toBe(true)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('finished-alone')
  // A server there is reached from here.
  model.script = ['See [the page](http://localhost:8093/far.txt).']
  const web = spawn('python3', ['-m', 'http.server', '8093', '--bind', '127.0.0.1'], { cwd: project, stdio: 'ignore' })
  try {
    await send(page, 'serve it'); await waitIdle(page)
    await page.getByRole('link', { name: 'the page' }).click()
    await page.getByRole('tab', { name: /localhost/ }).waitFor()
    await page.waitForTimeout(1500)
    snap('port-of-another-computer')
  } finally { web.kill() }
  model.script = ['Still here.']
  await send(page, 'and now?')
  await page.getByText('Still here.').waitFor()
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('look around')
})

it('takes a thread to another machine and back', async () => {
  const { project } = machine()
  a = await launch({ ...model.settings(), sshHosts: ['farbox'] })
  const { page } = a
  // This computer has a clone with work of its own.
  const git = (...args: string[]) => execFileSync('git', args, { cwd: a.workspace })
  rmSync(a.workspace, { recursive: true, force: true }); execFileSync('git', ['clone', '-q', project, a.workspace])
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T')
  await page.locator('.sidebar .host', { hasText: 'farbox' }).or(page.getByRole('button', { name: 'New thread' }).first()).first().waitFor()
  await newThread(page)
  model.script = [[{ tool: 'write_file', args: { path: 'plan.txt', content: 'remember the kestrel' } }], 'Written.']
  await send(page, 'write a plan')
  await waitIdle(page)
  const move = async (to: string, folder: string) => {
    await page.keyboard.press('Control+k')
    await page.getByRole('textbox', { name: 'Command' }).fill('another computer')
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Move thread' })
    await dialog.getByLabel('Computer').selectOption(to)
    await dialog.getByPlaceholder('/path/to/project').fill(folder)
    return dialog
  }
  const dialog = await move('farbox', '/nowhere')
  await dialog.getByRole('button', { name: 'Move' }).click()
  await dialog.getByText('There is no folder /nowhere on that computer.').waitFor()
  await dialog.getByPlaceholder('/path/to/project').fill(project)
  snap('move-thread')
  await dialog.getByRole('button', { name: 'Move' }).click()
  await page.getByText('The thread goes on here.').waitFor()
  model.script = [[{ tool: 'shell', args: { command: 'cat plan.txt; echo "$HOME"; echo more >> plan.txt' } }], 'Read it there.']
  await send(page, 'read the plan')
  await page.getByText('Read it there.').waitFor()
  await waitIdle(page)
  const seen = JSON.stringify(model.requests.at(-1).messages)
  expect(seen).toContain('write a plan')
  expect(seen).toContain('remember the kestrel')
  expect(seen).toContain(path.join(temp, 'home'))
  expect(existsSync(path.join(project, 'plan.txt'))).toBe(false)
  snap('moved-to-farbox')
  const back = await move('', a.workspace)
  await back.getByRole('button', { name: 'Move' }).click()
  await back.waitFor({ state: 'detached' })
  model.script = [[{ tool: 'shell', args: { command: 'cat plan.txt' } }], 'Back home.']
  await send(page, 'and here?')
  await page.getByText('Back home.').waitFor()
  expect(JSON.stringify(model.requests.at(-1).messages.at(-1))).toContain('kestrelmore')
})

it('moves by itself when the agent does it, and goes on there when moved at work', async () => {
  const { home, project } = machine()
  a = await launch({ ...model.settings(), sshHosts: ['farbox'] })
  const { page } = a
  rmSync(a.workspace, { recursive: true, force: true }); execFileSync('git', ['clone', '-q', project, a.workspace])
  await expect.poll(async () => (await page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.hosts))[0]?.status, { timeout: 20_000 }).toBe('on')
  await page.evaluate(async (p) => { const h = (window as any).zeroth, s = (await h.invoke('getState', [])).value.settings; await h.invoke('saveSettings', [{ ...s, recentWorkspaces: [...s.recentWorkspaces, p] }]) }, `ssh://farbox${project}`)
  await newThread(page)
  model.script = [[{ tool: 'manage_threads', args: { action: 'places' } }], [{ tool: 'manage_threads', args: { action: 'move', id: 'this', to: 'farbox' } }], 'I go there now.']
  await send(page, 'go to the other computer')
  await button('Allow once').click()
  await page.locator('.sidebar .project, .sidebar').getByText('farbox').first().waitFor()
  await expect.poll(async () => page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.threads.filter((t: any) => !t.archived).map((t: any) => t.project)), { timeout: 20_000 }).toEqual([`ssh://farbox${project}`])
  // The window follows it. Now by hand, in the middle of a command.
  await page.getByText('Go on there.').waitFor()
  await waitIdle(page)
  model.script = [[{ tool: 'shell', args: { command: 'echo half > half.txt; sleep 30' } }], [{ tool: 'shell', args: { command: 'cat half.txt; echo "home is $HOME"' } }], 'Went on here.']
  await send(page, 'work long')
  await page.waitForTimeout(3000)
  await page.keyboard.press('Control+k')
  await page.getByRole('textbox', { name: 'Command' }).fill('another computer')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Move thread' })
  await dialog.getByLabel('Computer').selectOption('')
  await dialog.getByPlaceholder('/path/to/project').fill(a.workspace)
  await dialog.getByRole('button', { name: 'Move' }).click()
  await page.getByText('Went on here.').waitFor()
  const seen = JSON.stringify(model.requests.at(-1).messages)
  expect(seen).toContain('You were moved to another computer'); expect(seen).toContain('half\\nhome is'); expect(seen).not.toContain(`home is ${home}`)
})

it('is used from a phone after pairing', async () => {
  // A port of its own: the usual one is taken while somebody tries the app next to the tests.
  a = await launch({ ...model.settings(), defaultApprovalMode: 'ask', remoteControl: { on: false, anywhere: false, address: '127.0.0.1', port: 27879, https: false, cert: '', key: '', may: [] } })
  const { page } = a
  await newThread(page)
  model.script = ['Hello.']
  await send(page, 'first words'); await waitIdle(page)
  await openSettings(page, 'Connections')
  await page.getByRole('switch', { name: 'Remote control' }).check()
  await page.getByRole('switch', { name: /^Encrypted/ }).check()
  await page.getByRole('switch', { name: 'Terminals' }).check()
  await page.getByRole('switch', { name: 'Files and folders' }).check()
  await button('Pair a device').click()
  const link = await page.locator('.pair code').innerText()
  snap('pair-a-device')
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium' })
  try {
    const phone = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage()
    far = phone; phone.on('pageerror', (e) => process.stderr.write('phone: ' + e.message)); phone.on('console', (m) => m.type() === 'error' && process.stderr.write('phone: ' + m.text()))
    await phone.goto(new URL('/', link).href)
    await phone.getByText('This device is not paired.').waitFor()
    await phone.goto(link)
    await phone.reload()
    await phone.getByRole('button', { name: 'Pair this device' }).click()
    await page.getByText(/Paired \d/).waitFor()
    await closeSettings(page)
    await phone.locator('.thread .open').first().click()
    model.script = [[{ tool: 'shell', args: { command: 'touch from-phone.txt' } }], 'All done.']
    await phone.getByRole('textbox', { name: /Message/ }).fill('make a file')
    await phone.getByRole('button', { name: /^Send/ }).click()
    // Asked in both places, answered on the phone.
    await page.locator('.approval').waitFor()
    await phone.locator('.approval').waitFor()
    await phone.screenshot({ path: '.artifacts/phone-approval.png' })
    await phone.locator('.approval').getByRole('button').first().click()
    await phone.getByText('All done.').waitFor()
    await page.getByText('All done.').waitFor()
    await expect.poll(() => page.locator('.approval').count()).toBe(0)
    expect(existsSync(path.join(a.workspace, 'from-phone.txt'))).toBe(true)
    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await phone.screenshot({ path: '.artifacts/phone-done.png' })
    // The same from the side panel of the user's own browser.
    await page.keyboard.press('Escape')
    await openSettings(page, 'Connections')
    await page.getByRole('switch', { name: /^Encrypted/ }).uncheck()
    await page.waitForTimeout(800)
    await button('Pair a device').click()
    const second = await page.locator('.pair code').innerText(), dir = path.resolve('out/browser-extension')
    const own = await chromium.launchPersistentContext(path.join(temp, 'chrome'), { executablePath: '/usr/bin/chromium', headless: false, args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`] })
    try {
      const id = new URL((own.serviceWorkers()[0] ?? await own.waitForEvent('serviceworker')).url()).host, panel = await own.newPage()
      far = panel
      await panel.setViewportSize({ width: 420, height: 800 })
      await panel.goto(`chrome-extension://${id}/panel.html`)
      await panel.getByRole('textbox', { name: 'Pairing link' }).fill(second)
      await panel.getByRole('button', { name: 'Connect' }).click()
      await panel.locator('.thread .open').first().click()
      await panel.getByText('All done.').waitFor()
      await panel.evaluate(() => (globalThis as any).chrome.storage.session.set({ shared: { name: 'Selected on a page', text: 'the osprey', at: 1 } }))
      await panel.getByText('Selected on a page').waitFor()
      await panel.screenshot({ path: '.artifacts/extension-panel.png' })
    } finally { await far?.screenshot({ path: '.artifacts/extension-panel.png' }).catch(() => {}); await own.close() }
    await page.locator('.setting', { hasText: 'Android' }).getByRole('button', { name: 'Remove' }).or(button('Remove').first()).first().click()
  } catch (e) { await far?.screenshot({ path: '.artifacts/fail-phone.png' }).catch(() => {}); throw e } finally { await browser.close() }
})

it('uses a model server of another computer over SSH', async () => {
  machine()
  a = await launch({ ...model.settings(), sshHosts: ['farbox', 'nowhere'] })
  const { page } = a, form = page.locator('.by-address')
  page.setDefaultTimeout(8000)
  await openSettings(page, 'Model providers')
  await form.getByRole('combobox').selectOption('nowhere'); await form.getByRole('button', { name: 'Add' }).click(); await form.getByRole('status').waitFor()
  await page.screenshot({ path: '.artifacts/tour/far-wrong.png' })
  await form.getByRole('combobox').selectOption('farbox'); await form.getByLabel('Address of the server').fill(new URL(model.url).port); await form.getByRole('button', { name: 'Add' }).click()
  await page.getByText(/^farbox: /).waitFor(); await page.screenshot({ path: '.artifacts/tour/far-model.png' })
  await closeSettings(page); await newThread(page)
  const { settings } = await page.evaluate(async () => { const r = await (window as any).zeroth.invoke('getState', []); return r.value }) as { settings: { providers: { id: string; via?: string }[] } }
  const added = settings.providers.at(-1)!
  expect(added.via).toBe('farbox')
  await page.evaluate(async ({ id, name }) => { const z = (window as any).zeroth, r = (await z.invoke('getState', [])).value; await z.invoke('updateThread', [r.threads[0].id, { model: { providerId: id, model: name } }]) }, { id: added.id, name: model.name })
  model.script = ['From afar.']; await send(page, 'Hello'); await page.getByText('From afar.').waitFor()
})
