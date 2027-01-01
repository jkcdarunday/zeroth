import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, snap, startDisplay, stopDisplay } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('lists the changed files, shows all that is not committed, folds tests and makes a repository', async () => {
  a = await launch(model.settings(), { 'src/sum.js': 'one\n', 'tests/sum.test.js': 'one\n' }); const { page, workspace } = a
  writeFileSync(path.join(workspace, 'src/sum.js'), 'two\n'); execFileSync('git', ['add', '-A'], { cwd: workspace })
  writeFileSync(path.join(workspace, 'tests/sum.test.js'), 'three\n')
  await newThread(page); await openPane(page, 'Changes')
  await page.getByLabel('What to show').selectOption('all')
  await page.locator('.diff-files button').nth(1).waitFor()
  await page.locator('.file code', { hasText: 'two' }).waitFor()
  expect(await page.locator('.file code', { hasText: 'three' }).count()).toBe(0)
  snap('changed-files')
  await page.locator('.file .name', { hasText: 'sum.test.js' }).click()
  await page.locator('.file code', { hasText: 'three' }).waitFor()
  rmSync(path.join(workspace, '.git'), { recursive: true })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByRole('button', { name: 'Make it one' }).click()
  await page.getByText('Git keeps track of this folder now').waitFor()
})
