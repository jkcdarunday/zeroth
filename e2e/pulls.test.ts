import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, send, snap, startDisplay, stopDisplay, waitIdle, openPlace } from './harness'

let a: App, model: FakeModel, temp: string
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => {
  model = new FakeModel(); await model.start()
  temp = mkdtempSync(path.join(tmpdir(), 'hk-gh-'))
  process.env.GH_LOG = path.join(temp, 'log')
  process.env.PATH = `${path.resolve('e2e/fake-bin')}:${process.env.PATH}`
})
afterEach(async () => { await a?.close(); model.stop(); rmSync(temp, { recursive: true, force: true }) })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })
const asked = () => readFileSync(process.env.GH_LOG!, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; input: string })

it('shows pull requests, posts a review, and has the agent review and fix them', async () => {
  a = await launch(model.settings(), { 'sum.js': 'let total = 0\nexport default total\n' })
  const { page, workspace } = a
  // A remote with the pull request, as GitHub would keep it.
  const git = (...args: string[]) => execFileSync('git', args, { cwd: workspace, stdio: 'pipe' })
  const remote = path.join(temp, 'remote.git')
  git('init', '-q', '--bare', remote); git('remote', 'add', 'origin', remote); git('push', '-q', 'origin', 'main')
  git('switch', '-qc', 'faster'); writeFileSync(path.join(workspace, 'sum.js'), 'let total\nexport default total\n'); git('commit', '-qam', 'faster')
  git('push', '-q', 'origin', 'HEAD:refs/pull/7/head'); git('switch', '-q', 'main'); git('branch', '-qD', 'faster')
  await newThread(page)
  // Code of other people must not reach the setup script, which runs without a sandbox.
  await page.evaluate(async (project) => {
    const s = (await window.zeroth!.invoke('getState', [])) as any
    await window.zeroth!.invoke('saveSettings', [{ ...s.value.settings, projects: { [project]: { setup: `touch ${project}/SETUP_RAN`, actions: [] } } }])
  }, workspace)

  await openPlace(page, 'Pull requests')
  await page.getByRole('dialog').getByRole('button', { name: /^Speed up totals/ }).click()
  await page.getByText('Nice idea').waitFor()
  snap('pull-request')
  await button('Changes 1').click()
  await button('Comment on line 1').nth(1).click({ force: true })
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('This is undefined now')
  await button('Add comment').click()
  page.on('dialog', (d) => void d.accept())
  await page.getByRole('textbox', { name: 'Review text' }).fill('Please look again')
  snap('pull-request-review')
  await button('Request changes').click()
  await page.getByText('Posted.').waitFor()
  const post = asked().find((c) => c.args[0] === 'api' && c.args.includes('POST'))!
  expect(post.args).toContain('repos/{owner}/{repo}/pulls/7/reviews')
  expect(JSON.parse(post.input)).toEqual({ event: 'REQUEST_CHANGES', body: 'Please look again', comments: [{ path: 'sum.js', line: 1, side: 'RIGHT', body: 'This is undefined now' }] })

  // What was looked at stays so, and a suggested change ends up in a copy of the branch.
  await page.getByLabel('Viewed').check()
  await openPlace(page, 'Pull requests'); await page.getByRole('dialog').getByRole('button', { name: /^Speed up totals/ }).click()
  await button('Changes 1').click(); expect(await page.getByLabel('Viewed').isChecked()).toBe(true)
  await button('Summary').click(); await button('Put into the files').click()
  await page.getByRole('button', { name: 'Put into the files' }).waitFor({ state: 'detached' })
  const copy = await page.evaluate(async () => { const s = (await window.zeroth!.invoke('getState', [])) as any, t = s.value.threads.find((x: any) => x.pull === 7); return ((await window.zeroth!.invoke('getThread', [t.id])) as any).value.thread.workspace as string })
  expect(readFileSync(path.join(copy, 'sum.js'), 'utf8')).toBe('let total = 1\nexport default total\n')
  await openPlace(page, 'Pull requests'); await page.getByRole('dialog').getByRole('button', { name: /^Speed up totals/ }).click()
  await button('More for this pull request').click(); await page.getByRole('menuitem', { name: 'Merge when the checks pass' }).click()
  await page.getByText('It merges by itself').waitFor()
  // GitHub would merge at once where it does not demand the checks, so it is not asked.
  expect(asked().some((c) => c.args[1] === 'merge')).toBe(false)
  snap('pull-request-later'); await button('Do not merge').click(); await page.getByText('It merges by itself').waitFor({ state: 'detached' })

  await button('Merge').click()
  await page.getByText('Merged.', { exact: true }).waitFor()
  expect(asked().findLast((c) => c.args[1] === 'merge')!.args).toEqual(['pr', 'merge', '7', '--merge', '--match-head-commit', 'a'.repeat(40)])
  await page.getByText(', merged').waitFor()

  model.script = [[{ tool: 'report_finding', args: { file: 'sum.js', line: 1, severity: 'high', text: 'total starts undefined' } }], 'One bug.']
  await button('Review with agent').click()
  await page.locator('.finding').getByText('total starts undefined').first().waitFor()
  await waitIdle(page)
  expect(JSON.stringify(model.requests[0].messages)).toContain('+let total')

  await openPlace(page, 'Pull requests')
  await page.getByRole('dialog').getByRole('button', { name: /^Speed up totals/ }).click()
  model.script = ['Found it.']
  await button('Fix with agent').click()
  await expect.poll(() => page.locator('.chat .composer textarea').inputValue()).toContain('Find the cause')
  await page.locator('.chat .composer textarea').press('Enter')
  await page.getByText('Found it.').waitFor()
  expect(model.lastUser()).toContain('NaN is not a number')
  expect(existsSync(path.join(workspace, 'SETUP_RAN'))).toBe(false)
  expect(readFileSync(path.join(workspace, 'sum.js'), 'utf8')).toContain('total = 0')
})

it('attaches files, quotes an answer, and sums a thread up', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page)
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('SECRET PLAN') })
  await button('notes.txt').waitFor()
  model.script = [
    [{ tool: 'update_plan', args: { steps: [{ step: 'Read the notes', status: 'completed' }, { step: 'Write the file', status: 'in_progress' }] } },
      { tool: 'write_file', args: { path: 'out/result.txt', content: 'x' } }, { tool: 'terminal_start', args: { command: 'sleep 60', name: 'Sleeper' } }],
    'The heron flies at dawn.',
  ]
  await send(page, 'use these')
  await waitIdle(page)
  expect(JSON.stringify(model.requests[0].messages)).toContain('SECRET PLAN')
  await page.locator('.user .tag', { hasText: 'notes.txt' }).waitFor()
  await page.getByText('The heron flies at dawn.').selectText()
  await page.getByText('The heron flies at dawn.').dispatchEvent('mouseup', { bubbles: true })
  await button('Quote').click()
  await expect.poll(() => page.getByRole('textbox', { name: 'Message' }).inputValue()).toBe('> The heron flies at dawn.\n\n')
  await button('Summary').click()
  await page.getByText('Steps, 1 of 2 done').waitFor()
  await button(/^Sleeper/, false).waitFor()
  snap('overview')
  await button(/result\.txt/, false).last().click()
  await page.locator('.path[title="out/result.txt"]').waitFor()
})
