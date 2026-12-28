import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { TOOLS } from '../src/core/helpers'
import { FakeModel } from './fake-model'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'

const model = new FakeModel()
let a: App
beforeAll(async () => { await startDisplay(); await model.start() })
afterAll(async () => { model.stop(); await stopDisplay() })
afterEach(async () => { await a?.close(); model.script = [] })
const there = existsSync(path.join(TOOLS, 'android/emulator')) && existsSync('/dev/kvm')
const last = () => { const c = model.requests.at(-1).messages.at(-1).content; return typeof c === 'string' ? c : c.map((x: any) => x.text ?? '').join('\n') }

/** Fetches 1.1 GB from Google into the usual folder, and agrees to its licence. */
it.skipIf(!process.env.LIVE_ANDROID_SETUP)('is set up from the side panel', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page); await openPane(page, 'Android')
  await page.getByText(/come from Google/).waitFor({ timeout: 30_000 }); snap('android-setup')
  await page.getByRole('button', { name: 'Agree and set up' }).click(); await page.getByText(/^(Fetching|Unpacking)/).waitFor()
  await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 280_000 })
}, 300_000)

it.skipIf(!there)('is used by the agent and by hand', async () => {
  a = await launch(model.settings())
  const { page } = a
  await newThread(page); await openPane(page, 'Android'); await page.getByRole('button', { name: 'Start', exact: true }).click()
  await page.getByText('Android is starting').waitFor(); const screen = page.getByLabel('Screen of the phone')
  await screen.waitFor({ timeout: 120_000 })
  // The video has come when the picture is no longer empty.
  await expect.poll(() => screen.evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 400) if (d[i]! + d[i + 1]! + d[i + 2]! > 60) n++; return c.width > 600 && n > 100 }), { timeout: 20_000 }).toBe(true)

  // Goes by what it was shown, as a model does: a tap can get lost while an app opens, and a field can move.
  const search = (b: any): any => {
    const seen: string = b.messages.at(-1).content, ref = (what: RegExp) => Number(what.exec(seen)?.[1])
    if (/Field "batt/i.test(seen)) return model.script.shift()
    model.script.unshift(search)
    const field = ref(/\[(\d+)\] Field/), entry = ref(/\[(\d+)\] \w+ "Search settings/i)
    return [field ? { tool: 'android_type', args: { ref: field, text: 'batt' } } : entry ? { tool: 'android_tap', args: { ref: entry } } : { tool: 'android_look', args: {} }]
  }
  model.script = [[{ tool: 'android_open', args: { app: 'settings' } }], search, [{ tool: 'android_type', args: { text: 'Größe 電池', replace: true } }], [{ tool: 'android_look', args: { picture: true } }], [{ tool: 'android_key', args: { key: 'home' } }], 'Done.']
  await send(page, 'Look for the battery.')
  await page.locator('.approval').getByText('Use Settings on Android').waitFor({ timeout: 20_000 }); await page.locator('.approval').getByRole('button', { name: 'Allow this in this thread' }).waitFor(); await page.locator('.approval').getByRole('button', { name: 'Always allow' }).click()
  await page.locator('.android-hand').first().waitFor({ timeout: 20_000 }); snap('android-agent')
  // Nothing else is asked, also not for the search of the settings.
  await waitIdle(page, 30_000)
  const said = model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
  expect(said.at(-4)).toMatch(/Field "batt/i); expect(said.at(-3)).toContain('Größe 電池'); expect(said.at(-2)).toMatch(/1000x1000/); expect(last()).toMatch(/App: com\.(android|google\.android\.apps)\.\w*launcher/)

  // By hand: a swipe up on the start screen shows all apps, a tap opens one.
  const box = (await screen.boundingBox())!, at = (x: number, y: number) => [box.x + x * box.width, box.y + y * box.height] as const
  await page.mouse.move(...at(.5, .8)); await page.mouse.down(); await page.mouse.move(...at(.5, .2), { steps: 12 }); await page.mouse.up(); await page.waitForTimeout(1200)
  snap('android-by-hand')
  // The name in the bar follows what is opened by hand.
  await page.getByRole('button', { name: 'Home', exact: true }).click(); await page.waitForTimeout(1500)
  await page.mouse.click(...at(.38, .79)); await expect.poll(() => page.locator('.android .bar').innerText(), { timeout: 8000 }).toContain('Messag')
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  // On its side it keeps its shape.
  const more = async (item: string) => { await page.getByRole('button', { name: 'More for Android' }).click(); await page.getByRole('menuitem', { name: item }).click() }
  const shape = () => screen.evaluate((c: HTMLCanvasElement) => { const r = c.getBoundingClientRect(); return { is: r.width / r.height, should: c.width / c.height } })
  const same = async (wide: boolean) => { await expect.poll(async () => (await shape()).should > 1, { timeout: 10_000 }).toBe(wide); const s = await shape(); expect(s.is / s.should).toBeCloseTo(1, 1) }
  await same(false); await more('Turn it on its side'); await same(true); snap('android-on-its-side'); await more('Turn it upright'); await same(false)
  // Locked while it still turns, no black picture comes. A click has to wake it all the same.
  await more('Lock or wake'); await page.waitForTimeout(1500); await screen.click({ position: { x: 20, y: 200 } }); await page.waitForTimeout(1200); await page.mouse.click(...at(.38, .79)); await expect.poll(() => page.locator('.android .bar').innerText(), { timeout: 8000 }).toContain('Messag')
  await page.getByRole('button', { name: 'Home', exact: true }).click(); await page.waitForTimeout(2500)
  // Locked it is black. A click wakes it.
  const dark = () => screen.evaluate((c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.every((v, i) => i % 4 === 3 || v < 9))
  await more('Lock or wake'); await expect.poll(dark, { timeout: 8000 }).toBe(true); await screen.click(); await expect.poll(dark, { timeout: 8000 }).toBe(false)
  await page.getByRole('button', { name: 'More for Android' }).click(); await page.getByRole('menuitem', { name: 'Put away' }).click(); await page.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 40_000 })
  const began = Date.now(); await page.getByRole('button', { name: 'Start', exact: true }).click(); await screen.waitFor({ timeout: 60_000 }); console.log(`Resumed in ${Date.now() - began} ms`)
}, 240_000)

/** LIVE_LLAMA=http://127.0.0.1:8084: a real model uses the phone, by the list and by sight. */
it.skipIf(!there || !process.env.LIVE_LLAMA)('is used by a real model', async () => {
  a = await launch({ providers: [{ id: 'llama', name: 'llama', kind: 'llama-server', options: { baseUrl: process.env.LIVE_LLAMA } }], defaultEffort: 'low', defaultModel: { providerId: 'llama', model: process.env.LIVE_MODEL ?? (await (await fetch(`${process.env.LIVE_LLAMA}/v1/models`)).json()).data[0].id }, android: { on: true, camera: 'made-up' } })
  const { page } = a, screen = page.getByLabel('Screen of the phone')
  await newThread(page); await openPane(page, 'Android'); await page.getByRole('button', { name: 'Start', exact: true }).click(); await screen.waitFor({ timeout: 120_000 }); await page.waitForTimeout(1500)
  const thread = () => { const dir = path.join(a.data, 'threads'); return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')))[0] }
  const ask = async (text: string) => {
    const began = Date.now(), had = began && existsSync(path.join(a.data, 'threads')) && thread()?.messages.length || 0
    await send(page, text); await page.waitForTimeout(1500)
    for (let quiet = 0; quiet < 3 && Date.now() - began < 130_000;) {
      const yes = page.locator('.approval').getByRole('button', { name: /^Allow/ }).first()
      if (await yes.isVisible()) { console.log('ASKED', (await page.locator('.approval').innerText()).split('\n').slice(0, 3).join(' | ')); await yes.click() }
      quiet = (await page.getByRole('button', { name: 'Stop', exact: true }).isVisible()) ? 0 : quiet + 1
      await page.waitForTimeout(500)
    }
    await page.waitForTimeout(900)
    const news = thread().messages.slice(had)
    console.log(`${Math.round((Date.now() - began) / 1000)} s\n` + news.flatMap((m: any) => [...(m.toolCalls ?? []).map((c: any) => `  ${c.name} ${typeof c.args === 'string' ? c.args : JSON.stringify(c.args ?? c.arguments)}`), ...(m.role === 'tool' && /^(Error|There|That|The screen)/.test(m.text) ? [`  -> ${m.text.slice(0, 200)}`] : []), ...(m.role === 'assistant' && m.text ? [`  SAID ${m.text.slice(0, 400)}`] : [])]).join('\n'))
  }
  const light = () => screen.evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) n += d[i]! + d[i + 1]! + d[i + 2]!; return Math.round(n / (d.length / 4) / 3) })
  await ask('On the Android phone, open the settings and turn on the dark theme. Stay on that page, and tell me which Android version the phone has if you see it on the way.')
  const shown = await light(); console.log('BRIGHTNESS', shown); expect(thread().messages.some((m: any) => m.role === 'tool' && /"[^"]*Dark theme[^"]*" \(on/i.test(m.text))).toBe(true); expect(shown).toBeLessThan(90)
  await ask('Now go to the home screen of the phone, take a look with a picture, and tap the camera icon by its x and y in the picture, not by its number. Look again, and tell me in one sentence what opened.')
  snap('android-qwen-by-sight'); const all = thread().messages, tap = all.findIndex((m: any) => (m.toolCalls ?? []).some((c: any) => c.name === 'android_tap' && /"x"/.test(JSON.stringify(c).replaceAll('\\\\', ''))))
  // The first tap by sight has to be the right one, so what follows it is already the camera.
  expect(tap).toBeGreaterThan(0); expect(all.slice(tap).find((m: any) => m.role === 'tool').text).toContain('com.android.camera2')
}, 330_000)

const SETUP = { on: true, idle: 10, screen: 'phone', language: 'de-DE', location: '48.137, 11.575', network: 'slow', animations: false, camera: 'made-up' }
it.skipIf(!there)('follows the options, and has a shell, sound and a terminal', async () => {
  a = await launch({ ...model.settings(), android: SETUP })
  const { page } = a, screen = page.getByLabel('Screen of the phone')
  await newThread(page); await openPane(page, 'Android'); await page.getByRole('button', { name: 'Start', exact: true }).click(); await screen.waitFor({ timeout: 120_000 })
  await page.evaluate(() => { const w = window as any; w.heard = 0; w.zeroth.onFrame((f: any) => { if (f.sound) w.heard += f.data.length }) })
  const shell = (command: string) => [{ tool: 'android_shell', args: { command } }]
  model.script = [shell('wm size; getprop persist.sys.locale; settings get global window_animation_scale; settings get global ingress_rate_limit_bytes_per_second; cmd connectivity airplane-mode; exit 3'), shell('cmd media_session volume --stream 3 --set 10; input keyevent 24'), [{ tool: 'android_open', args: { app: 'camera2' } }], [{ tool: 'android_look', args: { picture: true } }], [{ tool: 'android_key', args: { key: 'home' } }], 'Done.']
  await send(page, 'Look around in the shell.')
  for (let i = 0; i < 60 && !model.requests.at(-1)?.messages.some((m: any) => m.content === 'Done.') && !(i > 3 && await page.locator('[data-status=idle]').isVisible()); i++) { const yes = page.locator('.approval').getByRole('button', { name: 'Allow this in this thread' }); if (await yes.isVisible()) { console.log('ASKED', (await page.locator('.approval h3').innerText())); await yes.click() } await page.waitForTimeout(500) }
  const said = model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content).slice(0, 1500))); console.log(said[0]); expect(said[0]).toMatch(/1080x2400[^]*de-DE[^]*\n0(\.0)?\n[^]*250000[^]*exit code 3/); expect(said[2]).toContain('com.android.camera2')
  snap('android-options-camera')
  console.log('HEARD', await page.evaluate(() => (window as any).heard))
  await page.getByRole('button', { name: 'More for Android' }).click(); snap('android-menu'); await page.getByRole('menuitem', { name: 'Turn it on its side' }).click()
  await expect.poll(() => screen.evaluate((c: HTMLCanvasElement) => c.width > c.height), { timeout: 15_000 }).toBe(true); await page.waitForTimeout(500); snap('android-turned')
  await page.getByRole('button', { name: 'More for Android' }).click(); await page.getByRole('menuitem', { name: 'Terminal in the phone' }).click(); await page.waitForTimeout(1500)
  await page.keyboard.type('id; uname -m\n'); await page.waitForTimeout(1500); snap('android-terminal'); expect(await page.locator('.xterm').last().innerText()).toMatch(/uid=2000\(shell\)[^]*x86_64|x86_64/)
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('zeroth:android-options'))); await page.getByLabel('Version of Android').waitFor(); await page.waitForTimeout(2500); snap('android-options'); console.log('SYSTEMS', (await page.getByLabel('Version of Android').innerText()).split('\n').length)
  await page.getByLabel('Screen', { exact: true }).selectOption('tablet'); await page.getByText('Some of what you changed needs a new start').waitFor({ timeout: 5000 })
}, 200_000)

/** SYSTEM=android-36/google_apis_playstore fetches that version and starts its phone. */
it.skipIf(!there || !process.env.SYSTEM)('changes to another version of Android', async () => {
  a = await launch({ ...model.settings(), android: { on: true, system: process.env.SYSTEM } })
  const { page } = a, began = Date.now(), say = (what: string) => console.log(`${Math.round((Date.now() - began) / 1000)} s ${what}`)
  await newThread(page); await openPane(page, 'Android'); await page.getByText(/comes from Google/).waitFor({ timeout: 30_000 }).then(async () => { snap('android-other-version'); await page.getByRole('button', { name: 'Agree and set up' }).click() }, () => say('is here already'))
  await page.getByRole('button', { name: 'Start', exact: true }).click({ timeout: 200_000 }); say('fetched'); await page.getByLabel('Screen of the phone').waitFor({ timeout: 200_000 }); say('started')
  model.script = [[{ tool: 'android_open', args: {} }], [{ tool: 'android_shell', args: { command: 'getprop ro.build.version.release; id -un; pm list packages com.android.vending' } }], [{ tool: 'android_look', args: { picture: true } }], 'Done.']
  await send(page, 'Which apps are there?')
  for (let i = 0; i < 40 && !(i > 3 && await page.locator('[data-status=idle]').isVisible()); i++) { const yes = page.locator('.approval').getByRole('button', { name: 'Allow this in this thread' }); if (await yes.isVisible()) await yes.click(); await page.waitForTimeout(500) }
  console.log(model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content).join('\n----\n').slice(0, 2500)); await page.waitForTimeout(1500); snap('android-google-play')
}, 480_000)

/**
 * ARM_APK=/path/to/an.apk that is made for ARM only, on a phone whose Android runs only x86: fetches the version that runs both (2.5 GB).
 * XDG_CACHE_HOME can name another place for everything fetched, so that the one in use stays as it is.
 */
it.skipIf(!there || !process.env.ARM_APK)('copies files, and changes to a version that runs an app made for ARM', async () => {
  a = await launch({ ...model.settings(), android: { on: true, system: process.env.PLAIN ?? '' } }); const { page } = a, began = Date.now(), say = (...what: unknown[]) => console.log(`${Math.round((Date.now() - began) / 1000)} s`, ...what)
  copyFileSync(process.env.ARM_APK!, path.join(a.workspace, 'app.apk')); writeFileSync(path.join(a.workspace, "it's a note.txt"), 'from here')
  await newThread(page); await openPane(page, 'Android'); await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.getByLabel('Screen of the phone').waitFor({ timeout: 120_000 }); say('started')
  // By hand it is offered, and can be refused.
  await page.evaluate((file) => (window as any).zeroth.invoke('androidInstall', [file]), path.join(a.workspace, 'app.apk'))
  await page.getByText(/app\.apk is made for ARM phones/).waitFor({ timeout: 30_000 }); say(await page.locator('.android .notice').innerText()); snap('android-arm-offer'); await page.getByRole('button', { name: 'Not now' }).click(); await page.locator('.android .notice').waitFor({ state: 'detached' })
  await page.evaluate((file) => (window as any).zeroth.invoke('androidPut', [file]), path.join(a.workspace, 'README.md'))
  model.script = [[{ tool: 'android_file', args: { do: 'put', file: "it's a note.txt" } }], [{ tool: 'android_shell', args: { command: 'ls /sdcard/Download; cat /sdcard/Download/it*' } }], [{ tool: 'android_file', args: { do: 'get', phone: "/sdcard/Download/it's a note.txt", file: 'back/again.txt' } }], [{ tool: 'android_file', args: { do: 'put', file: 'README.md', phone: '/sdcard/../data/app/x' } }], [{ tool: 'android_app', args: { do: 'install', file: 'app.apk' } }], [{ tool: 'android_open', args: {} }], 'Done.']
  await send(page, 'Bring the files over, and install the app.')
  const said = () => model.requests.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content)
  for (let i = 0; i < 700 && said().length < 6; i++) { const yes = page.locator('.approval').getByRole('button', { name: /^Allow/ }).first(); if (await yes.isVisible()) { say('ASKED', (await page.locator('.approval').innerText()).split('\n').slice(0, 4).join(' | ')); if (/ARM/.test(await page.locator('.approval').innerText())) snap('android-arm-asked'); await yes.click(); await page.waitForTimeout(300) } if (i === 60) snap('android-arm-fetching'); await page.waitForTimeout(400) }
  say(said().map((x: string) => x.slice(0, 400)).join('\n---\n'))
  expect(said()[1]).toMatch(/README\.md[^]*from here/); expect(readFileSync(path.join(a.workspace, 'back/again.txt'), 'utf8')).toBe('from here'); expect(said()[3]).toContain('below /sdcard'); expect(said()[4]).toMatch(/The phone now runs .*Installed/)
  const app = /Installed ([\w.]+)\. Open/.exec(said()[4])![1]!; model.script = [[{ tool: 'android_open', args: { app } }], [{ tool: 'android_shell', args: { command: `sleep 5; pidof ${app}; logcat -d -b crash -t 20` } }], [{ tool: 'android_look', args: {} }], 'Done.']
  await send(page, 'Open it.'); const had = said().length
  for (let i = 0; i < 100 && said().length < had + 3; i++) { const yes = page.locator('.approval').getByRole('button', { name: /^Allow/ }).first(); if (await yes.isVisible()) await yes.click(); await page.waitForTimeout(500) }
  say(said().slice(had).map((x: string) => x.slice(0, 700)).join('\n---\n')); snap('android-arm-app'); expect(said()[had + 1]).toMatch(/^\d+/)
}, 480_000)

it.skipIf(!there)('is known to the agent without opening its tab', async () => {
  a = await launch({ ...model.settings(), android: { on: true } }); await newThread(a.page)
  model.script = ['Yes.']; await send(a.page, 'Is there a phone?'); await a.page.getByText('Yes.', { exact: true }).waitFor()
  expect(model.requests[0].tools.map((t: any) => t.function.name)).toContain('android_open')
})

/** After the test above: takes that version away again, and only that one. */
it.skipIf(!there || !process.env.SYSTEM)('removes a version', async () => {
  a = await launch({ ...model.settings(), android: { on: true, system: process.env.SYSTEM } }); const { page } = a
  const systems = async () => (await page.evaluate(async () => (await (window as any).zeroth.invoke('androidSystems', [])).value)).filter((s: any) => s.here).map((s: any) => s.id) as string[], before = await systems()
  expect(before).toContain(process.env.SYSTEM); page.on('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: 'Settings' }).first().click(); await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Android' }).click()
  await page.getByRole('button', { name: 'Remove this version' }).click(); await expect.poll(systems, { timeout: 30_000 }).toEqual(before.filter((s) => s !== process.env.SYSTEM))
  // The one that is still here is used from then on.
  await expect.poll(() => page.evaluate(async () => (await (window as any).zeroth.invoke('androidState', [])).value.ready), { timeout: 10_000 }).toBe(true); await page.waitForTimeout(500); snap('android-version-removed'); await page.getByText('Best that is here: ').first().waitFor({ state: 'attached' })
}, 90_000)
