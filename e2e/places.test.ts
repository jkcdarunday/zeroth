import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a?.page.screenshot({ path: `.artifacts/fail-${t.task.name.slice(0, 8)}.png` }).catch(() => {}); await a?.close(); model.stop() })

it('scans for weaknesses and follows them up', async () => {
  a = await launch({ ...model.settings(), sidebar: { hide: [], order: [], group: 'project', sort: 'updated' } }, { 'app.js': 'const q = req.query.id\ndb.run("select " + q)\n' })
  const { page } = a
  const report = (args: object) => [{ tool: 'security_report', args }]
  model.script = [
    report({ action: 'threat_model', text: '# Who\n\nAnyone on the web.' }),
    report({ action: 'finding', title: 'SQL built from the address', severity: 'high', category: 'CWE-89', file: 'app.js', line: 2, description: 'The id reaches the query.', evidence: 'app.js:1 to app.js:2', fix: 'Use a parameter.', confidence: 'high' }),
    report({ action: 'covered', area: 'Request handling', note: 'All of app.js' }), 'One finding.']
  await page.getByRole('button', { name: 'Security' }).click()
  await page.getByRole('button', { name: 'New scan' }).click()
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await page.getByText('1 found, 1 new').waitFor()
  await page.getByRole('tab', { name: /^Findings/ }).click()
  await page.getByText('SQL built from the address').first().click()
  await page.getByRole('button', { name: 'Fix in a copy' }).waitFor()
  snap('security-finding')
})

it('has an assistant that keeps notes and wakes', async () => {
  a = await launch(model.settings())
  const { page } = a
  await page.getByRole('button', { name: 'Assistants' }).click()
  await page.getByRole('textbox', { name: 'Name of a new assistant' }).fill('Juniper')
  await page.getByRole('button', { name: 'New assistant' }).click()
  await page.getByRole('radio', { name: 'Hat' }).click()
  await page.getByRole('radio', { name: 'Wide' }).click()
  await page.waitForTimeout(300)
  snap('assistant-settings')
  await page.getByRole('button', { name: 'Talk to Juniper' }).click()
  await page.getByText('What should Juniper do for you?').waitFor()
  model.script = [[{ tool: 'own_time', args: { action: 'write_notes', text: 'The user likes herons.' } }], [{ tool: 'own_time', args: { action: 'wake', when: 'in 0.1 minutes', text: 'look at the herons' } }], 'I will.', 'The herons are fine.']
  await send(page, 'remind me of the herons')
  await waitIdle(page)
  await expect.poll(() => JSON.stringify(model.requests.at(-1)?.messages), { timeout: 100_000 }).toContain('You wake because: look at the herons')
  await page.getByText('The herons are fine.').waitFor()
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('You are Juniper')
  snap('assistant-woke')
})

it('writes pages and slides', async () => {
  a = await launch(model.settings())
  const { page } = a
  await page.getByRole('button', { name: 'Pages' }).click()
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Project plan' }).click()
  const text = page.getByRole('textbox', { name: 'Text of the page' })
  // It once did not open, in one run of many. What was there then is said, to find out why.
  await text.waitFor().catch(async (e) => { console.log('INSTEAD', (await page.locator('body').innerText()).slice(0, 900), await page.evaluate(async () => (await (window as any).zeroth.invoke('pages', [])).value)); snap('page-did-not-open'); throw e })
  await text.getByRole('heading', { name: 'Why' }).click(); await page.keyboard.press('End'); await page.keyboard.press('Enter')
  await page.keyboard.type('Because herons matter.')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/to-do')
  await page.keyboard.press('Enter')
  await page.keyboard.type('count them')
  await page.getByText('Saved', { exact: true }).waitFor()
  await text.getByText('Because herons matter.').click(); await page.keyboard.press('Home'); await page.keyboard.press('Shift+End')
  model.script = ['Because **herons** matter a lot.']
  await page.getByRole('button', { name: 'Change with the model' }).click()
  await page.getByRole('menuitem', { name: 'Say it better' }).click()
  await page.getByRole('button', { name: 'Replace' }).click()
  await page.waitForTimeout(1200)
  snap('page-editor')
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Pitch' }).click()
  await page.getByRole('button', { name: 'Slide 2', exact: true }).click()
  await page.getByRole('textbox', { name: 'What you want to say' }).fill('Speak slowly')
  await page.getByRole('textbox', { name: 'Text of the slide' }).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(' and more')
  await page.waitForTimeout(1500)
  snap('slides-editor');
  await page.getByRole('button', { name: 'Present' }).click()
  await page.keyboard.press('n')
  await page.getByText('Speak slowly').last().waitFor()
  await page.waitForTimeout(500)
  snap('slide-show')
})

it('serves a site', async () => {
  a = await launch({ ...model.settings(), sidebar: { hide: [], order: [], group: 'project', sort: 'updated' } }, { 'index.html': '<h1>Herons</h1>' })
  const { page } = a
  await page.getByRole('button', { name: 'Sites', exact: true }).click()
  await page.getByRole('combobox', { name: 'Project' }).selectOption({ index: 1 })
  await page.getByText('Pages without a build.').waitFor()
  await page.getByRole('button', { name: 'Make the site' }).click()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  const code = page.locator('code', { hasText: 'http://localhost' }), url = (await code.textContent())!
  expect(await (await fetch(url)).text()).toContain('Herons')
  expect((await fetch(`${url}.git/config`)).status).toBe(404)
  await page.getByRole('combobox', { name: 'Open to' }).selectOption('link')
  await page.waitForTimeout(800)
  expect((await fetch(url)).status).toBe(401)
  await page.waitForTimeout(5500)
  snap('sites')
  await page.getByRole('button', { name: 'New site' }).click()
  await page.getByRole('button', { name: 'List that is kept' }).click()
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  const other = page.locator('code', { hasText: 'http://localhost' }).filter({ hasNotText: url })
  const second = (await other.textContent())!
  expect((await fetch(`${second}items`, { method: 'POST', body: 'egret' })).status).toBe(201)
  await page.getByRole('button', { name: 'Publish again' }).click()
  await page.waitForTimeout(3000)
  expect(await (await fetch(`${second}items`)).text()).toContain('egret')
  snap('site-with-a-server')
})
