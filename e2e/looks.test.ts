import { execFileSync } from 'node:child_process'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, openSettings, startDisplay, stopDisplay } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

/** Opens every page of the settings and every place once, so that one that cannot be drawn is noticed. */
it('draws every page', async () => {
  a = await launch({ ...model.settings(), pet: 'cat' })
  const { page } = a, wrong: string[] = []
  page.on('pageerror', (e) => wrong.push(e.message))
  await page.waitForTimeout(500)
  await openSettings(page, 'General')
  const names = await page.getByRole('navigation', { name: 'Settings' }).getByRole('button').allInnerTexts().then((l) => l.filter((n) => !/^Back/.test(n)))
  for (const [i, name] of names.entries()) {
    await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name, exact: true }).click()
    await page.waitForTimeout(350)
    if (!(await page.getByRole('navigation', { name: 'Settings' }).count())) throw new Error(`${name} broke the page: ${wrong.join('; ')}`)
    await page.screenshot({ path: `.artifacts/looks/settings-${String(i).padStart(2, '0')}-${name.replace(/\W+/g, '-').toLowerCase()}.png` })
  }
  await closeSettings(page)
  await expect.poll(() => a.app.windows().length).toBe(2)
  const quick = a.app.windows().find((w) => w !== page)!
  await quick.waitForTimeout(1200)
  execFileSync('scrot', ['-o', '.artifacts/looks/quick.png'], { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98' } })
  expect(wrong).toEqual([])
})
