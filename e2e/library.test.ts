import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-library.png' }); await a?.close(); model.stop() })

/** A PDF of plain text, 80 pages. */
function pdf(pages: number) {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}]/Count ${pages}>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  for (let i = 1; i <= pages; i++) { const s = `BT /F1 30 Tf 60 700 Td (Page number ${i}${i === 70 ? ' heron' : ''}) Tj ET`; objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${objects.length + 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`) }
  let out = '%PDF-1.4\n'; const at: number[] = []
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj${o}endobj\n` })
  return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`
}

it('keeps versions, shows long PDFs and collects what was made', async () => {
  model = new FakeModel(); await model.start()
  a = await launch(model.settings(), { 'long.pdf': pdf(80), 'sheet.csv': 'a,b\n1,2\n' })
  const { page } = a
  await newThread(page)
  model.script = [[{ tool: 'write_file', args: { path: 'plan.md', content: '# First idea\n' } }], [{ tool: 'write_file', args: { path: 'plan.md', content: '# Second idea\n' } }], 'Written.']
  await send(page, 'write'); await page.getByText('Written.').waitFor(); await waitIdle(page)
  await page.getByRole('heading', { name: 'Second idea' }).waitFor()
  await page.getByRole('button', { name: 'Open', exact: true }).last().click()
  await page.getByText('Earlier versions').hover()
  await page.getByRole('menuitem').or(page.getByRole('menuitemradio')).last().click()
  await page.getByRole('heading', { name: 'First idea' }).waitFor()
  await page.getByRole('button', { name: 'Bring this back' }).click()
  await page.keyboard.press('Control+3')
  await page.getByRole('button', { name: 'long.pdf' }).click()
  await page.getByLabel('Find in the PDF').fill('heron')
  await page.getByText('on 1 page').waitFor()
  await expect.poll(() => page.getByLabel('Page', { exact: true }).inputValue()).toBe('70')
  await page.getByRole('button', { name: 'Small pages' }).click(); await page.waitForTimeout(700)
  snap('pdf-viewer')
  await page.getByRole('button', { name: 'sheet.csv' }).click()
  await page.locator('td', { hasText: '2' }).click()
  await page.getByRole('button', { name: 'Comment', exact: true }).click()
  await page.keyboard.type('Should be 3'); await page.keyboard.press('Enter')
  model.script = ['Fine.']
  await send(page, ''); await page.getByText('Fine.').waitFor(); await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages.at(-1))).toContain('sheet.csv (cell B2)')
  await page.getByRole('button', { name: 'Library' }).click()
  await page.getByRole('dialog', { name: 'Library' }).getByText('plan.md').waitFor()
  snap('library')
})
