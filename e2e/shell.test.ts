import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-shell.png' }); await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const item = (name: string | RegExp) => a.page.getByRole('menuitem', { name })

it('starts threads without a dialog and keeps them in order at the side', async () => {
  model = new FakeModel(); await model.start()
  a = await launch(model.settings(), { 'a.py': 'print("hi")\n', 'README.md': '# Demo\n\nA kestrel lives here.\n' })
  const { page } = a
  // The first start shows an empty thread at once, and the sidebar does not list it.
  await page.locator('.chat.fresh .greeting').waitFor()
  expect(await page.locator('.thread').count()).toBe(0)
  snap('shell-start')
  // What was typed goes along to another place.
  await page.getByRole('textbox', { name: 'Message' }).fill('Explain this folder')
  await page.locator('.start-strip').getByRole('button', { name: 'Project' }).click()
  snap('shell-project-menu')
  await page.getByRole('menuitemradio', { name: 'No project' }).click()
  await page.getByText('What do you want to know?').waitFor()
  await expect.poll(() => page.getByRole('textbox', { name: 'Message' }).inputValue()).toBe('Explain this folder')
  await page.locator('.greeting').waitFor()
  await page.locator('.project-row').first().hover()
  await button(/^New thread in /, false).click()
  await page.getByText('What should we do in').waitFor()
  model.script = ['This is a **plain** answer with `code`.\n\n```python\nprint("hi")\n```\n\n- one\n- two']
  await send(page, 'Explain this folder'); await waitIdle(page)
  await expect.poll(() => page.locator('.project .thread').count()).toBe(1)
  snap('shell-thread')

  // The menu of a row works with letters.
  await page.locator('.thread').hover()
  await button('Actions for Explain this folder').click()
  snap('shell-thread-menu')
  await page.keyboard.press('r')
  await page.getByRole('textbox', { name: 'Thread name' }).fill('Folder tour')
  await page.keyboard.press('Enter')
  await page.locator('.heading strong').getByText('Folder tour').waitFor()
  await button('Actions for this thread').click()
  await item(/^Pin/).click()
  await page.locator('.sidebar h2').getByText('Pinned').waitFor()

  // Activity, the way the sidebar is arranged, and the search box.
  await button('Activity').click()
  await page.getByText('Priority').waitFor()
  await button('Activity').click()
  await button('More places').click()
  await item('Customize the sidebar').click()
  await page.getByRole('checkbox', { name: 'Scheduled' }).click()
  snap('shell-customize')
  await button('Done').click()
  await button('Scheduled').waitFor()
  await page.locator('.sidebar').getByRole('button', { name: 'Search', exact: true }).click()
  snap('shell-search')
  await page.getByRole('textbox', { name: 'Command' }).fill('kestrel')
  await page.getByRole('option', { name: /A kestrel lives here/ }).waitFor()
  await page.getByRole('tab', { name: 'Files' }).click()
  await page.getByRole('textbox', { name: 'Command' }).fill('a.p')
  await page.getByRole('option', { name: /a\.py/ }).click()
  await page.locator('.pane .lines').getByText('print("hi")').waitFor()
  snap('shell-file')
})

it('gives each thing its own tab in the side panel, side chats included', async () => {
  model = new FakeModel(); await model.start()
  a = await launch(model.settings(), { 'a.py': 'print("hi")\n', 'b.txt': 'two\n' })
  const { page } = a
  const tabs = () => page.locator('.pane-tabs [role=tab]').allTextContents()
  await newThread(page)
  model.script = ['The password is heron.']
  await send(page, 'tell me'); await waitIdle(page)
  await button('Show the side panel').click()
  snap('shell-new-tab')
  await page.getByRole('textbox', { name: 'Search files or enter a URL' }).fill('b.t')
  await page.getByRole('option', { name: /b\.txt/ }).waitFor()
  await page.keyboard.press('Enter')
  await expect.poll(tabs).toEqual(['b.txt'])
  await openPane(page, 'Terminal')
  await page.locator('.xterm').waitFor()
  await openPane(page, 'Changes')
  await expect.poll(tabs).toEqual(['b.txt', 'Shell 1', 'Changes'])
  await openPane(page, 'Side chat')
  await page.getByText('Ask something without interrupting').waitFor()
  model.script = ['It was heron.']
  const side = page.getByRole('main', { name: 'Side chat' })
  await side.getByRole('textbox', { name: 'Message' }).fill('what was it?')
  await side.getByRole('textbox', { name: 'Message' }).press('Enter')
  await side.getByText('It was heron.').waitFor()
  const asked = model.requests.at(-1).messages
  expect(JSON.stringify(asked)).toContain('The password is heron.')
  // The main thread did not notice, and its words still start the request, so the server reuses them.
  expect(await page.locator('.chat:not(.second)').getByText('It was heron.').count()).toBe(0)
  const words = (n: number) => model.requests[n].messages.filter((m: any) => m.role !== 'system')
  expect(words(1).slice(0, words(0).length)).toEqual(words(0))
  expect(model.requests[1].messages[0]).toEqual(model.requests[0].messages[0])
  expect(model.requests[1].tools).toEqual(model.requests[0].tools)
  snap('shell-side-chat')
  await button('Summary').click()
  await page.locator('.summary').getByText('Side chats').waitFor()
  snap('shell-summary')
  await page.locator('.pane-tabs').getByRole('tab', { name: 'Side chat' }).click({ button: 'right' })
  await item('Go on as a thread of its own').click()
  await page.locator('.heading strong').getByText('From a side chat').waitFor()
  await page.locator('.chat:not(.second)').getByText('It was heron.').waitFor()
  await page.locator('.thread').getByText('tell me').click()
  // Closing the terminal ends its shell; the rest comes back after a restart.
  await page.getByRole('button', { name: 'Close tab Shell 1' }).click()
  await expect.poll(tabs).toEqual(['b.txt', 'Changes', 'Side chat'])
  await a.restart()
  await expect.poll(async () => (await a.page.locator('.pane-tabs [role=tab]').allTextContents())).toEqual(['b.txt', 'Changes', 'Side chat'])
})
