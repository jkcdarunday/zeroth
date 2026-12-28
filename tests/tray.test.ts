import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { DEFAULTS } from '../src/core/defaults'
import { Store } from '../src/core/store'
import { Variant } from '../src/main/dbus'
import { trayThere } from '../src/main/trayThere'

it('knows whether the desktop shows icons in a tray', async () => {
  let closed = 0
  const says = (answer: () => Promise<unknown[]>) => async () => ({ call: answer, close: () => { closed++ } })
  expect(await trayThere('linux', says(async () => [new Variant('b', true)]))).toBe(true)
  expect(await trayThere('linux', says(async () => [new Variant('b', false)]))).toBe(false)
  expect(await trayThere('linux', says(async () => { throw new Error('no such name') }))).toBe(false)
  expect(closed).toBe(3)
  expect(await trayThere('linux', async () => { throw new Error('no bus') })).toBe(false)
  expect(await trayThere('win32')).toBe(true)
})
it('keeps running in the tray also where the old setting was off, unless switched off since', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hk-tray-')), read = async (kept: object) => { await writeFile(path.join(dir, 'settings.json'), JSON.stringify(kept)); return new Store(dir).loadSettings(DEFAULTS) }
  const s = await read({ background: false })
  expect(s.keepRunning).toBe(true); expect(s).not.toHaveProperty('background')
  expect((await read({ keepRunning: false })).keepRunning).toBe(false)
})
