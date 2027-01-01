import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle, openPane, openSettings, closeSettings } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const body = Array.from({ length: 30 }, (_, i) => `const v${i} = ${i}`).join('\n') + '\n'
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })

it('reviews an isolated thread: comment, revert, stage, commit, apply to the project', async () => {
  a = await launch(model.settings(), { 'app.js': body })
  const { page } = a
  await newThread(page)
  await button('How to work').click()
  await page.getByRole('menuitemradio', { name: /^Work in a separate copy/ }).click()
  await page.locator('.start-strip').getByText('Separate copy').waitFor()
  model.script = [
    [{ tool: 'edit_file', args: { path: 'app.js', old_text: 'const v2 = 2\n', new_text: 'const v2 = "two"\n' } },
      { tool: 'edit_file', args: { path: 'app.js', old_text: 'const v27 = 27\n', new_text: 'const v27 = "unwanted"\n' } },
      { tool: 'write_file', args: { path: 'new.js', content: 'export {}\n' } }],
    'Edited.',
  ]
  await page.getByRole('textbox', { name: 'Message' }).waitFor()
  await send(page, 'change things')
  await waitIdle(page)
  expect(readFileSync(path.join(a.workspace, 'app.js'), 'utf8')).toBe(body)

  await openPane(page, 'Changes')
  await page.getByText('2 files changed').waitFor()
  const line = page.locator('.line.add', { hasText: '"two"' })
  await line.hover()
  await line.getByRole('button', { name: 'Comment on line' }).click()
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Use single quotes')
  await button('Add comment').click()
  snap('review-line-comment')
  await send(page, 'please fix')
  await waitIdle(page)
  expect(model.lastUser()).toContain('app.js:3 `const v2 = "two"`\n  Use single quotes\n\nplease fix')
  await page.locator('.queued').waitFor({ state: 'detached' })

  const unwanted = page.locator('.hunk', { hasText: 'unwanted' })
  await unwanted.getByRole('button', { name: 'Revert' }).click()
  await page.getByText('Reverted.').waitFor()
  await unwanted.waitFor({ state: 'detached' })
  await button('Undo').click()
  await unwanted.waitFor()
  await unwanted.getByRole('button', { name: 'Revert' }).click()
  await unwanted.waitFor({ state: 'detached' })

  await page.locator('.file', { hasText: 'app.js' }).getByRole('button', { name: 'Stage' }).click()
  await button('Commit staged').waitFor()
  model.script = ['Use a string for v2']
  await button('Write it for me').click()
  await expect.poll(() => page.getByRole('textbox', { name: 'Commit message' }).inputValue()).toBe('Use a string for v2')
  await button('Commit staged').click()
  await page.getByText(/^Committed/).waitFor()
  await button('Apply to project').click()
  await page.getByText('Applied changes to 2 files').waitFor()
  expect(readFileSync(path.join(a.workspace, 'app.js'), 'utf8')).toBe(body.replace('v2 = 2\n', 'v2 = "two"\n'))
  expect(existsSync(path.join(a.workspace, 'new.js'))).toBe(true)
  snap('review-committed-and-applied')

  // Archiving removes the copy; opening it again brings the uncommitted file back.
  const copies = () => execFileSync('git', ['worktree', 'list'], { cwd: a.workspace, encoding: 'utf8' }).trim().split('\n').length
  expect(copies()).toBe(2)
  await button(/^Actions for change things/, false).click()
  await page.getByRole('menuitem', { name: 'Archive' }).click()
  await expect.poll(copies).toBe(1)
  await openSettings(page, 'Archived threads')
  await button('Unarchive').click()
  await expect.poll(copies).toBe(2)
})

it('undoes a turn, remembers a command, takes a reason for a denial', async () => {
  a = await launch(model.settings(), { 'app.js': body })
  const { page } = a
  await newThread(page)
  const cmd = (command: string) => [{ tool: 'shell', args: { command, unsandboxed: true } }]
  model.script = [[{ tool: 'write_file', args: { path: 'app.js', content: 'broken' } }], cmd('git log --oneline'), cmd('git log -1'), cmd('git status; id'), 'ok']
  await send(page, 'go')
  await button('Always allow git log', true).click()
  await page.getByText('git status; id').last().waitFor()
  expect(await button(/Always allow/, false).count()).toBe(0)
  await button('Deny…').click()
  await page.getByRole('textbox', { name: 'What to do instead' }).fill('skip id')
  snap('deny-with-reason')
  await button('Deny').click()
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1))).toContain('said: skip id')
  await openPane(page, 'Changes')
  await page.getByRole('combobox', { name: 'What to show' }).selectOption('turn')
  await button('Undo this turn').click()
  await page.getByText('The last turn changed no files.').waitFor()
  expect(readFileSync(path.join(a.workspace, 'app.js'), 'utf8')).toBe(body)
})

it('edits, forks, queues, searches and finds commands, and survives a restart', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  model.script = ['Blue is nice.']
  await send(page, 'favourite colour?')
  await waitIdle(page)
  await button('More for this answer').click(); await page.getByRole('menuitem', { name: 'Fork from here' }).click()
  await page.locator('header').getByText('favourite colour? (fork)').waitFor()

  model.script = ['Trains are nice.']
  await page.locator('.user').hover()
  await button('Edit').click()
  await page.getByRole('textbox', { name: 'Edit message' }).fill('favourite vehicle?')
  await button('Send again').click()
  await page.getByText('Trains are nice.').waitFor()
  await waitIdle(page)
  expect(model.requests.at(-1).messages.filter((m: any) => m.role !== 'system')).toHaveLength(1)

  model.script = [[{ tool: 'shell', args: { command: 'sleep 1' } }], 'first done', 'second done']
  await send(page, 'slow')
  await page.getByRole('textbox', { name: 'Message' }).fill('and then this')
  await button('Queue').click()
  await page.getByText('Next: and then this').waitFor()
  await page.getByText('second done').waitFor()
  await waitIdle(page)

  await page.keyboard.press('Control+k')
  await page.getByRole('textbox', { name: 'Command' }).fill('trains')
  await expect.poll(() => page.locator('.palette').getByRole('option').count()).toBe(1)
  await page.getByRole('textbox', { name: 'Command' }).fill('favcol')
  await page.locator('.palette').getByRole('option', { name: /favcol|colour/ }).first().waitFor()
  snap('command-palette')
  await page.locator('.palette').getByRole('option').filter({ hasNotText: '(fork)' }).first().click()
  await page.getByText('Blue is nice.').waitFor()
  await a.restart()
  await expect.poll(() => a.page.locator('.thread').count()).toBe(2)
})

it('shows a changed picture before and after, next to each other and one over the other', async () => {
  a = await launch({ ...model.settings(), defaultMode: 'full' }, { 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' })
  const { page, workspace } = a
  // Pictures that can be told apart, drawn by the page itself.
  const draw = async (colour: string, width = 480) => Buffer.from(await page.evaluate(([c, w]) => { const e = document.createElement('canvas'); e.width = w as number; e.height = 300; const x = e.getContext('2d')!; x.fillStyle = c as string; x.fillRect(40, 40, 400, 220); return e.toDataURL().split(',')[1]! }, [colour, width]), 'base64')
  const git = (...x: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...x], { cwd: workspace }), put = (f: string, b: Buffer | string) => writeFileSync(path.join(workspace, f), b)
  put('same.png', await draw('#c33')); put('wider.png', await draw('#c33')); put('gone.png', await draw('#c33')); git('add', '-A'); git('commit', '-qm', 'pictures')
  put('same.png', await draw('#36c')); put('wider.png', await draw('#36c', 700)); rmSync(path.join(workspace, 'gone.png')); put('new.png', await draw('#3a5'))
  put('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="teal"/></svg>')
  await newThread(page); await send(page, 'hello'); await waitIdle(page); await openPane(page, 'Changes')
  const of = (f: string) => page.locator('.file').filter({ has: page.locator('header').getByText(f, { exact: true }) }), looks = (f: string) => of(f).locator('img').evaluateAll((x) => x.map((i) => [(i as HTMLImageElement).alt.split(':')[0], (i as HTMLImageElement).naturalWidth]))
  for (const [f, want] of [['same.png', [['Before', 480], ['After', 480]]], ['wider.png', [['Before', 480], ['After', 700]]], ['gone.png', [['Before', 480]]], ['new.png', [['After', 480]]], ['logo.svg', [['Before', 10], ['After', 40]]]] as const) {
    await of(f).scrollIntoViewIfNeeded(); await expect.poll(() => looks(f), { timeout: 10_000 }).toEqual(want)
  }
  expect(await of('wider.png').getByRole('tab').count()).toBe(0)
  await of('same.png').scrollIntoViewIfNeeded(); await page.screenshot({ path: '.artifacts/tour/picture-1.png' })
  await of('same.png').getByRole('tab', { name: 'One over the other' }).click()
  const over = of('same.png').locator('.over'); await over.scrollIntoViewIfNeeded(); const b = (await over.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + 60); await page.mouse.down(); await page.mouse.move(b.x + b.width * .25, b.y + 60, { steps: 4 }); await page.mouse.up()
  expect(Math.abs(Number(await of('same.png').getByRole('slider').inputValue()) - 25)).toBeLessThan(2)
  await page.screenshot({ path: '.artifacts/tour/picture-2.png' })
  await of('same.png').getByRole('tab', { name: 'Side by side' }).click(); await of('same.png').getByTitle('Look at it closely').first().click()
  await page.getByRole('dialog', { name: 'Picture', exact: true }).waitFor(); await page.screenshot({ path: '.artifacts/tour/picture-3.png' })
})
