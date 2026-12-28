import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Bus, type Message, Variant } from './dbus'
import type { Desktop, Picture, Win } from './desktop'
import { charSym, keysym } from './keysyms'

// KDE Plasma on Wayland. KWin tells about windows through a script of ours, and the desktop portal passes on the mouse and
// keyboard, after KDE itself has asked the user.

const KWIN = 'org.kde.KWin', PORTAL = 'org.freedesktop.portal.Desktop', DESKTOP = '/org/freedesktop/portal/desktop', REMOTE = 'org.freedesktop.portal.RemoteDesktop'
const BUTTONS = { left: 0x110, right: 0x111, middle: 0x112 }
const STOP = 'zeroth-stop'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Seen { windows: { id: string; app: string; title: string; pid: number; x: number; y: number; width: number; height: number }[]; active: string; mouse: { x: number; y: number }; all: Box; main: Box }
interface Box { x: number; y: number; width: number; height: number }

// Qt's JavaScript has no object spread. Popups are in the list too, since they cover what is below them.
const LOOK = `
const box = (g) => ({ x: g.x, y: g.y, width: g.width, height: g.height });
const here = workspace.stackingOrder.filter((w) => !w.minimized && !w.deleted && !w.hidden && (w.onAllDesktops || w.desktops.some((d) => d === workspace.currentDesktop)));
const seen = {
  windows: here.map((w) => Object.assign(box(w.frameGeometry), { id: String(w.internalId).replace(/[{}]/g, ""), app: String(w.resourceClass || w.resourceName), title: String(w.caption), pid: w.pid })),
  active: workspace.activeWindow ? String(workspace.activeWindow.internalId).replace(/[{}]/g, "") : "",
  mouse: { x: workspace.cursorPos.x, y: workspace.cursorPos.y }, all: box(workspace.virtualScreenGeometry), main: box(workspace.screenOrder[0].geometry),
};`

export async function openKde(tokenFile: string): Promise<Desktop | string> {
  let bus: Bus
  try {
    bus = await Bus.open()
    await bus.call(KWIN, '/Scripting', 'org.freedesktop.DBus.Peer', 'Ping')
  } catch (e) { return `KDE could not be reached: ${(e as Error).message}` }

  const stopSecret = randomBytes(16).toString('hex')
  const answers = new Map<string, (text: string) => void>(), replies = new Map<string, any[]>(), listeners = new Map<string, (body: any[]) => void>()
  let session: Promise<string> | undefined, stop: (() => void) | undefined
  const onMessage = (m: Message) => {
    if (m.type === 1 && m.iface === 'zeroth.Desktop' && m.body[0] === stopSecret) stop?.()
    else if (m.type === 1 && m.iface === 'zeroth.Desktop') answers.get(String(m.body[0]))?.(String(m.body[1]))
    if (m.type === 4 && m.member === 'Response' && m.path) { const l = listeners.get(m.path); if (l) l(m.body); else replies.set(m.path, m.body) }
    if (m.type === 4 && m.member === 'Closed') session = undefined
  }
  /** So that KDE's question names Zeroth. It has to be the first call to the portal, and needs our menu entry to be installed. */
  const introduce = () => bus.call(PORTAL, DESKTOP, 'org.freedesktop.host.portal.Registry', 'Register', 'sa{sv}', ['zeroth', {}]).catch(() => {})
  bus.onMessage = onMessage
  await introduce()
  const connected = async () => {
    if (!bus.closed) return bus
    session = undefined
    bus = await Bus.open()
    bus.onMessage = onMessage
    await introduce()
    return bus
  }

  const load = async (b: Bus, name: string, code: string) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'zeroth-kwin-'))
    try {
      const file = path.join(dir, 'script.js')
      await writeFile(file, code, { mode: 0o600 })
      const [id] = await b.call(KWIN, '/Scripting', 'org.kde.kwin.Scripting', 'loadScript', 'ss', [file, name])
      if (id < 0) throw new Error('KDE did not take the script.')
      await b.call(KWIN, `/Scripting/Script${id}`, 'org.kde.kwin.Script', 'run')
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  const unload = (b: Bus, name: string) => b.call(KWIN, '/Scripting', 'org.kde.kwin.Scripting', 'unloadScript', 's', [name]).catch(() => {})
  /** Stays in KWin for as long as we run. One from an earlier run, or from before the connection was lost, calls nobody. */
  let stopOn: string | undefined
  const watchStop = async () => {
    const b = await connected()
    if (!stop || (stopOn === b.name && (await b.call(KWIN, '/Scripting', 'org.kde.kwin.Scripting', 'isScriptLoaded', 's', [STOP]))[0])) return
    await unload(b, STOP)
    await load(b, STOP, `registerShortcut("Zeroth: stop the agent", "Zeroth: stop the agent", "Ctrl+Alt+Esc", () => callDBus(${JSON.stringify(b.name)}, "/", "zeroth.Desktop", "answer", ${JSON.stringify(stopSecret)}, ""));`)
    stopOn = b.name
  }

  /** KWin only takes scripts from files, and they answer with a call to us. The secret keeps other programs from answering. */
  const script = async (body: string): Promise<string> => {
    const b = await connected(), secret = randomBytes(16).toString('hex'), name = `zeroth-${secret.slice(0, 12)}`
    try {
      const code = `const answer = (v) => callDBus(${JSON.stringify(b.name)}, "/", "zeroth.Desktop", "answer", ${JSON.stringify(secret)}, JSON.stringify(v));\n${body}`
      const answered = new Promise<string>((ok, no) => {
        const timer = setTimeout(() => no(new Error('KDE did not answer.')), 5000)
        answers.set(secret, (text) => { clearTimeout(timer); ok(text) })
      })
      answered.catch(() => {})
      await load(b, name, code)
      return await answered
    } finally {
      answers.delete(secret)
      await unload(b, name)
    }
  }
  const look = async () => JSON.parse(await script(`${LOOK}\nanswer(seen);`)) as Seen
  const isOwn = (w: Seen['windows'][number]) => w.pid === process.pid || /^zeroth$/i.test(w.app)
  const short = (id: string) => id.slice(0, 8)

  /** The portal answers later, with a signal. */
  const request = async (member: string, sig: string, args: (options: Record<string, Variant>) => unknown[], ms: number): Promise<Record<string, any>> => {
    const b = await connected()
    const [at] = await b.call(PORTAL, DESKTOP, REMOTE, member, sig, args({ handle_token: new Variant('s', `zeroth${randomBytes(6).toString('hex')}`) }))
    const [code, results] = replies.get(at) ?? await new Promise<any[]>((ok, no) => {
      const timer = setTimeout(() => { listeners.delete(at); void b.call(PORTAL, at, 'org.freedesktop.portal.Request', 'Close').catch(() => {}); no(new Error('KDE asked whether Zeroth may use the mouse and keyboard, and got no answer.')) }, ms)
      listeners.set(at, (body) => { clearTimeout(timer); listeners.delete(at); ok(body) })
    })
    replies.delete(at)
    if (code !== 0) throw new Error('KDE did not allow Zeroth to use the mouse and keyboard. The user decides that in a window of KDE.')
    return results
  }
  const begin = async (): Promise<string> => {
    const b = await connected()
    for (const [iface, member] of [['org.freedesktop.portal.Request', 'Response'], ['org.freedesktop.portal.Session', 'Closed']]) {
      await b.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'AddMatch', 's', [`type='signal',sender='${PORTAL}',interface='${iface}',member='${member}'`])
    }
    const { session_handle: id } = await request('CreateSession', 'a{sv}', (o) => [{ ...o, session_handle_token: new Variant('s', `zeroth${randomBytes(6).toString('hex')}`) }], 10_000)
    // KDE remembers a yes under this token, which works once and is then replaced.
    const token = await readFile(tokenFile, 'utf8').catch(() => '')
    await request('SelectDevices', 'oa{sv}', (o) => [id, { ...o, types: new Variant('u', 3), persist_mode: new Variant('u', 2), ...(token && { restore_token: new Variant('s', token) }) }], 10_000)
    const got = await request('Start', 'osa{sv}', (o) => [id, '', o], 120_000)
    if ((got.devices & 3) !== 3) throw new Error('KDE allowed only a part of mouse and keyboard, and both are needed.')
    if (got.restore_token) await writeFile(tokenFile, String(got.restore_token), { mode: 0o600 })
    return id as string
  }
  const input = async (member: string, sig: string, ...args: unknown[]) => {
    await connected()
    const own = (session ??= begin())
    const id = await own.catch((e) => { if (session === own) session = undefined; throw e })
    await bus.call(PORTAL, DESKTOP, REMOTE, member, `oa{sv}${sig}`, [id, {}, ...args])
  }
  const key = (sym: number, down: boolean) => input('NotifyKeyboardKeysym', 'iu', sym, down ? 1 : 0)
  const hold = (button: keyof typeof BUTTONS, down: boolean) => input('NotifyPointerButton', 'iu', BUTTONS[button], down ? 1 : 0)
  /** The portal moves by distances only, so look where the mouse went. */
  const move = async (x: number, y: number) => {
    for (let i = 0; i < 5; i++) {
      const { mouse } = await look(), dx = x - mouse.x, dy = y - mouse.y
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      await input('NotifyPointerMotion', 'dd', dx, dy)
      await wait(30)
    }
    throw new Error('The mouse did not get there. Someone may be moving it.')
  }

  return {
    async stopKey(pressed) { stop = pressed; await watchStop() },
    async prepare() { await watchStop(); await input('NotifyPointerMotion', 'dd', 0, 0) },
    async windows() { return (await look()).windows.map((w): Win => ({ id: short(w.id), app: w.app, title: w.title, x: w.x, y: w.y, width: w.width, height: w.height, own: isOwn(w) })) },
    async activate(id) { await script(`const w = workspace.stackingOrder.find((x) => String(x.internalId).replace("{", "").startsWith(${JSON.stringify(id)}));\nif (w) workspace.activeWindow = w;\nanswer(!!w);`) },
    async active() { return short((await look()).active) || undefined },
    move,
    async overOwn() {
      const { windows, mouse } = await look()
      const top = windows.findLast((w) => mouse.x >= w.x && mouse.y >= w.y && mouse.x < w.x + w.width && mouse.y < w.y + w.height)
      return !!top && isOwn(top)
    },
    async click(button, times) { for (let i = 0; i < times; i++) { if (i) await wait(80); await hold(button, true); await hold(button, false) } },
    async drag(x, y, button) { await hold(button, true); try { await wait(50); await move(x, y); await wait(50) } finally { await hold(button, false) } },
    async scroll(direction, steps) { for (let i = 0; i < steps; i++) { await input('NotifyPointerAxisDiscrete', 'ui', direction === 'up' || direction === 'down' ? 0 : 1, direction === 'up' || direction === 'left' ? -1 : 1); await wait(30) } },
    async type(text) { for (const c of text.replace(/\r\n?/g, '\n')) { await key(charSym(c), true); await key(charSym(c), false); await wait(8) } },
    async press(name) {
      const syms = name.split('+').map((k) => keysym(k)), down: number[] = []
      try { for (const s of syms) { await key(s, true); down.push(s) } } finally { for (const s of down.reverse()) await key(s, false) }
    },
    async picture(): Promise<Picture> {
      const dir = await mkdtemp(path.join(tmpdir(), 'zeroth-screen-'))
      try {
        const file = path.join(dir, 'screen.png')
        await new Promise<void>((ok, no) => execFile('spectacle', ['-b', '-n', '-f', '-o', file], { timeout: 20_000 }, (e) => (e ? no(new Error((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'Seeing the screen on KDE needs the program Spectacle.' : 'Spectacle could not take a picture of the screen.')) : ok())))
        const { all, main } = await look()
        return { png: await readFile(file).catch(() => { throw new Error('Spectacle could not take a picture of the screen.') }), of: all, main }
      } finally { await rm(dir, { recursive: true, force: true }) }
    },
  }
}
