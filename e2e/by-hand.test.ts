import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('follows changes in the settings file at once, and switches the context in use off for good', async () => {
  a = await launch(model.settings()); const { page } = a, file = path.join(a.data, 'settings.json'), read = () => JSON.parse(readFileSync(file, 'utf8'))
  await newThread(page)
  model.script = ['Hello.']; await send(page, 'Hi'); await waitIdle(page)
  await page.getByTitle('Context in use. See what fills it').waitFor()
  writeFileSync(file, JSON.stringify({ ...read(), theme: 'light', goalMaxTurns: 7 }))
  await expect.poll(() => page.evaluate(async () => (await (window as any).zeroth.invoke('getState', [])).value.settings.goalMaxTurns)).toBe(7)
  await expect.poll(() => a.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('light')
  await page.keyboard.press('Control+,')
  const row = page.getByRole('switch', { name: 'Show the context in use' })
  await row.click()
  await expect.poll(() => read().showContext).toBe(false)
  expect(read()).toMatchObject({ goalMaxTurns: 7, theme: 'light' })
  expect(read().statusLine.items).not.toContain('context')
  await page.keyboard.press('Escape')
  await page.getByText('Hello.').waitFor()
  expect(await page.getByTitle('Context in use. See what fills it').count()).toBe(0)
})
