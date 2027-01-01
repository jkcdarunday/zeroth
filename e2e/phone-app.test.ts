import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { TOOLS } from '../src/core/helpers'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

// The Android app on Zeroth's own phone reaches the same Zeroth through the public network of HyperDHT:
//   scripts/android-app.sh x86_64, then ANDROID_APP=1 npm run e2e -- phone-app
const apk = path.resolve('release/zeroth-android-0.0.1-x86_64.apk'), model = new FakeModel()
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
  // KEEP=1 leaves the phone open until the file is gone, to look into it.
  if (process.env.KEEP) { const f = '.artifacts/app/keep.json'; writeFileSync(f, JSON.stringify({ server, name, link: (await ask('pairDevice')).app })); while (existsSync(f)) await page.waitForTimeout(1000); return }
  try {
    adb('install', '-r', apk); const { app } = await ask('pairDevice'), began = Date.now(); expect(app).toMatch(/^zeroth:\/\/pair\//)
    adb('logcat', '-c'); adb('shell', `am start -a android.intent.action.VIEW -d '${app}'`)
    const log = () => adb('logcat', '-d', '-s', 'zeroth').toString()
    await expect.poll(log, { timeout: 30_000, interval: 500 }).toContain('"port"'); await expect.poll(log, { timeout: 30_000, interval: 300 }).toContain('"on"'); console.log('CONNECTED', Date.now() - began)
    // The button asks before a device is paired.
    await page.waitForTimeout(4000); shot('first'); adb('shell', 'input tap 360 500')
    await expect.poll(async () => (await ask('getState')).settings.devices, { timeout: 30_000 }).toMatchObject([{ name: 'Android app' }])
    await page.waitForTimeout(6000); shot('paired')
    const thread = async () => (await ask('getThread', (await ask('getState')).threads[0].id)).thread.messages.map((m: any) => m.text)
    const write = async (text: string) => { adb('shell', 'input tap 300 1170'); await page.waitForTimeout(1000); adb('shell', `input text ${text}`); adb('shell', 'input keyevent 66') }
    model.script = ['Heard you.', 'Still here.']; adb('shell', 'input tap 130 399'); await page.waitForTimeout(1500); await write('From%sthe%sphone')
    await expect.poll(thread, { timeout: 15_000 }).toContain('Heard you.')
    // Out of sight and back.
    adb('shell', 'input keyevent 3'); await page.waitForTimeout(12_000); const quiet = log().split('\n').length; adb('shell', 'am start -n io.github.jkcdarunday.zeroth/zeroth.Main'); await expect.poll(() => log().split('\n').slice(quiet - 1).join(), { timeout: 15_000, interval: 200 }).toContain('"on"')
    await page.waitForTimeout(1500); await write('Again'); await expect.poll(thread, { timeout: 15_000 }).toContain('Still here.'); shot('back')
    expect(log()).not.toContain('SUSPENDED')
  } catch (e) { shot('failed'); console.log(adb('logcat', '-d', '-b', 'main,crash', '-t', '3000').toString().split('\n').filter((l) => / zeroth |bare|FATAL|AndroidRuntime:|dlopen|F DEBUG/i.test(l) && !/uiautomator/.test(l)).slice(0, 45).join('\n')); throw e }
  snap('phone-app')
}, process.env.KEEP ? 3_600_000 : 300_000)
