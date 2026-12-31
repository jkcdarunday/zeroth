import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

// A real computer of another kind: HK_SSH_CONFIG names its ssh config, FAR_HOST the host in it, FAR_PROJECT a git repository there with far.txt.
const { FAR_HOST: host, FAR_PROJECT: project, FAR_SYSTEM: system = '' } = process.env
let a: App, model: FakeModel
beforeAll(async () => { await startDisplay(); model = new FakeModel(); await model.start() })
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/far.png' }) })
afterAll(async () => { await a?.close(); model.stop(); stopDisplay() })

it.skipIf(!host || !project)('works on a project of a computer of another kind', async () => {
  a = await launch({ ...model.settings(), sshHosts: [host] })
  const { page } = a, button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect.poll(async () => (await page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.hosts))[0]?.status, { timeout: 30_000 }).toBe('on')
  await newThread(page)
  await button('Computer').click()
  await page.getByRole('menuitemradio', { name: host }).click()
  // The other computer remembers what was opened before, and then does not ask.
  const strip = page.locator('.start-strip').getByText(host!), add = page.locator('.new-project').getByRole('button', { name: 'Add', exact: true })
  await strip.or(add).first().waitFor()
  if (await add.isVisible()) {
    await add.click(); await page.getByPlaceholder('/path/to/project').fill(project!); await button('Use this folder').click()
    await page.getByText(/A git repository, on/).waitFor()
    await page.locator('.new-project').getByRole('button', { name: 'Create project' }).click()
  }
  await page.locator('.start-strip').getByText(host!).waitFor()
  model.script = [[{ tool: 'shell', args: { command: 'uname; cat far.txt; echo x > inside.txt; echo x > ../outside.txt; ls ..' } }], [{ tool: 'write_file', args: { path: 'made.ts', content: 'export {}\n' } }], 'It is far away.']
  await send(page, 'look around')
  // Without a sandbox there, commands ask first.
  for (const until = Date.now() + 40_000; Date.now() < until && !(await page.getByText('It is far away.').isVisible()); await page.waitForTimeout(300)) await button('Allow once').click({ timeout: 300 }).catch(() => {})
  await waitIdle(page)
  const seen = JSON.stringify(model.requests.at(-1).messages)
  console.log(JSON.stringify(model.requests.at(-1).messages.filter((m: { role: string }) => m.role === 'tool')))
  expect(seen).toContain('far away'); expect(seen).toContain(system)
  await openPane(page, 'Terminal')
  await page.locator('.xterm').first().click()
  await page.keyboard.type('echo "$((40 + 2)) in $PWD"\n')
  await page.locator('.xterm-rows').getByText(`42 in ${project}`).first().waitFor()
  snap('far-terminal')
  await page.keyboard.type('exit 7\n')
  await page.getByText('ended with exit code 7').first().waitFor()
  await openPane(page, 'Changes')
  await page.getByText('made.ts').first().waitFor()
}, 120_000)
