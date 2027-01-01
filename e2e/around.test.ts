import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('has own sections, project threads under Recents, and keys for the tabs of the side panel', async () => {
  a = await launch({ ...model.settings(), sidebar: { recents: 'all' } }); const { page } = a
  await newThread(page); model.script = ['Hello.']; await send(page, 'Kestrels'); await waitIdle(page)
  const rows = page.locator('.sidebar .thread')
  await expect.poll(() => rows.count()).toBe(2)
  await rows.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Put into a section' }).click()
  await page.getByRole('menuitem', { name: 'New section' }).click()
  const name = page.getByLabel('Name of the section'); await name.fill('Birds'); await name.press('Enter')
  await page.getByRole('button', { name: 'Birds', exact: true }).waitFor()
  await expect.poll(() => rows.count()).toBe(1); snap('own-section')

  await openPane(page, 'Files'); await openPane(page, 'Changes')
  const tabs = page.locator('.pane-tabs [role=tab]'), on = () => page.locator('.pane-tabs [aria-selected=true]').innerText(), n = await tabs.count()
  await tabs.filter({ hasText: 'Changes' }).click()
  await page.keyboard.press('Control+Shift+Tab'); const other = await on(); expect(other).not.toBe('Changes')
  await page.keyboard.press('Control+Tab'); expect(await on()).toBe('Changes')
  await page.keyboard.press('Control+w'); await expect.poll(() => tabs.count()).toBe(n - 1)
  // The panel still has the keyboard, so the thread stays.
  await page.keyboard.press('Control+Shift+T'); await expect.poll(() => tabs.count()).toBe(n); expect(await on()).toBe('Changes')
  await page.getByText('Hello.').waitFor()
  await page.locator('.composer textarea').first().focus()
  await page.keyboard.press('Control+Shift+B'); await page.locator('.pane.wide').waitFor()
  await page.keyboard.press('Control+Shift+B'); await page.locator('.pane').waitFor({ state: 'detached' })
})
