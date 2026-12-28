import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle, openPane } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
beforeEach(async () => { model = new FakeModel(); await model.start() })
afterEach(async () => { await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })

it('draws diagrams, and opens pages without giving them any access', async () => {
  a = await launch(model.settings(), { 'site.html': '<h1>From a file</h1>' })
  const { page } = a
  await newThread(page)
  const html = `<!doctype html><h1>Tides</h1><p id="out">waiting</p><script>
const out = []
try { parent.document.title; out.push('parent') } catch { out.push('no parent') }
try { localStorage.x = 1; out.push('storage') } catch { out.push('no storage') }
out.push(typeof window.zeroth)
fetch('${model.url}/').then(() => out.push('network'), () => out.push('no network')).then(() => { document.getElementById('out').textContent = out.join(', ') })
</script>`
  model.script = [`Here it is:\n\n\`\`\`mermaid\nflowchart LR\n  Moon --> Tide\n  Sun --> Tide\n\`\`\`\n\nAnd a page:\n\n\`\`\`html\n${html}\n\`\`\`\n\nBroken:\n\n\`\`\`mermaid\nnot a diagram <img src=x onerror=alert(1)>\n\`\`\``]
  await send(page, 'draw')
  await waitIdle(page)
  const image = page.locator('.drawing img').first()
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(50)
  await page.getByText('Diagram (cannot be drawn)').waitFor()
  await button('Show page').click()
  await page.frameLocator('.page-frame').getByText('no parent, no storage, undefined, no network').waitFor()
  snap('diagram-and-page')
  await openPane(page, 'Files')
  await button('site.html').click()
  await page.locator('.pane').frameLocator('.page-frame').getByText('From a file').waitFor()
})

it('edits in the diff and in files, across folders, and opens an editor at the line', async () => {
  const other = mkdtempSync(path.join(tmpdir(), 'hk-other-'))
  const log = path.join(other, 'editor.log')
  writeFileSync(path.join(other, 'edit'), `#!/bin/sh\necho "$@" > ${log}\n`, { mode: 0o755 })
  writeFileSync(path.join(other, '.gitignore'), 'edit\neditor.log\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: other })
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T')
  writeFileSync(path.join(other, 'lib.txt'), 'old\n'); git('add', '-A'); git('commit', '-qm', 'x')
  writeFileSync(path.join(other, 'lib.txt'), 'new\n')
  a = await launch({ ...model.settings(), editor: `${other}/edit {file}:{line}` }, { 'a.txt': 'one\ntwo\nthree\n' })
  const { page, workspace } = a
  await page.evaluate(async ([project, folder]) => {
    const s = (await window.zeroth!.invoke('getState', [])) as any
    await window.zeroth!.invoke('saveSettings', [{ ...s.value.settings, projects: { [project!]: { folders: [folder], actions: [] } } }])
  }, [workspace, other])
  writeFileSync(path.join(workspace, 'a.txt'), 'one\nTWO\nthree\n')
  await newThread(page)
  await openPane(page, 'Changes')
  await page.locator('.line.add code').dblclick()
  await page.getByRole('textbox', { name: 'Edit line' }).fill('zwei')
  snap('edit-in-diff')
  await page.getByRole('textbox', { name: 'Edit line' }).press('Enter')
  await page.locator('.line.add', { hasText: 'zwei' }).waitFor()
  expect(readFileSync(path.join(workspace, 'a.txt'), 'utf8')).toBe('one\nzwei\nthree\n')
  await page.locator('.line.add button.no').click()
  await expect.poll(() => { try { return readFileSync(log, 'utf8') } catch { return '' } }).toBe(`${path.join(workspace, 'a.txt')}:2\n`)
  await page.getByRole('combobox', { name: 'Folder' }).selectOption(other)
  await page.locator('.line.add', { hasText: 'new' }).waitFor()
  await button('Open').click()
  await button('Edit').click()
  await page.getByRole('textbox', { name: 'File contents' }).fill('newer\n')
  await page.getByRole('textbox', { name: 'File contents' }).press('Control+s')
  await expect.poll(() => readFileSync(path.join(other, 'lib.txt'), 'utf8')).toBe('newer\n')
  rmSync(other, { recursive: true, force: true })
})

it('follows changed shortcuts, links and blocked sites', async () => {
  a = await launch(model.settings())
  const { page, workspace } = a
  await newThread(page)
  await openSettings(page, 'Keyboard shortcuts')
  const change = async (what: string, keys: string) => { await button(what).click(); await page.getByLabel(/^New keys for/).press(keys) }
  await change('Change Ctrl+3 for Files', 'Control+Shift+E')
  await change('Add keys for Terminal', 'Control+,')
  await page.getByText('Two actions share the shortcut Ctrl+,').waitFor()
  await button('Remove Ctrl+, from Terminal').click()
  await page.getByText('Two actions share the shortcut').waitFor({ state: 'detached' })
  snap('shortcuts')
  await page.locator('.settings > nav').getByRole('button', { name: 'Browser', exact: true }).click()
  await page.locator('.group', { hasText: 'What the agent may do on websites' }).getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByLabel('Site to add').fill('*.example.com'); await button('Add site').click()
  await page.getByRole('combobox', { name: /, \*\.example\.com$/ }).first().selectOption('block')
  await closeSettings(page)
  await page.keyboard.press('Control+Shift+E')
  await page.getByRole('searchbox', { name: 'Find a file' }).waitFor()
  await page.keyboard.press('Control+Shift+F')
  await page.locator('.app.wide').waitFor()
  snap('wide-panel')
  await button('Make narrow').click()
  await button('Hide the side panel').click()

  await page.getByRole('combobox', { name: 'Permissions' }).selectOption('full').catch(() => {})
  model.script = [[{ tool: 'browser_open', args: { url: 'https://www.example.com/x' } }], 'I cannot.']
  await send(page, 'look')
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1)!.messages)).toContain('The user has blocked www.example.com')

  // A link from another program reaches the running app, fills in a thread, and starts nothing.
  const before = model.requests.length
  await a.app.evaluate(({ app }, url) => { app.emit('second-instance', {}, ['zeroth', url], '/') }, `zeroth://new?project=${workspace}&prompt=Try%20this`)
  await expect.poll(() => page.getByRole('textbox', { name: 'Message' }).inputValue()).toContain('Try this')
  expect(model.requests.length).toBe(before)
})
