import { copyFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle, openPane } from './harness'
import { makePdf } from './pdf'
import { writeFileSync } from 'node:fs'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })

it('shows documents, sheets, slides, notebooks, tables, PDFs and LaTeX, and takes comments on them', async () => {
  a = await launch(model.settings(), {
    'data.csv': 'name,speed\nKestrel,39\n"Owl, barn",80\n', 'paper.tex': '\\documentclass{article}\n\\title{On hovering}\n\\begin{document}\n\\maketitle\n\\section{Wind}\nIt holds $v = 0$ over ground.\n\\end{document}\n',
    'study.ipynb': JSON.stringify({ metadata: { kernelspec: { language: 'python' } }, cells: [{ cell_type: 'markdown', source: ['# Study\n', 'With $x^2$.'] }, { cell_type: 'code', source: 'print(6*7)', outputs: [{ output_type: 'stream', text: ['42\n'] }] }] }),
  })
  const { page } = a, button = (name: string) => page.getByRole('button', { name, exact: true })
  for (const f of ['report.docx', 'counts.xlsx', 'talk.pptx']) copyFileSync(`e2e/fixtures/${f}`, path.join(a.workspace, f))
  writeFileSync(path.join(a.workspace, 'scan.pdf'), makePdf(['Kestrels over the field']))
  await newThread(page)
  await openPane(page, 'Files')
  const open = async (name: string) => { await page.locator('.pane-tabs').getByRole('tab', { name: 'Files', exact: true }).click(); await button(name).click() }
  await open('report.docx')
  await page.locator('.paper h2, .paper h1').getByText('Findings').waitFor()
  expect(await page.locator('.paper td').allTextContents()).toEqual(['Species', 'Speed', 'Kestrel', '39'])
  expect(await page.locator('.paper img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(120)
  await page.locator('.paper').getByText('hover').dblclick()
  await button('Comment').click()
  await page.getByRole('textbox', { name: 'Comment' }).fill('Say glide'); snap('document-preview')
  await button('Add comment').click()
  await open('counts.xlsx')
  await page.getByRole('cell', { name: '62.5%' }).waitFor()
  snap('sheet-preview')
  await page.getByRole('tab', { name: 'Notes' }).click()
  await page.getByRole('cell', { name: 'Windy' }).waitFor()
  await open('talk.pptx')
  await page.getByText('Field voles above all').waitFor()
  await page.getByText('Mention the owl').waitFor()
  await page.getByText('What they eat').scrollIntoViewIfNeeded()
  snap('slides-preview')
  await open('study.ipynb')
  await page.locator('.notebook msup').waitFor()
  await page.locator('.notebook pre').getByText('42', { exact: true }).waitFor()
  await open('data.csv')
  await page.getByRole('cell', { name: 'Owl, barn' }).waitFor()
  await open('scan.pdf')
  await page.locator('.textLayer').getByText('Kestrels over the field').waitFor()
  await open('paper.tex')
  await page.locator('.plan-doc math').waitFor()
  await button('Make PDF').click()
  await page.locator('.textLayer').getByText('On hovering').waitFor({ timeout: 60_000 })
  snap('latex')
  await button('Edit').click()
  await page.getByLabel('File contents').fill('\\documentclass{article}\\begin{document}\\nonsense\\end{document}')
  await button('Save').click()
  await page.getByText('Undefined control sequence').waitFor({ timeout: 60_000 })
  expect(await page.locator('.textLayer').getByText('On hovering').count()).toBe(1)
  model.script = [[{ tool: 'read_file', args: { path: 'counts.xlsx' } }], 'The mass is $m^2$.']
  await send(page, 'look')
  await waitIdle(page)
  expect(JSON.stringify(model.requests[0].messages)).toContain('report.docx `hover`\\n  Say glide')
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('Counted from the tower')
  await page.locator('.timeline msup').last().waitFor({ state: 'attached' })
})
