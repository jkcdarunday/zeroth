import { mkdirSync } from 'node:fs'
import { type Browser, chromium } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, startDisplay, stopDisplay, waitIdle } from './harness'

// The pictures of the README that show Zeroth on a phone: scripts/demo.sh app. The threads are made up.
let a: App, b: Browser, model: FakeModel
beforeAll(async () => { await startDisplay(); model = new FakeModel(); model.name = 'qwen4-35b-a3b'; await model.start() })
afterAll(async () => { await b?.close(); await a?.close(); model?.stop(); await stopDisplay() })
it.skipIf(!process.env.DEMO_APP)('takes pictures of a phone', async () => {
  a = await launch({ ...model.settings(), remoteControl: { on: true, anywhere: false, address: '127.0.0.1', port: 27891, https: false, cert: '', key: '', may: ['files', 'browser', 'schedules'] } }, { 'src/orders.ts': 'export const total = (items: { price: number }[]) => items.reduce((n, i) => n + i.price, 0)\n' })
  const { page } = a, say = async (text: string, ...answers: FakeModel['script']) => { await newThread(page); model.script = answers; await send(page, text); await waitIdle(page) }
  await say('Plan the move to the new payment page', 'The plan is in `docs/payments.md`.')
  await say('Compare three map libraries', 'I would take MapLibre.')
  await say('Update the packages and run the tests', 'All 84 tests pass.')
  const ask = () => page.evaluate(async () => { const ask = async (m: string, ...x: unknown[]) => (await (window as any).zeroth.invoke(m, x)).value; for (const t of (await ask('getState')).threads) await ask('updateThread', t.id, { approvalMode: 'ask', unread: false }) })
  await newThread(page)
  const link = await page.evaluate(async () => (await (window as any).zeroth.invoke('pairDevice', [])).value.url as string)
  b = await chromium.launch({ executablePath: '/usr/bin/chromium' })
  const p = await (await b.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage(); p.setDefaultTimeout(8000)
  await p.goto(link); await p.reload(); await p.getByRole('button', { name: 'Pair this device' }).click(); await p.locator('.thread .open').first().waitFor()
  const dir = '.artifacts/demo-app', shot = async (name: string) => { await p.waitForTimeout(700); await p.screenshot({ path: `${dir}/${name}.png` }) }; mkdirSync(dir, { recursive: true })
  const write = async (t: string) => { await p.getByRole('textbox', { name: 'Message' }).fill(t); await p.locator('.composer').getByRole('button', { name: /^Send/ }).tap() }
  await p.getByRole('button', { name: 'New thread', exact: true }).tap()
  model.script = ['Two of the same item counted only once. I fixed `total` and added a test.\n\n```ts\nitems.reduce((sum, i) =>\n  sum + i.price * i.count, 0)\n```', [{ tool: 'shell', args: { command: 'git push origin fix-totals' } }], 'Pushed to `fix-totals`. The checks are running.', 'I will.']
  await write('Totals are wrong when somebody orders two of the same. Can you fix it?'); await p.getByText('added a test').waitFor(); await p.waitForTimeout(800)
  await ask(); await write('Push it to a branch'); await p.locator('.approval').waitFor(); await shot('ask')
  await p.locator('.approval').getByRole('button').first().tap(); await p.getByText('The checks are running.').waitFor(); await p.waitForTimeout(800)
  await p.context().setOffline(true); await write('Merge it when they pass'); await p.getByText('What you did is waiting.').waitFor(); await shot('waiting'); await p.context().setOffline(false)
  await p.getByText('I will.').waitFor({ timeout: 15_000 }); await ask(); await p.getByRole('button', { name: 'Back to the threads' }).tap(); await shot('list'); expect(true).toBe(true)
}, 90_000)
