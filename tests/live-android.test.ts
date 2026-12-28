import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { Phone } from '../src/core/android/phone'
import { describe } from '../src/core/android/screen'
import { DEFAULTS } from '../src/core/defaults'
import { runProgram } from '../src/core/providers/program'
import type { AndroidSettings } from '../src/shared/android'

/** LIVE_ANDROID=1, once Android was set up in the app: each option that applies while the phone runs, without the window. */
it.skipIf(!process.env.LIVE_ANDROID)('brings each option to a running phone', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'hk-android-')), s: AndroidSettings = { ...DEFAULTS.android, screen: 'phone' }, began = Date.now()
  const phone = new Phone({ folder, settings: () => s, choose: async (system) => { s.system = system }, tell: () => {}, run: (f, a, e) => runProgram(path.join(folder, 'running'), f, a, e, 20_000), parts: async () => ({ helper: readFileSync('build/android/helper.jar'), video: readFileSync('build/android/video.jar') }) })
  const say = (...x: unknown[]) => console.log(`${((Date.now() - began) / 1000).toFixed(1)} s`, ...x)
  const failed: string[] = []
  const server = createServer((c) => { c.on('error', () => {}); c.end(Buffer.alloc(1_000_000, 7)) }); await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok)); const port = (server.address() as { port: number }).port
  const step = async (what: string, change: Partial<AndroidSettings>, ask: string, want: RegExp) => {
    Object.assign(s, change); const t = Date.now()
    const got = await phone.changed().then(() => phone.shell(ask, 12_000)).then((x) => x.trim(), (e: Error) => `FAILED ${e.message}`)
    if (!want.test(got)) failed.push(what); say(what, want.test(got) ? 'ok' : 'WRONG', `${Date.now() - t} ms`, got.slice(0, 300))
  }
  try {
    await phone.start(); say('started')
    let seen = 0, heard = 0, lost = 0
    await phone.watch(() => { seen++ }, () => { lost++; say('PICTURE LOST') }); say('picture'); await phone.watch((f) => { heard += f.data.length }, () => { lost++; say('SOUND LOST') }, true); say('sound')
    for (let i = 0; i < 1; i++) { await new Promise((r) => setTimeout(r, 2000)); say('alive', await phone.shell('echo yes', 4000).then((x) => x.trim(), (e: Error) => e.message), seen, heard, phone['machine']!.running, phone['server']!.running) }
    if (lost) say(phone['machine']!.log().slice(-1500), phone['server']!.log().slice(-800))
    await step('animations', { animations: false }, 'settings get global window_animation_scale', /^0/)
    // Nothing is known of a place until an app asks for it, as the camera does.
    await phone.shell('pm grant com.android.camera2 android.permission.ACCESS_FINE_LOCATION; pm grant com.android.camera2 android.permission.CAMERA; am start -W com.android.camera2/com.android.camera.CameraLauncher'); await new Promise((r) => setTimeout(r, 2500))
    const next = describe(await phone.screen(), { width: 1080, height: 2400 }); say(next.text.slice(0, 200)); const button = next.refs.find((r) => /next/i.test(r.name)); if (button) await phone.ask('tap', { x: button.x, y: button.y })
    say((await phone.apps()).map((x) => x.name).join(', ')); expect(await phone.nameOfApp('com.android.settings')).toBe('Settings')
    await step('location', { location: '48.137, 11.575' }, 'for i in 1 2 3 4 5 6 7 8; do sleep 1; dumpsys location | grep -q "last location=L" && break; done; dumpsys location | grep "last location"', /48\.13/)
    await step('language', { language: 'de-DE' }, 'getprop persist.sys.locale; settings get system system_locales', /de-DE/)
    await phone.shell('input keyevent 3'); for (const wide of [true, false]) { for (let i = 0; i < (wide ? 1 : 3); i++) await phone.turn(); await new Promise((r) => setTimeout(r, 1500)); const p = await phone.ask<{ width: number; height: number }>('shot', { quality: 50 }); say('turned', p.width, p.height); if (p.width > p.height !== wide) failed.push(`turning ${wide}`) }
    for (const network of ['slow', 'worst', 'off', 'full'] as const) { await step(network, { network }, 'cmd connectivity airplane-mode', network === 'off' ? /enabled/ : /disabled/); const was = seen, t = Date.now(); void phone.shell('input swipe 500 1500 500 500 300; input swipe 500 500 500 1500 300').catch(() => {}); await new Promise((r) => setTimeout(r, 1000)); let load = ''; for (let i = 0; i < (network === 'full' ? 15 : 1) && !load.startsWith('1000000'); i++) { if (i) await new Promise((r) => setTimeout(r, 2000)); load = await phone.shell('S=$(date +%s%N); toybox timeout 8 toybox nc -w 5 10.0.2.2 ' + port + ' | wc -c; E=$(date +%s%N); echo $(( (E-S)/1000000 )) ms', 12000).then((x) => x.trim().replace('\n', ' bytes '), (e: Error) => e.message.slice(-150)) } say('  1 MB in', load, 'after', Date.now() - t, 'ms'); if (network === 'full' && !load.startsWith('1000000')) failed.push('back to full speed'); const line = await phone.shell('echo yes', 4000).then((x) => x.trim(), (e: Error) => e.message.slice(-120)); say('  held', line, `${Date.now() - t} ms`, seen - was, 'pictures'); if (line !== 'yes') failed.push(`line at ${network}`) }
  } finally { server.close(); if (phone.on) {
      // What was open is still there after it was put away and started again.
      await phone.shell('echo kept > /data/local/tmp/mark; am start -W com.android.settings/.Settings').then(say); await new Promise((r) => setTimeout(r, 1000)); const front = async () => (await phone.screen()).windows.map((w) => w.app ?? '').join(' '), was = await front(); const t = Date.now(); await phone.stop(); say('stopped', Date.now() - t, 'ms'); const u = Date.now(); await phone.start(); say('again', Date.now() - u, 'ms')
      const back = await phone.shell('cat /data/local/tmp/mark; cat /proc/uptime'), now = await front(); say(was, '->', now, back); if (!/kept/.test(back) || now !== was) failed.push('what was open'); await phone.stop()
    } else await phone.stop(); rmSync(folder, { recursive: true, force: true }) }
  expect(failed).toEqual([])
}, 200_000)
