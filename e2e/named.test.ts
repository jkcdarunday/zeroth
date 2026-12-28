import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

const model = new FakeModel(), live = process.env.LIVE_LLAMA
let a: App
beforeAll(async () => { await startDisplay(); await model.start() })
afterAll(async () => { model.stop(); await stopDisplay() })
afterEach(async () => { await a?.close(); model.script = [] })
/** An SDK with one version of Android, while the settings ask for one that nobody has. */
const phone = { on: true, system: 'android-99/google_apis' }
const sdk = (data: string) => {
  const dir = path.join(data, 'sdk')
  for (const f of ['emulator/emulator', 'platform-tools/adb', 'system-images/android-35/google_apis_playstore/x86_64/system.img']) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), '') }
}
const box = () => a.page.getByRole('textbox', { name: /Message/ })

it('names tools with @, and leads to those that are not set up', async () => {
  a = await launch({ ...model.settings(), android: phone }, {}, undefined, [], sdk)
  const { page } = a
  await newThread(page)
  await box().pressSequentially('Look at @'); await page.getByRole('option', { name: 'browser', exact: true }).waitFor(); snap('at-tools')
  // The one that Enter takes has to stand out.
  const chosen = page.getByRole('option', { selected: true }), colour = () => chosen.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e.closest('.menu')!).backgroundColor])
  await box().press('ArrowDown'); expect(await chosen.getAttribute('aria-label')).not.toBe('browser')
  const [row, list] = await colour(); expect(row).not.toBe(list); expect(row).not.toBe('rgba(0, 0, 0, 0)')
  await box().press('ArrowUp'); expect(await chosen.getAttribute('aria-label')).toBe('browser')
  await box().pressSequentially('bro'); await box().press('Enter'); expect(await box().inputValue()).toBe('Look at @browser ')
  model.script = ['Fine.']; await box().press('Enter'); await page.getByText('Fine.').waitFor()
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('With @browser the user means your built-in browser')
  await box().pressSequentially('@andr'); await page.getByRole('option', { name: 'phone' }).getByText('Not set up yet').waitFor(); await box().press('Enter')
  expect(await box().inputValue()).toBe('')
  await page.getByText(/^The version chosen in the options is not on this computer, but .* is\.$/).waitFor(); snap('android-other-version')
  await page.getByRole('button', { name: /^Use Android/ }).click(); await page.getByRole('button', { name: 'Start', exact: true }).waitFor()
}, 60_000)

it.skipIf(!live)('leads a real model to the phone that is not set up', async () => {
  a = await launch({ providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: live } }], defaultEffort: 'low', android: phone }, {}, undefined, [], sdk)
  await newThread(a.page); await send(a.page, 'Hey, do you have access to the android device?'); await waitIdle(a.page)
  console.log((await a.page.locator('.chat').innerText()).slice(-1500))
  await a.page.getByText(/^The version chosen in the options/).waitFor({ timeout: 5000 }); snap('phone-asked-for')
}, 300_000)
