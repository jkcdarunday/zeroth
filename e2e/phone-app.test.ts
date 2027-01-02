import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { DEFAULTS } from '../src/core/defaults'
import { RemoteControl } from '../src/core/remoteControl'
import type { Settings } from '../src/shared/types'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { TOOLS } from '../src/core/helpers'
import { VERSION } from '../src/shared/version'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

// The Android app on Zeroth's own phone reaches the same Zeroth through the public network of HyperDHT:
//   scripts/android-app.sh x86_64, then ANDROID_APP=1 npm run e2e -- phone-app
const apk = path.resolve(`release/zeroth-android-${VERSION}-x86_64.apk`), model = new FakeModel()
let a: App
beforeAll(async () => { await startDisplay(); await model.start() })
afterAll(async () => { model.stop(); await stopDisplay() })
afterEach(() => a?.close())

it.skipIf(!process.env.ANDROID_APP || !existsSync(apk))('pairs, shows a thread, and answers from the phone', async () => {
  a = await launch({ ...model.settings(), remoteControl: { on: true, anywhere: true, address: '127.0.0.1', port: 47877, https: false, cert: '', key: '', may: [] } })
  const { page } = a, ask = (m: string, ...x: unknown[]) => page.evaluate(async ([m, x]) => { const r = await (window as any).zeroth.invoke(m, x); if (!r.ok) throw new Error(String(r.error)); return r.value }, [m, x] as const) as Promise<any>
  await newThread(page); model.script = ['Hello from the computer.']; await send(page, 'Say hello'); await waitIdle(page)
  await openPane(page, 'Android'); await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.getByLabel('Screen of the phone').waitFor({ timeout: 120_000 })
  // Only ever the phone of this test: its programs have our folder in their surroundings.
  const mine = execFileSync('ps', ['axeww', '-o', 'args']).toString().split('\n').find((l) => l.includes(`ANDROID_AVD_HOME=${a.data}`) && /ANDROID_ADB_SERVER_PORT=\d+/.test(l) && /-s 127\.0\.0\.1:\d+/.test(l))!
  const server = /ANDROID_ADB_SERVER_PORT=(\d+)/.exec(mine)![1]!, name = /-s (127\.0\.0\.1:\d+)/.exec(mine)![1]!
  const adb = (...x: string[]) => execFileSync(path.join(TOOLS, 'android/platform-tools/adb'), ['-P', server, '-s', name, ...x], { timeout: 90_000, maxBuffer: 3e7 })
  const shot = (name: string) => writeFileSync(`.artifacts/app/${name}.png`, adb('exec-out', 'screencap', '-p'))
  /** Presses "Add" in the question about a new computer. */
  const add = async (again = false) => {
    await page.waitForTimeout(4000)
    // Android starts the screen anew for a change like this, and the question has to stay.
    if (again) { adb('shell', 'settings put system font_scale 1.1'); await page.waitForTimeout(2500); adb('shell', 'settings put system font_scale 1.0'); await page.waitForTimeout(2500) }
    shot('add'); adb('shell', 'input tap 590 740') }
  // KEEP=1 leaves the phone open until the file is gone, to look into it.
  if (process.env.KEEP) { const f = '.artifacts/app/keep.json'; writeFileSync(f, JSON.stringify({ server, name, link: (await ask('pairDevice')).app })); while (existsSync(f)) await page.waitForTimeout(1000); return }
  try {
    adb('install', '-r', apk); const { app } = await ask('pairDevice'), began = Date.now(); expect(app).toMatch(/^zeroth:\/\/pair\//)
    adb('logcat', '-c'); adb('shell', `am start -a android.intent.action.VIEW -d '${app}'`); await add(true)
    const log = () => adb('logcat', '-d', '-s', 'zeroth').toString()
    await expect.poll(log, { timeout: 30_000, interval: 500 }).toContain('"open"'); await expect.poll(log, { timeout: 30_000, interval: 300 }).toContain('"on"'); console.log('CONNECTED', Date.now() - began)
    // The button asks before a device is paired.
    await page.waitForTimeout(4000); shot('first'); adb('shell', 'input tap 360 500')
    await expect.poll(async () => (await ask('getState')).settings.devices, { timeout: 30_000 }).toMatchObject([{ peer: expect.any(String) }])
    await page.waitForTimeout(6000); shot('paired')
    const thread = async () => (await ask('getThread', (await ask('getState')).threads[0].id)).thread.messages.map((m: any) => m.text)
    // Enter makes a new line on a phone, so this presses Ctrl as well.
    const write = async (text: string, tap = true) => { if (tap) adb('shell', 'input tap 300 1020'); await page.waitForTimeout(1200); adb('shell', `input text ${text}`); adb('shell', 'input keycombination 113 66') }, front = (x = '') => adb('shell', `am start -n io.github.jkcdarunday.zeroth/zeroth.Main ${x}`)
    model.script = ['Heard you.', 'Still here.']; adb('shell', 'input tap 130 555'); await page.waitForTimeout(1500); await write('From%sthe%sphone')
    await expect.poll(thread, { timeout: 15_000 }).toContain('Heard you.'); expect(await thread()).toContain('From the phone'); shot('thread')
    // Out of sight and back.
    adb('shell', 'input keyevent 3'); await page.waitForTimeout(8000); const quiet = log().split('\n').length; front(); await expect.poll(() => log().split('\n').slice(quiet - 1).join(), { timeout: 15_000, interval: 200 }).toContain('"on"')
    await page.waitForTimeout(1500); await write('Again', false); await expect.poll(thread, { timeout: 15_000 }).toContain('Still here.'); expect(await thread()).toContain('Again')
    // A file of the computer lands in the downloads of the phone.
    model.script = ['```mermaid\ngraph LR; A-->B\n```']; await write('Draw', false); await expect.poll(async () => (await thread()).join(), { timeout: 15_000 }).toContain('mermaid'); await page.waitForTimeout(2500); adb('shell', 'input keyevent 4'); await page.waitForTimeout(1500); shot('code')
    adb('shell', 'input tap 527 630'); await expect.poll(() => adb('shell', 'ls -la /sdcard/Download').toString(), { timeout: 15_000, interval: 500 }).toMatch(/diagram\.svg/); shot('saved'); expect(adb('shell', 'cat /sdcard/Download/diagram.svg').toString()).toContain('</svg>'); adb('shell', 'input tap 300 1020'); await page.waitForTimeout(1500)
    // The Back button goes to the list, and there the switch for notifications is at the bottom. Android has two questions about it.
    adb('shell', 'input keyevent 4'); await page.waitForTimeout(500); adb('shell', 'input keyevent 4'); await page.waitForTimeout(1000); shot('list')
    adb('shell', 'input tap 190 1156'); await page.waitForTimeout(1500); shot('here'); adb('shell', 'input tap 654 812'); await page.waitForTimeout(2000); adb('shell', 'input tap 360 710'); await page.waitForTimeout(2000); adb('shell', 'input tap 571 776'); await page.waitForTimeout(1000); adb('shell', 'input keyevent 3')
    const notes = () => adb('shell', 'dumpsys notification --noredact').toString()
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.blur())
    const { threads } = await ask('getState'), id = threads[0].id as string; await ask('updateThread', id, { approvalMode: 'ask' })
    model.script = [[{ tool: 'shell', args: { command: 'touch asked.txt' } }], 'Made it.']; await send(page, 'Make a file')
    await expect.poll(notes, { timeout: 15_000, interval: 400 }).toContain('needs your approval'); adb('shell', 'cmd statusbar expand-notifications'); await page.waitForTimeout(1200); shot('note'); adb('shell', 'cmd statusbar collapse')
    const key = /pair\/([0-9a-f]{64})/.exec(app)![1]
    front(`--es computer ${key} --es thread ${id}`); await page.waitForTimeout(2500); shot('asked'); adb('shell', 'input keyevent 3')
    await page.locator('.approval').getByRole('button').first().click(); await expect.poll(notes, { timeout: 10_000, interval: 400 }).not.toContain('needs your approval')
    await expect.poll(notes, { timeout: 10_000, interval: 400 }).toContain('Made it.')
    // A second computer does not touch the pairing with the first.
    const dir = mkdtempSync(path.join(tmpdir(), 'hk-second-')), settings = { ...DEFAULTS, devices: [], remoteControl: { ...DEFAULTS.remoteControl, on: true, anywhere: true, port: 47876 } } as Settings
    const other = new RemoteControl({ files: path.resolve('out/renderer'), data: dir, settings: () => settings, projects: () => [], setDevices: async () => {}, call: async () => undefined })
    try {
      await other.apply(); const second = other.pair().app!; adb('shell', `am start -a android.intent.action.VIEW -d '${second}'`); await add(); await expect.poll(log, { timeout: 30_000, interval: 300 }).toContain(`"state":"on","of":"${/pair\/([0-9a-f]{64})/.exec(second)![1]}"`); await page.waitForTimeout(2000); shot('second')
    } finally { await other.stop() }
    front(`--es computer ${key}`); await page.waitForTimeout(3000); adb('shell', 'input tap 250 100'); await page.waitForTimeout(1000); shot('computers')
    // As a tablet: the list and the thread beside each other.
    adb('shell', 'input keyevent 4'); adb('shell', 'wm size 2560x1600 && wm density 320'); await page.waitForTimeout(3000); adb('shell', 'input tap 200 710'); await page.waitForTimeout(2500); shot('tablet'); adb('shell', 'wm size reset && wm density reset')
    expect(log()).not.toMatch(/SUSPENDED|"problem"/)
  } catch (e) { shot('failed'); console.log(adb('logcat', '-d', '-b', 'main,crash', '-t', '3000').toString().split('\n').filter((l) => / zeroth |bare|FATAL|AndroidRuntime:|dlopen|F DEBUG/i.test(l) && !/uiautomator/.test(l)).slice(0, 45).join('\n')); throw e }
  snap('phone-app')
}, process.env.KEEP ? 3_600_000 : 300_000)
