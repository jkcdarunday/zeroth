import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { newThread, send, startDisplay, stopDisplay } from './harness'

/** Two unpacked builds: the first one runs, and the second takes its place meanwhile. The first is copied, not changed. */
const { ZEROTH_APP: from, ZEROTH_NEXT: to } = process.env
beforeAll(startDisplay)
afterAll(stopDisplay)

it.skipIf(!from || !to)('goes on while it is updated, says so, and starts the new one when the thread is done', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-update-')), app = path.join(dir, 'app'), data = path.join(dir, 'data'), workspace = path.join(dir, 'work'), port = 9300 + Number(process.env.E2E_DISPLAY?.slice(1) ?? 98)
  const model = new FakeModel(); await model.start()
  mkdirSync(data); mkdirSync(workspace); execFileSync('cp', ['-r', from!, app]); execFileSync('git', ['init', '-q'], { cwd: workspace })
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ recentWorkspaces: [workspace], trustNew: true, welcomed: true, ...model.settings(), defaultMode: 'full' }))
  const connect = async (): Promise<{ browser: Browser; page: Page }> => {
    for (let n = 0; ; n++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { url: string }[]
        if (list.some((t) => t.url.startsWith('file:'))) { const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); const page = browser.contexts()[0]!.pages().find((p) => p.url().startsWith('file:'))!; await page.waitForSelector('.app'); return { browser, page } }
      } catch (e) { if (n > 60) throw e }
      if (n > 60) throw new Error('The window did not load.')
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  const pids = () => execFileSync('sh', ['-c', `pgrep -f '^${app}/zeroth' || true`]).toString().split('\n').filter(Boolean).map(Number)
  const version = (page: Page) => page.evaluate(() => (window as any).zeroth.invoke('diagnostics', []).then((r: any) => /\d+\.\d+\.\d+[\w.-]*/.exec(r.value)?.[0])) as Promise<string>
  let child: ChildProcess | undefined
  try {
    child = spawn(path.join(app, 'zeroth'), [`--remote-debugging-port=${port}`], { env: { ...process.env, DISPLAY: process.env.E2E_DISPLAY ?? ':98', ZEROTH_DATA_DIR: data }, stdio: 'ignore' })
    const first = await connect(), { page } = first, card = page.locator('.new-version'), old = await version(page)
    await newThread(page)
    // As package managers do it: written beside, then renamed over.
    execFileSync('sh', ['-c', `cd '${to}' && find . -type f | while read f; do mkdir -p "${app}/$(dirname "$f")"; cp -p "$f" "${app}/$f.new~" && mv -f "${app}/$f.new~" "${app}/$f"; done`])
    await card.waitFor({ timeout: 45_000 }); await page.screenshot({ path: '.artifacts/tour/update-1.png' })
    model.script = [[{ tool: 'shell', args: { command: 'sleep 8; echo done > done.txt' } }], 'All done.']
    await send(page, 'take your time'); await page.locator('.status').waitFor()
    await card.getByRole('button', { name: 'Restart' }).click()
    await card.getByText('1 thread is still working.').waitFor(); await page.screenshot({ path: '.artifacts/tour/update-2.png' })
    await card.getByRole('button', { name: 'When done' }).click(); await card.getByText(/It starts once/).waitFor(); await page.screenshot({ path: '.artifacts/tour/update-3.png' })
    await new Promise((r) => child!.once('exit', r))
    expect(existsSync(path.join(workspace, 'done.txt')) && readFileSync(path.join(workspace, 'done.txt'), 'utf8')).toBe('done\n')
    await first.browser.close().catch(() => {})
    const second = await connect()
    await second.page.getByText('All done.', { exact: true }).waitFor(); await second.page.screenshot({ path: '.artifacts/tour/update-4.png' })
    const now = await version(second.page); console.log(`from ${old} to ${now}`); expect(now).not.toBe(old)
    expect(await second.page.locator('.new-version').count()).toBe(0)
    await second.browser.close().catch(() => {})
  } finally {
    for (const p of pids()) try { process.kill(p) } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 1500)); for (const p of pids()) try { process.kill(p, 'SIGKILL') } catch { /* gone */ }
    model.stop(); rmSync(dir, { recursive: true, force: true })
  }
}, 170_000)
