import { execFileSync } from 'node:child_process'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FakeModel } from './fake-model'
import { type App, DISPLAY, launch, newThread, send, startDisplay, stopDisplay, waitIdle } from './harness'

let a: App, model: FakeModel
beforeAll(startDisplay); afterAll(stopDisplay)
afterEach(async () => { await a?.close(); model.stop() })

it('scrolls faster with Shift, and sideways where there is something', async () => {
  model = new FakeModel(); await model.start(); a = await launch(model.settings())
  const { page } = a; await newThread(page)
  model.script = [`${'Line.\n\n'.repeat(150)}\`\`\`\n${'wide '.repeat(200)}\n\`\`\`\n\n${'Line.\n\n'.repeat(150)}`]
  await send(page, 'Write a lot'); await waitIdle(page)
  const box = page.locator('.timeline'), top = () => box.evaluate((e) => e.scrollTop), b = (await box.boundingBox())!
  const at = await page.evaluate(() => [screenX + (outerWidth - innerWidth) / 2, screenY + outerHeight - innerHeight])
  const x = (...args: (string | number)[]) => execFileSync('xdotool', args.map(String), { env: { ...process.env, DISPLAY } })
  // Real turns of the wheel, as they come from the screen.
  const turn = async (shift: boolean, times = 1) => {
    await box.evaluate((e) => { e.scrollTop = 1000 }); await page.waitForTimeout(300)
    x('mousemove', Math.round(at[0]! + b.x + b.width / 2), Math.round(at[1]! + b.y + b.height / 2))
    if (shift) x('keydown', 'shift')
    try { x('click', '--repeat', times, '--delay', 40, 5) } finally { if (shift) x('keyup', 'shift') }
    await page.waitForTimeout(900); return (await top()) - 1000
  }
  const slow = await turn(false), fast = await turn(true), more = await turn(true, 3)
  console.log('SCROLL', slow, fast, more)
  expect(slow).toBeGreaterThan(0); expect(fast / slow).toBeGreaterThan(4); expect(more / fast).toBeGreaterThan(2.8)
  // It keeps moving from one notch to the next.
  await box.evaluate((e) => { e.scrollTop = 1000; const seen: number[] = (window as any).seen = []; const look = () => { seen.push(e.scrollTop); if (seen.length < 120) requestAnimationFrame(look) }; look() })
  x('keydown', 'shift'); x('click', '--repeat', 8, '--delay', 100, 5); x('keyup', 'shift'); await page.waitForTimeout(1500)
  const seen = await page.evaluate(() => (window as any).seen as number[]), steps = seen.slice(1).map((v, i) => v - seen[i]!), begun = steps.findIndex((s) => s > 0), under = steps.slice(begun + 2, begun + 42)
  console.log('STEPS', under.map(Math.round).join(' '), 'in all', seen.at(-1)! - 1000)
  expect(Math.min(...under)).toBeGreaterThan(10); expect(seen.at(-1)! - 1000).toBe(8 * fast)
  // Wide code goes sideways instead.
  const code = page.locator('.timeline pre').first(); await code.scrollIntoViewIfNeeded(); await page.waitForTimeout(300)
  const c = (await code.boundingBox())!, was = await top()
  x('mousemove', Math.round(at[0]! + c.x + 60), Math.round(at[1]! + c.y + c.height / 2)); x('keydown', 'shift'); x('click', 5); x('keyup', 'shift'); await page.waitForTimeout(600)
  expect(await top()).toBe(was); expect(await code.evaluate((e) => Math.max(e.scrollLeft, ...[...e.querySelectorAll('*')].map((k) => k.scrollLeft)))).toBeGreaterThan(0)
  // The terminal as well.
  await page.keyboard.press('Control+`'); const term = page.locator('.xterm').first(); await term.waitFor(); await term.click(); await page.keyboard.type('seq 500\n'); await page.waitForTimeout(1000)
  const first = async () => Number((await page.locator('.xterm-rows > div').nth(1).innerText()).trim()), end = await first(), t = (await term.boundingBox())!
  x('mousemove', Math.round(at[0]! + t.x + 60), Math.round(at[1]! + t.y + t.height / 2)); x('keydown', 'shift'); x('click', 4); x('keyup', 'shift'); await page.waitForTimeout(500)
  console.log('TERMINAL', end, await first()); expect(end - await first()).toBe(15)
}, 60_000)
