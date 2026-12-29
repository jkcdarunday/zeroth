import type { AndroidHand } from '../../shared/android'
import { type Shown, type Sight, fit, hint, partOf, shareOf } from '../sight'
import { locate } from '../tools/paths'
import { SAVE, toSave } from '../tools/savePicture'
import { authorizeWrite, readable } from '../tools/workspace'
import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { type Tool, type ToolContext, type ToolResult, clip, optNum, str } from '../tools/types'
import { nap } from '../../extension-api/programs'
import { DOWNLOADS, ForArm, type Phone, phonePath } from './phone'
import { type Ref, describe } from './screen'

const s = (description: string) => ({ type: 'string', description }), n = (description: string) => ({ type: 'number', description })
const KEYS: Record<string, number> = { back: 4, home: 3, recent: 187, enter: 66, delete: 67, tab: 61, up: 19, down: 20, left: 21, right: 22, search: 84, menu: 82, volume_up: 24, volume_down: 25, wake: 224 }
/** Parts of Android itself, which come with every app. */
const SYSTEM = /^(android|com\.android\.(systemui|launcher\d*|inputmethod\.latin|permissioncontroller|packageinstaller|intentresolver)|com\.google\.android\.(apps\.nexuslauncher|inputmethod\.latin|permissioncontroller|packageinstaller))$/
const label = (a: { app: string; name: string }) => (a.name === a.app ? a.app : `${a.name} (${a.app})`)
const PACKAGE = /^[A-Za-z]\w*(\.\w+)+$/

export interface Watcher {
  /** Says who has it when another thread is working on the phone. */ hold(threadId: string): string | undefined
  hand(threadId: string, h: AndroidHand): void
}

/** Characters of a command's output that the model gets. */
const MOST = 20_000
/** Which file is meant when one is copied from the phone. Models leave out the place, or give it as the file in the workspace. */
export function wanted(file: string, phone?: string): { from: string; to: string } {
  if (phone === undefined && /^\/(sdcard|storage)\//.test(file)) return { from: file, to: path.posix.basename(file) }
  const from = phone ?? DOWNLOADS
  // A folder is copied whole only when both are folders. Otherwise all of it would end up below the name of the file.
  return { from: from.endsWith('/') && !file.endsWith('/') ? from + path.posix.basename(file.replaceAll('\\', '/')) : from, to: file }
}

/** Stands in while there is no phone, so that the agent leads to setting it up instead of looking for one with adb. */
export const noPhone = (why: () => string, show: (threadId: string) => void): Tool => ({
  name: 'android_open',
  description: 'Use the Android phone inside Zeroth. It is not ready yet: this shows the user where to set it up. Unless the user says otherwise, "the phone" or "the Android device" is this one; adb does not see it.',
  parameters: { type: 'object', properties: {} },
  async run(_, ctx) {
    show(ctx.threadId)
    return { text: `The phone cannot be used yet. ${why()} The user now sees the panel "Android" beside the chat, where that is done. Tell them so and end your turn; the phone is there for your next one. Do not look for another device.` }
  },
})

/** On the phone, localhost is the phone itself. What runs on this computer, or in the container of the project, is found under another address there. */
export async function fromPhone(link: string, reach: (url: string) => Promise<string>): Promise<string> {
  const local = /^(https?:\/\/)(localhost|127\.0\.0\.1|\[::1\]|10\.0\.2\.2)(?=[:/?#]|$)/i
  if (!local.test(link)) return link
  return (await reach(link.replace(local, '$1localhost'))).replace(local, (_, scheme: string) => `${scheme}10.0.2.2`)
}
export function androidTools(phone: Phone, sight: () => Sight, shell: boolean, watch: Watcher): Tool[] {
  /** What the model was told last. Its numbers mean these, whatever is on the screen by now. */
  let told: Ref[] = []
  let size = { width: 720, height: 1280 }, shown: (Shown & { of: typeof size }) | undefined

  const read = async (signal: AbortSignal) => {
    const seen = await phone.screen(signal)
    // It can be turned.
    size = { width: Math.max(...seen.windows.map((w) => w.b[2]), 1), height: Math.max(...seen.windows.map((w) => w.b[3]), 1) }
    return describe(seen, size)
  }
  const begin = async (ctx: ToolContext) => { await phone.start(); await phone.unlock(ctx.signal) }
  /** What was on the screen before the last action. */
  let before = ''
  /** Waits until something has come of an action, for a few seconds at most, and then until it is quiet. */
  const settled = async (signal: AbortSignal) => {
    const until = Date.now() + 2500, late = Date.now() + 8000
    let now = await read(signal)
    while (now.text === before && Date.now() < until) { await nap(80); signal.throwIfAborted(); now = await read(signal) }
    // An app that opens for the first time shows nothing for a while.
    // While a screen opens it is empty, or half there: it has to be the same twice.
    const soon = Date.now() + 4000
    for (let last = ''; ;) {
      last = now.text
      await phone.ask('idle', { quiet: 300, most: 2500 }, signal); now = await read(signal)
      if (Date.now() > (now.app ? soon : late) || (now.app && now.refs.length && now.text === last)) break
    }
    before = now.text
    return now
  }
  const show = async (ctx: ToolContext, note: string, picture = false): Promise<ToolResult> => {
    let seen = await settled(ctx.signal)
    // An action can lead into another app, whose content is not told before the user agrees.
    if (await allow(ctx, seen.app, 'See what it shows')) { await ready(ctx, 'See what it shows'); seen = await settled(ctx.signal) }
    told = seen.refs
    const { text, app } = seen, head = `${note}${app ? `App: ${app}\n` : ''}`
    if (!picture) return { text: head + text }
    const g = sight(), into = fit(size.width, size.height, g), shot = await phone.ask<{ base64: string }>('shot', { quality: 85, ...into }, ctx.signal)
    shown = { ...into, of: size }
    return { text: `${head}${hint(into, g)}\n${text}`, images: [{ mime: 'image/jpeg', base64: shot.base64, ...partOf(into) }] }
  }
  /** Whether the user had to be asked, which takes time in which the screen can change. */
  const allow = async (ctx: ToolContext, app: string | undefined, what: string): Promise<boolean> => {
    if (!app || SYSTEM.test(app)) return false
    // The search of the settings is a package of its own.
    if (/^com\.(google\.)?android\.settings\.intelligence$/.test(app)) app = 'com.android.settings'
    if (ctx.appBlocked(app)) throw new Error(`The user lets no agent use ${app}. Do not try another way.`)
    const key = `android ${app}`
    if (ctx.remembered(key)) return false
    const name = await phone.nameOfApp(app)
    await ctx.approve(`Use ${name} on Android`, name === app ? what : `${what}\n${app}`, { origin: key, app })
    return true
  }
  /** Makes sure that the app in front is one the user has allowed, also after the question. */
  const ready = async (ctx: ToolContext, what: string) => {
    for (let i = 0; i < 4; i++) {
      const { app } = await read(ctx.signal)
      if (!(await allow(ctx, app, what)) || (await read(ctx.signal)).app === app) return
    }
    throw new Error('Another app keeps coming to the front. Look again with android_look.')
  }
  const target = async (ctx: ToolContext, args: Record<string, unknown>): Promise<{ x: number; y: number; name: string }> => {
    if (args.ref !== undefined) {
      const number = Number(String(args.ref).replace(/[[\]\s]/g, '')), was = told.find((r) => r.n === number)
      if (!was) throw new Error(`There is no [${String(args.ref)}] on the screen now. Look again with android_look.`)
      // The screen can have moved since the model saw it.
      const find = async () => { const now = (await read(ctx.signal)).refs.filter((r) => r.app === was.app && r.name === was.name && r.edit === was.edit); return now.find((r) => r.b.every((v, i) => v === was.b[i])) ?? (now.length === 1 ? now[0] : undefined) }
      let at = await find()
      // While something moves, the phone can describe nothing for a moment.
      if (!at) { await phone.ask('idle', { quiet: 300, most: 1500 }, ctx.signal); at = await find() }
      if (!at) throw new Error(`The screen has changed since then. Now it shows:\n${(await show(ctx, '')).text}`)
      return at
    }
    const x = optNum(args, 'x'), y = optNum(args, 'y')
    if (x === undefined || y === undefined) throw new Error('Give ref, or x and y from the last picture.')
    if (!shown) throw new Error('Get a picture first, with android_look and picture.')
    await read(ctx.signal)
    if (shown.of.width !== size.width || shown.of.height !== size.height) throw new Error('The screen was turned or changed its size since the last picture, so nothing was tapped. Get a new one with android_look and picture.')
    const at = shareOf(x, y, shown, sight())
    return { x: Math.round(at.x * size.width), y: Math.round(at.y * size.height), name: '' }
  }
  const hand = (ctx: ToolContext, x: number, y: number, to?: { x: number; y: number }) => watch.hand(ctx.threadId, { x: x / size.width, y: y / size.height, ...(to && { to: { x: to.x / size.width, y: to.y / size.height } }) })

  const tools: Tool[] = [
    {
      name: 'android_open',
      description: 'Open an app on the Android phone inside Zeroth, which is started if needed. Without app, lists the apps. Unless the user says otherwise, "the phone" or "the Android device" is this one; adb does not see it.',
      parameters: { type: 'object', properties: { app: s('Its name or package, such as Settings or com.android.settings'), link: s('A link to open instead, such as https://… or geo:…. A page on this computer needs a server, and opens as http://localhost:PORT/…; files do not open this way') } },
      async run(args, ctx) {
        await begin(ctx); ctx.signal.throwIfAborted()
        let link = args.link === undefined ? '' : str(args, 'link').trim()
        if (link) {
          if (/^file:/i.test(link)) throw new Error('Files do not open as a link on the phone. For a page of the project, start a server in its folder, such as python3 -m http.server 8000, and open http://localhost:8000/… here.')
          link = await fromPhone(link, ctx.reachUrl)
          if (!/^[a-z][a-z0-9+.-]*:[^\s'"\\`<>]+$/i.test(link) || /^(content|intent|javascript):/i.test(link)) throw new Error('That is not a link that can be opened.')
          await ctx.approve('Open a link on Android', link)
          const out = await phone.shell(`am start -W -a android.intent.action.VIEW -d '${link}'`, 20_000, ctx.signal)
          if (/unable to resolve|Error:/i.test(out)) throw new Error('No app on the phone opens this kind of link.')
          return show(ctx, 'Opened. ')
        }
        const all = await phone.apps(ctx.signal), wanted = args.app === undefined ? '' : str(args, 'app').trim().toLowerCase()
        if (!wanted) return { text: all.map(label).join('\n') }
        const hit = all.find((a) => a.app.toLowerCase() === wanted) ?? all.find((a) => a.name.toLowerCase() === wanted) ?? all.find((a) => a.app.toLowerCase().split('.').includes(wanted)) ?? all.find((a) => a.app.toLowerCase().includes(wanted))
        if (!hit) throw new Error(`There is no such app. There are:\n${all.map(label).join('\n')}`)
        await allow(ctx, hit.app, 'Open it')
        await phone.shell(`am start -W -n '${hit.start.replace(/[^\w./$]/g, '')}'`, 20_000, ctx.signal)
        return show(ctx, 'Opened. ')
      },
    },
    {
      name: 'android_look',
      description: 'See what is on the screen of the phone: text, and what can be tapped with numbers like [12]. With picture you get a picture too, for games, maps and anything that the list leaves out.',
      parameters: { type: 'object', properties: { picture: { type: 'boolean' }, save: SAVE } },
      async run(args, ctx) {
        const save = await toSave(ctx, args, 'the phone')
        await begin(ctx); await ready(ctx, 'See what it shows'); before = ''
        const seen = await show(ctx, '', args.picture === true)
        return save ? { ...seen, text: await save(Buffer.from((await phone.ask<{ base64: string }>('shot', {}, ctx.signal)).base64, 'base64')) + seen.text } : seen
      },
    },
    {
      name: 'android_tap',
      description: 'Tap something on the phone, by its number or at a point of the last picture.',
      parameters: { type: 'object', properties: { ref: n('Its number from the newest list'), x: n('Point in the last picture'), y: n('Point in the last picture'), long: { type: 'boolean', description: 'Hold it' } } },
      async run(args, ctx) {
        await begin(ctx); await ready(ctx, 'Tap and type in it')
        const at = await target(ctx, args); ctx.signal.throwIfAborted()
        hand(ctx, at.x, at.y)
        await phone.ask('tap', { x: at.x, y: at.y, ms: args.long === true ? 800 : 50 }, ctx.signal)
        return show(ctx, `Tapped${at.name ? ` "${at.name}"` : ''}. `)
      },
    },
    {
      name: 'android_type',
      description: 'Type text on the phone. With ref, into that field; otherwise into the active one.',
      parameters: { type: 'object', properties: { text: s('Text'), ref: n('Number of the field'), replace: { type: 'boolean', description: 'Instead of what is in it' }, enter: { type: 'boolean', description: 'Press Enter after it' } }, required: ['text'] },
      async run(args, ctx) {
        await begin(ctx); await ready(ctx, 'Tap and type in it')
        if (args.ref !== undefined) {
          const at = await target(ctx, args)
          hand(ctx, at.x, at.y); await phone.ask('tap', { x: at.x, y: at.y }, ctx.signal); await phone.ask('idle', { quiet: 200, most: 1500 }, ctx.signal)
        }
        await phone.ask('text', { text: clip(str(args, 'text'), 5000), replace: args.replace === true }, ctx.signal)
        if (args.enter === true) await phone.ask('key', { code: 66 }, ctx.signal)
        return show(ctx, 'Typed. ')
      },
    },
    {
      name: 'android_swipe',
      description: 'Swipe on the phone. Up shows what is further down. With ref, on that element.',
      parameters: { type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, ref: n('Its number') }, required: ['direction'] },
      async run(args, ctx) {
        const dir = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[str(args, 'direction')]
        if (!dir) throw new Error('direction must be up, down, left or right.')
        await begin(ctx); await ready(ctx, 'Swipe in it')
        const at = args.ref === undefined ? { x: size.width / 2, y: size.height / 2 } : await target(ctx, args), far = { x: dir[0]! * size.width * .3, y: dir[1]! * size.height * .28 }
        const from = { x: at.x - (args.ref === undefined ? far.x : 0), y: at.y - (args.ref === undefined ? far.y : 0) }, to = { x: Math.min(size.width - 2, Math.max(1, at.x + far.x)), y: Math.min(size.height - 2, Math.max(1, at.y + far.y)) }
        hand(ctx, from.x, from.y, to)
        await phone.ask('swipe', { ...from, x2: to.x, y2: to.y, ms: 350 }, ctx.signal)
        return show(ctx, 'Swiped. ')
      },
    },
    {
      name: 'android_key',
      description: `Press a key of the phone: ${Object.keys(KEYS).join(', ')}.`,
      parameters: { type: 'object', properties: { key: { type: 'string', enum: Object.keys(KEYS) } }, required: ['key'] },
      async run(args, ctx) {
        const code = KEYS[str(args, 'key')]
        if (!code) throw new Error(`There are ${Object.keys(KEYS).join(', ')}.`)
        await begin(ctx)
        if (![3, 4, 187, 224].includes(code)) await ready(ctx, 'Tap and type in it')
        await phone.ask('key', { code }, ctx.signal)
        return show(ctx, 'Pressed. ')
      },
    },
    {
      name: 'android_app',
      description: 'Install an APK file from the workspace, read the log of an app, stop it, clear its data or remove it. APK files for ARM are fine: where needed, the user is offered a version of Android that runs them.',
      parameters: { type: 'object', properties: { do: { type: 'string', enum: ['install', 'log', 'stop', 'clear', 'remove'] }, file: s('APK, relative to the workspace'), app: s('Package') }, required: ['do'] },
      async run(args, ctx) {
        const what = str(args, 'do')
        if (what === 'install') {
          const { abs, rel } = await locate(ctx.workspace, str(args, 'file'), ctx.folders)
          if (!/\.apk$/i.test(abs)) throw new Error('Only APK files can be installed.')
          await ctx.approve('Install an app on Android', rel)
          await phone.start()
          const done = (app: string | undefined, more = '') => ({ text: `${more}${app ? `Installed ${app}. Open it with android_open.` : 'Installed. It took the place of an earlier version.'}` })
          try { return done(await phone.install(abs, ctx.signal)) } catch (e) {
            const to = e instanceof ForArm && (await phone.armSystem().catch(() => undefined))
            if (!to) throw e
            await ctx.approve('Change to an Android that runs ARM apps', `${rel} is made for ARM phones. ${to.name} runs those too${to.here ? ', and is on this computer already' : `. ${(to.bytes! / 1e9).toFixed(1)} GB are fetched from Google, under the licence of its Android SDK`}. It gets a phone of its own, so what is on this one stays here.`, { always: true })
            await phone.takeArm(ctx.signal)
            return done(await phone.install(abs, ctx.signal), `The phone now runs ${to.name}, with apps and files of its own. It translates ARM apps, which works for most but not for all: if this one ends or shows an error of its own, tell the user instead of looking for another way. `)
          }
        }
        const app = str(args, 'app')
        if (!PACKAGE.test(app)) throw new Error('app has to be the full name of a package, such as com.example.app.')
        await phone.start()
        if (what === 'log') {
          await allow(ctx, app, 'Read its log')
          const pid = (await phone.shell(`pidof -s ${app} || true`, undefined, ctx.signal)).trim()
          // A crash ends the process, so its last words are found by the name.
          const out = pid ? await phone.shell(`logcat -d -t 300 --pid=${pid}`, undefined, ctx.signal) : (await phone.shell('logcat -d -b crash -t 200', undefined, ctx.signal))
          return { text: `${pid ? '' : 'It is not running. The last crashes of all apps:\n'}${clip(out.trim(), 20_000) || '(nothing)'}` }
        }
        const command = { stop: `am force-stop ${app}`, clear: `pm clear ${app}`, remove: `pm uninstall ${app}` }[what]
        if (!command) throw new Error('do must be install, log, stop, clear or remove.')
        if (what === 'stop') await allow(ctx, app, 'Stop it'); else await ctx.approve(what === 'clear' ? 'Clear the data of an app on Android' : 'Remove an app from Android', app)
        return { text: (await phone.shell(command, undefined, ctx.signal)).trim() || 'Done.' }
      },
    },
  ]
  tools.push({
    name: 'android_file',
    description: 'Copy a file to the phone, or from it into the workspace. This is the only way; there is no adb. Apps are installed with android_app instead, right from the workspace.',
    parameters: { type: 'object', properties: { do: { type: 'string', enum: ['put', 'get'] }, file: s('File in the workspace'), phone: s(`Where on the phone, below /sdcard; with get, the file to copy. ${DOWNLOADS} if left out. A folder ends with /.`) }, required: ['do', 'file'] },
    async run(args, ctx) {
      const what = str(args, 'do'), at = args.phone === undefined ? DOWNLOADS : str(args, 'phone'), session = { key: 'android files', label: 'Allow copying to and from the phone in this thread' }
      phonePath(`${at}x`)
      if (what === 'put') {
        const { abs, rel } = await readable(ctx, str(args, 'file'))
        await ctx.approve('Copy a file to Android', `${rel}\nto ${at}`, { session })
        await phone.start()
        return { text: `Copied to ${await phone.put(abs, at, ctx.signal)}.` }
      }
      if (what !== 'get') throw new Error('do must be put or get.')
      const { from, to } = wanted(str(args, 'file'), args.phone === undefined ? undefined : at)
      phonePath(from)
      const { abs, rel } = await authorizeWrite(ctx, to, `From the phone: ${from}`)
      await ctx.approve('Copy a file from Android', `${from}\nto ${rel}`, { session })
      await phone.start(); await mkdir(path.dirname(abs), { recursive: true }); await phone.fetch(from, abs, ctx.signal).catch((e: Error) => {
        throw /does not exist|No such file/i.test(e.message) ? new Error(`There is no ${from} on the phone. Give the whole path in phone, such as /sdcard/${path.posix.basename(from)}. android_shell can look for it with ls.`) : e
      })
      return { text: `Copied ${(await stat(abs)).isDirectory() ? 'the folder ' : ''}${from} to ${rel}.` }
    },
  })
  if (shell) tools.push({
    name: 'android_shell',
    description: 'Run a command in the shell of the phone, for what the other tools cannot do: am, pm, dumpsys, input, settings, files of the phone. It is not the shell of the computer, which the phone reaches at 10.0.2.2.',
    parameters: { type: 'object', properties: { command: s('Command'), seconds: n('How long it may take, 20 if left out') }, required: ['command'] },
    async run(args, ctx) {
      const command = str(args, 'command')
      if (!ctx.remembered('android shell')) await ctx.approve('Use the shell of the Android phone', command, { origin: 'android shell' })
      await phone.start()
      // How it ended is told by the phone itself, since adb says it only by failing.
      const out = await phone.shell(`(${command}\n) 2>&1; echo "[exit code $?]"`, Math.min(300, Math.max(1, optNum(args, 'seconds') ?? 20)) * 1000, ctx.signal)
      const text = clip(out.trim(), MOST).replace(/\n?\[exit code 0\]$/, '') || '(nothing)'
      // Without this a model fetches files piece by piece as text, which fills its context.
      return { text: out.trim().length > MOST ? `${text}\n\n[Only the start and the end are shown. For all of it, write it to a file below /sdcard and copy that with android_file. Never print files that are not text.]` : text }
    },
  })
  return tools.map((t) => ({ ...t, run: async (args, ctx) => { const who = watch.hold(ctx.threadId); if (who) throw new Error(`Another thread is working on the phone: ${who}. Try again later.`); return t.run(args, ctx) } }))
}
