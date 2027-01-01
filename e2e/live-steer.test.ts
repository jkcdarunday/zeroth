import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, send, startDisplay, stopDisplay } from './harness'

// A real model is cut off by a message, and follows a preset and a long attachment: LIVE_LLAMA=http://127.0.0.1:8084 npm run e2e -- live-steer
const url = process.env.LIVE_LLAMA
let a: App
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { await a?.page.screenshot({ path: `.artifacts/tour/steer-${t.task.result?.state}.png` }).catch(() => {}); await a?.close() })

it.skipIf(!url)('stops at once for a message, and keeps what the server knows', async () => {
  const model = (await (await fetch(`${url}/v1/models`)).json()).data[0].id
  a = await launch({ providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: url } }], defaultEffort: 'low', defaultApprovalMode: 'auto', defaultModel: { providerId: 'llama', model }, presets: [{ name: 'Heron', instructions: 'End every answer to the user with the word HERON.' }] })
  const { page } = a; page.setDefaultTimeout(240_000); await newThread(page)
  const ask = (method: string, ...args: unknown[]) => page.evaluate(async ([m, x]) => { const r = await (window as any).zeroth.invoke(m, x); if (!r.ok) throw new Error(r.error?.message ?? r.error); return r.value }, [method, args] as const) as Promise<any>
  const id = (await ask('getState')).threads[0].id, thread = async () => (await ask('getThread', id)).thread, idle = () => page.locator('[data-status=idle]').waitFor()
  const busy = async () => (await (await fetch(`${url}/slots`)).json())[0].is_processing as boolean
  const note = (what: string, t: any) => console.log(`STEER ${what}: ${JSON.stringify(t.usage)}`)

  await ask('updateThread', id, { preset: 'Heron' })
  await send(page, 'Write a story of about 2000 words about a lighthouse. Use no tools.')
  for (let i = 0; i < 1200 && (((await thread()).messages.at(-1)?.text?.length) ?? 0) < 400; i++) await page.waitForTimeout(200)
  const began = Date.now(); await send(page, 'Stop the story. What is 17 + 25? Just the number.')
  for (let i = 0; i < 600 && (await thread()).messages.at(-1).text?.length !== 0 && (await thread()).messages.at(-1).role !== 'user'; i++) await page.waitForTimeout(20)
  console.log(`STEER taken in after ${Date.now() - began} ms`)
  await page.waitForTimeout(500); await idle()
  let t = await thread(); const story = t.messages.find((m: any) => m.role === 'assistant'), last = t.messages.at(-1)
  note(`answered after ${Date.now() - began} ms, story cut at ${story.text.length} characters, answer ${JSON.stringify(last.text)}`, t)
  expect(last.text).toContain('42'); expect(last.text).toContain('HERON'); expect(story.text.length).toBeLessThan(6000)
  expect(t.usage.cached / t.usage.promptTokens).toBeGreaterThan(.8)

  // A file far too long for a message, with the answer near its end.
  const text = Array.from({ length: 9000 }, (_, i) => (i === 8123 ? 'The keeper of Skerry Point is called Odalys Brandt.' : `Entry ${i}: the lamp was lit at dusk and the wind came from the west.`)).join('\n')
  await ask('send', id, 'Who is the keeper of Skerry Point? Look in the attached log.', [], { files: [{ name: 'log.txt', text }] })
  await page.waitForTimeout(1000); await idle(); t = await thread()
  note(`file of ${text.length} characters, tools ${t.messages.flatMap((m: any) => m.toolCalls ?? []).map((c: any) => c.name)}, answer ${JSON.stringify(t.messages.at(-1).text)}`, t)
  expect(t.messages.at(-1).text).toContain('Odalys'); expect(t.messages.at(-1).text).toContain('HERON')

  // Stopped by hand, the server is free right away.
  await send(page, 'Now write the whole story after all, 2000 words.')
  for (let i = 0; i < 1200 && !(await busy()); i++) await page.waitForTimeout(100)
  await page.waitForTimeout(3000); const stopped = Date.now(); await ask('stop', id)
  while (await busy() && Date.now() - stopped < 20_000) await page.waitForTimeout(50)
  console.log(`STEER server free ${Date.now() - stopped} ms after Stop`); expect(Date.now() - stopped).toBeLessThan(5000)
}, 900_000)
