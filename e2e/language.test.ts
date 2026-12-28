import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { launch, snap, startDisplay, stopDisplay } from './harness'

beforeAll(startDisplay)
afterAll(stopDisplay)
it('has the model translate the interface, and speaks a language that was made', async () => {
  const model = new FakeModel(); await model.start()
  // Without ordinary spaces the answer comes in one piece, which is faster.
  model.script = Array.from({ length: 80 }, () => (b: any) => {
    const m = b.messages.at(-1).content, asked: string = typeof m === 'string' ? m : m[0].text
    return asked.replace(/^(\d+)\. /gm, '$1. fr ').replaceAll(' ', '\u00a0')
  })
  let a = await launch(model.settings())
  try {
    await a.page.getByRole('button', { name: 'Settings' }).first().click()
    await a.page.getByRole('button', { name: 'Add one' }).click()
    await a.page.getByLabel('Language code').fill('fr'); await a.page.getByRole('button', { name: 'Translate', exact: true }).click()
    await a.page.getByText(/texts are translated/).waitFor({ timeout: 60_000 })
    expect(model.requests.length).toBeGreaterThan(20)
  } finally { await a.close() }
  a = await launch({ ...model.settings(), language: 'fr' }, {}, undefined, [], (data) => { mkdirSync(path.join(data, 'languages')); writeFileSync(path.join(data, 'languages/fr.json'), JSON.stringify({ 'New thread': 'Nouveau fil', Settings: 'Paramètres' })) })
  try {
    await a.page.getByRole('button', { name: 'Nouveau fil' }).first().waitFor()
    await a.page.getByRole('button', { name: 'Paramètres' }).first().waitFor(); snap('language')
  } finally { await a.close(); model.stop() }
})
