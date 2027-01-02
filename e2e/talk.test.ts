import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel, type Reply } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

// Two threads that write to each other. With a real model: LIVE_LLAMA=http://127.0.0.1:8084
const model = new FakeModel(), live = process.env.LIVE_LLAMA
let a: App
beforeAll(async () => { await startDisplay(); await model.start() })
afterAll(async () => { model.stop(); await stopDisplay() })
afterEach(async () => { await a?.close(); model.script = [] })
const box = () => a.page.getByRole('textbox', { name: /Message/ })
/** Names the thread with @ in the message box. */
const name = async (title: string, before: string, after: string) => {
  await box().pressSequentially(`${before} @${title.split(' ')[0]}`); await a.page.getByRole('option', { name: new RegExp(title) }).click()
  await box().press('End'); await box().pressSequentially(after)
}

it('asks a thread named with @, shows who wrote what, and lets the user close a thread to messages', async () => {
  a = await launch({ ...model.settings(), sidebar: { recents: 'all' } })
  const { page } = a; let go = () => {}; const slow = new Promise<void>((r) => { go = r })
  const reply: Reply = async (body) => {
    const last = body.messages.at(-1), text = typeof last.content === 'string' ? last.content : JSON.stringify(last.content), id = /"id": "(\w{8})"/.exec(text)?.[1]
    if (text.includes('Which port does')) { await slow; return 'It is **4173**, set in `vite.config.ts`.' }
    if (id) return [{ tool: 'manage_threads', args: { action: 'send', id, message: 'Which port does the test server use?' } }]
    return text.includes('4173') ? 'The checkout tests now use 4173.' : 'I wait for the answer.'
  }
  await newThread(page); model.script = ['The login works again.']; await send(page, 'Login fix'); await page.getByText('The login works again.').waitFor(); await waitIdle(page)
  await newThread(page); model.script = Array(8).fill(reply)
  await name('Login fix', 'Ask', 'which port the tests use'); await box().press('Enter')
  await page.getByText('Waiting for an answer from Login fix').waitFor(); await page.getByText('Wrote to another thread: Which port').waitFor(); snap('thread-asks')
  go()
  await page.locator('.from-thread').filter({ hasText: 'Login fix answered' }).waitFor()
  await page.getByText('The checkout tests now use 4173.').waitFor(); await waitIdle(page); snap('thread-answered')
  expect(await page.getByText('Waiting for an answer from').count()).toBe(0)
  await page.locator('.from-thread').getByRole('button', { name: 'Open' }).click()
  const card = page.locator('.from-thread').filter({ hasText: 'asks' }); await card.getByText('Which port does the test server use?').waitFor(); snap('thread-asked')
  // It is not offered for editing, as the user's own words are.
  expect(await page.locator('.user').count()).toBe(1)
  await page.getByRole('button', { name: 'Actions for this thread' }).click(); await page.getByRole('menuitem', { name: /Messages from other threads/ }).click(); snap('thread-inbox')
  await page.getByRole('menuitemradio', { name: /^Never/ }).or(page.getByRole('menuitem', { name: /^Never/ })).click()
}, 60_000)

it.skipIf(!live)('has a real model ask another thread and use the answer', async () => {
  const id = (await (await fetch(`${live}/v1/models`)).json() as any).data[0].id
  a = await launch({ providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: live } }], defaultEffort: 'low', defaultApprovalMode: 'auto', defaultModel: { providerId: 'llama', model: id }, sidebar: { recents: 'all' } })
  const { page } = a; page.setDefaultTimeout(30_000)
  await newThread(page); await send(page, 'You look after the names in this project. All of them are birds. Just say OK.'); await page.locator('.assistant').first().waitFor(); await waitIdle(page)
  const title = await page.locator('.title-button strong').innerText()
  await newThread(page); await name(title, 'Ask the thread', 'to choose a name for our new release, then write a file name.txt with just the name it chose.'); await box().press('Enter')
  const state = async () => page.evaluate(async () => { const x = (window as any).zeroth, s = (await x.invoke('getState', [])).value; return Promise.all(s.threads.map(async (t: any) => (await x.invoke('getThread', [t.id])).value.thread)) })
  for (let i = 0; i < 200; i++) { await page.waitForTimeout(500); const all = await state(); if (all.some((t: any) => t.messages.some((m: any) => m.toolCalls?.some((c: any) => c.name === 'write_file')))) break }
  await page.waitForTimeout(3000); snap('thread-live')
  const done = await state(), asker = done.find((t: any) => t.messages.some((m: any) => m.from?.kind === 'answer'))
  for (const t of done) console.log(`TALK ${t.title}\n${t.messages.map((m: any) => `  ${m.role}${m.from ? ` <${m.from.kind}>` : ''}: ${m.text.slice(0, 160).replace(/\n/g, ' ')} ${(m.toolCalls ?? []).map((c: any) => `${c.name} ${JSON.stringify(c.args)}`).join(' ')}`).join('\n')}`)
  expect(asker?.messages.some((m: any) => m.toolCalls?.some((c: any) => c.name === 'write_file'))).toBe(true)
}, 120_000)
