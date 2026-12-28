import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, closeSettings, launch, newThread, openSettings, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'
import type { Thread } from '../src/shared/types'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-search.png' }); await a?.close(); model?.stop() })

/** Needs Podman or Docker and the internet: LIVE_SEARCH=1. */
it.skipIf(!process.env.LIVE_SEARCH)('sets up a search server from the settings, and the agent searches with it', async () => {
  model = new FakeModel(); await model.start()
  a = await launch(model.settings(), {})
  const { page } = a
  await openSettings(page, 'Configuration')
  await page.getByLabel('Web search', { exact: true }).selectOption({ label: 'SearXNG, run by Zeroth' })
  await page.getByText('Being set up').waitFor()
  await page.getByText('Running', { exact: true }).waitFor({ timeout: 120_000 })
  await page.getByLabel('Web search', { exact: true }).scrollIntoViewIfNeeded()
  snap('web-search-server')
  await closeSettings(page)
  await newThread(page)
  model.script = [[{ tool: 'web_search', args: { query: 'f-droid android app apk' } }], 'Found.']
  await send(page, 'where do I get F-Droid?')
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('f-droid.org')
  await openSettings(page, 'Configuration')
  await page.getByRole('button', { name: 'Remove', exact: true }).first().click()
  await expect.poll(() => page.getByLabel('Web search', { exact: true }).inputValue()).toBe('browser')
})

it.skipIf(!process.env.LIVE_SEARCH || !process.env.LIVE_LLAMA)('a real model finds an app by searching', async () => {
  a = await launch({ providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: process.env.LIVE_LLAMA } }], defaultEffort: 'low', defaultModel: { providerId: 'llama', model: (await (await fetch(`${process.env.LIVE_LLAMA}/v1/models`)).json()).data[0].id }, searchHere: true, commandNet: 'all', siteRules: { defaults: { browse: 'allow', download: 'ask', upload: 'ask' }, sites: [] } }, {})
  await newThread(a.page)
  await send(a.page, 'Where can I download the APK of the Android app F-Droid? Give me its official site and the address of the APK. Do not download it.')
  await waitIdle(a.page, 60_000)
  await new Promise((r) => setTimeout(r, 900))
  snap('model-searches-the-web')
  const dir = path.join(a.data, 'threads'), t = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as Thread).find((x) => !x.parentId)!
  const calls = t.messages.flatMap((m) => m.toolCalls ?? []).map((c) => `${c.name} ${JSON.stringify(c.args).slice(0, 150)}`)
  console.log(calls.join('\n'), '\n', t.messages.at(-1))
  expect(calls[0]).toContain('web_search')
  expect(JSON.stringify(t.messages.at(-1))).toContain('f-droid.org')
})
