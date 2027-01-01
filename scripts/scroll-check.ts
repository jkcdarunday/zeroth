import type { Page } from 'playwright-core'

/** Shift makes the wheel go faster, also where the system turns it sideways, as macOS does. */
export async function scrollStep(page: Page) {
  const box = page.locator('.timeline'), b = (await box.boundingBox())!, wait = (ms: number) => page.waitForTimeout(ms)
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  const turn = async (x: number, y: number, shift: boolean) => {
    await box.evaluate((e) => { e.scrollTop = 500 }); await wait(300)
    if (shift) await page.keyboard.down('Shift')
    await page.mouse.wheel(x, y); await wait(900)
    if (shift) await page.keyboard.up('Shift')
    return box.evaluate((e) => e.scrollTop - 500)
  }
  const all = [await turn(0, 100, false), await turn(0, 100, true), await turn(100, 0, true)]
  if (Math.abs(all[0]! - 100) > 2 || Math.abs(all[1]! - 500) > 2 || Math.abs(all[2]! - 500) > 2) throw new Error(`moved by ${all}`)
  return `moved by ${all}`
}
