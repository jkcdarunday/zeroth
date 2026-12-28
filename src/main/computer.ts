import { desktopCapturer, nativeImage, screen } from 'electron'
import { type Tool, type ToolContext, type ToolResult, optNum, str } from '../core/tools/types'
import type { ImageData } from '../shared/types'
import { locate } from '../core/tools/paths'
import { SAVE, toSave } from '../core/tools/savePicture'
import { type Shown, type Sight, fit, hint, partOf, shareOf } from '../core/sight'
import { framed } from './framed'
import { programs } from './programs'
import type { Box, Button, Desktop, Direction, Win } from './desktop'

// The agent on the user's desktop, for programs without another way in.

const OFF_LIMITS: [RegExp, string][] = [
  // Commands typed there would go around the sandbox and the approvals.
  [/term(inal|inator)?$|term\b|konsole|kitty|alacritty|wezterm|iterm2?|^(warp|hyper|tabby|rio|script editor|automator|shortcuts)$|^foot|tilix|ghostty|guake|yakuake|ptyxis|kgx|gnome\.console|cool-retro|^st$|^(cmd|powershell(_ise)?|pwsh|conhost|openconsole|mintty|wsl|bash|git-bash)$/i, 'is a terminal. Use the shell tool instead'],
  [/keepass|bitwarden|1password|seahorse|kwallet|gcr-prompter|polkit|pinentry|authenticat|ksecret|portal|^(CredentialUIBroker|consent|SecurityAgent|loginwindow|coreautha|coreauthd|universalAccessAuthWarn|UserNotificationCenter|CoreServicesUIAgent|Passwords|Keychain Access|System Settings|System Preferences|LogonUI|SecHealthUI)$/i, 'handles passwords or permissions. The user has to do that'],
  // What is typed there starts programs.
  [/^(StartMenuExperienceHost|SearchHost|SearchApp|SearchUI|ShellExperienceHost|PowerToys\.PowerLauncher|(org\.kde\.)?(plasmashell|krunner|kickoff)|gnome-shell|xfce4-panel|xfdesktop|lxqt-panel|rofi|wofi|fuzzel|dmenu|ulauncher|albert|Spotlight|Dock|Raycast|Alfred|LaunchBar|SystemUIServer|Control Cent(er|re)|ControlCenter|Notification Cent(er|re)|NotificationCenter|Launchpad|Siri)$/i, 'starts programs. Use the shell tool instead'],
]
export function offLimits(w: Pick<Win, 'app' | 'own' | 'terminal'>): string | undefined {
  // Otherwise the agent could answer its own approvals.
  if (w.own) return 'That is Zeroth itself, which you may not use.'
  if (w.terminal) return `${w.app || 'That'} is a terminal. Use the shell tool instead.`
  const hit = OFF_LIMITS.find(([re]) => re.test(w.app))
  return hit && `${w.app} ${hit[1]}.`
}
const MAC = process.platform === 'darwin'
/** Keys that leave the window, such as those that open menus of the desktop. */
export const keyProblem = (key: string, mac = MAC): string | undefined => (mac ? macProblem(key) : !/^[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*$/.test(key) ? `"${key}" is not a key. Write Return, Escape, Tab, ctrl+s or shift+Tab.`
  : /super|meta|hyper|ctrl\+alt|alt\+ctrl|alt\+f\d|(ctrl|control)\+(shift\+)?esc|alt\+(tab|escape|space)|xf86|^print$/i.test(key) ? `${key} belongs to the desktop, not to a window, and is not available.` : undefined)

const macProblem = (key: string) => {
  const parts = key.toLowerCase().replaceAll('command', 'cmd').replaceAll('control', 'ctrl').replaceAll('option', 'alt').split('+'), last = parts.pop()!, held = (...k: string[]) => k.every((x) => parts.includes(x))
  if (!/^[a-z0-9_]+$/.test(last) || parts.some((p) => !['cmd', 'ctrl', 'alt', 'shift'].includes(p))) return `"${key}" is not a key. Write Return, Escape, Tab, cmd+s or shift+Tab.`
  return (held('cmd') && (/^(space|tab|escape)$/.test(last) || (held('shift') && /^[3-6q]$/.test(last)) || (held('ctrl') && /^[qf]$/.test(last)) || (held('alt') && /^[dhm]$/.test(last)))) || (held('ctrl') && /^(up|down|left|right|space|escape|f\d+)$/.test(last)) || /^f(3|4|11|12)$/.test(last)
    ? `${key} belongs to the desktop, not to a window, and is not available.` : undefined
}

const at = (all: Win[], x: number, y: number) => all.findLast((w) => x >= w.x && y >= w.y && x < w.x + w.width && y < w.y + w.height)

const n = (description: string) => ({ type: 'number', description })
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms))

const takePicture = async (desk: Desktop) => {
  if (desk.picture) { const p = await desk.picture(); return { image: nativeImage.createFromBuffer(p.png), of: p.of, main: p.main } }
  const d = screen.getPrimaryDisplay(), k = MAC ? 1 : d.scaleFactor // a Mac counts in points everywhere
  const main: Box = { x: d.bounds.x * k, y: d.bounds.y * k, width: Math.round(d.size.width * k), height: Math.round(d.size.height * k) }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: main.width, height: main.height } })
  return { image: (sources.find((s) => s.display_id === String(d.id)) ?? sources[0])?.thumbnail, of: main, main }
}
const overlap = (a: Box, b: Box): Box => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y } }
/** The topmost window that is not Zeroth itself, cut out of the screen. */
export async function frontWindow(desk: Desktop): Promise<{ image: ImageData; title: string }> {
  const [all, taken] = [await desk.windows(), await takePicture(desk)]
  const w = all.findLast((x) => !x.own), of = w && overlap(w, taken.of)
  if (!w || !of || of.width < 1 || of.height < 1 || !taken.image || taken.image.isEmpty()) throw new Error('There is no other window to capture.')
  const dots = taken.image.getSize().width / taken.of.width
  let image = taken.image.crop({ x: Math.round((of.x - taken.of.x) * dots), y: Math.round((of.y - taken.of.y) * dots), width: Math.round(of.width * dots), height: Math.round(of.height * dots) })
  const size = image.getSize(), scale = Math.min(1, 1600 / Math.max(size.width, size.height))
  if (scale < 1) image = image.resize({ width: Math.round(size.width * scale), height: Math.round(size.height * scale), quality: 'best' })
  return { image: { mime: 'image/png', base64: image.toPNG().toString('base64') }, title: `${w.app}: ${w.title}`.slice(0, 200) }
}

/** Lets the user watch, and stop the agent's hand. */
export interface Watcher {
  /** Waits while the user has the desktop to themselves. */
  free(signal: AbortSignal): Promise<void>
  seen(image: ImageData, note: string, at?: { x: number; y: number }): void
}

export function computerTools(desk: Desktop, sight: () => Sight, watch: Watcher, inFront: () => boolean = () => true): Tool[] {
  const behind = (w: Win) => (!inFront() && desk.behind?.can(w) ? desk.behind : undefined)
  /** Where it clicked last, on the screen. */
  let last: { x: number; y: number } | undefined
  /** The window that typed text goes to: the one used last. */
  let current: Win | undefined
  /** The last picture: its size, and the part of the screen it shows. */
  let shown: (Shown & { of: { x: number; y: number; width: number; height: number }; windows: Win[] }) | undefined
  /** Seen up close instead of the whole screen. */
  let closeUp: string | undefined

  const look = async (note: string, save?: (png: Buffer) => Promise<string>): Promise<ToolResult> => {
    const all = await desk.windows(), near = all.find((w) => w.id === closeUp), alone = near && behind(near)
    const taken = alone ? { image: nativeImage.createFromBuffer(await alone.picture(near)), of: near, main: near } : await takePicture(desk)
    let { image } = taken
    if (!image || image.isEmpty()) throw new Error('The screen could not be captured.')
    if (!near) closeUp = undefined
    let of = overlap(taken.main, taken.of)
    const part = near && overlap(near, taken.of)
    if (part && part.width > 0 && part.height > 0) of = part
    // A picture can have more dots than the desktop counts, on a screen with small ones.
    const dots = image.getSize().width / taken.of.width
    if (of.width !== taken.of.width || of.height !== taken.of.height) image = image.crop({ x: Math.round((of.x - taken.of.x) * dots), y: Math.round((of.y - taken.of.y) * dots), width: Math.round(of.width * dots), height: Math.round(of.height * dots) })
    const size = image.getSize(), saved = save ? await save(image.toPNG()) : ''
    const s = sight()
    shown = { ...fit(size.width, size.height, s), of, windows: all }
    // The user sees it without the frame that some models need.
    const plain = framed(image, { width: shown.width, height: shown.height })
    image = framed(plain, shown)
    const list = all.toReversed().map((w) => `[${w.id}] ${w.app}: ${w.title.slice(0, 80)}${offLimits(w) ? ' (off limits)' : ''}`)
    const told = `${closeUp ? 'The picture shows only one window. ' : ''}${hint(shown, s)}`
    const at = last && { x: (last.x - of.x) / of.width, y: (last.y - of.y) / of.height }
    watch.seen({ mime: 'image/jpeg', base64: plain.toJPEG(70).toString('base64') }, near ? `${near.app}: ${near.title}` : current ? `${current.app}: ${current.title}` : '', at && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1 ? at : undefined)
    return { text: `${saved}${note}${told}\nWindows, topmost first:\n${list.join('\n') || '(none)'}`, images: [{ mime: 'image/png', base64: image.toPNG().toString('base64'), ...partOf(shown) }] }
  }
  const point = (args: Record<string, unknown>, kx = 'x', ky = 'y') => {
    const x = optNum(args, kx), y = optNum(args, ky)
    if (x === undefined || y === undefined) throw new Error(`Give both ${kx} and ${ky}.`)
    if (!shown) throw new Error('Look at the screen with screen_view first.')
    const a = shown.of, at = shareOf(x, y, shown, sight())
    return { x: Math.round(a.x + at.x * a.width), y: Math.round(a.y + at.y * a.height) }
  }

  const allow = async (ctx: ToolContext, w: Win) => {
    const no = offLimits(w)
    if (no) throw new Error(no)
    if (w.app && ctx.appBlocked(w.app)) throw new Error(`The user lets no agent use ${w.app}. Do not try another way.`)
    const key = `app ${w.app}`
    if (!w.app || !ctx.remembered(key)) await ctx.approve(`Use ${w.app || 'an unknown program'} on your desktop`, w.title || w.app, w.app ? { origin: key, app: w.app } : undefined)
  }
  /** Brings a window to the front, and makes sure that it really is there. */
  const front = async (w: Win) => {
    const refused = await desk.activate(w.id).then(() => '', (e: Error) => ` ${e.message}`)
    await settle(80)
    const active = await desk.active().catch(() => undefined)
    if (active !== w.id) {
      const other = (await desk.windows().catch(() => [])).find((x) => x.id === active)
      throw new Error(`That window did not come to the front.${refused} ${other ? `[${other.id}] ${other.app}: ${other.title.slice(0, 80)} is there` : active ? 'Something without a window title has the focus, such as a menu or a message of the system' : 'No window has the focus'}. Look at the screen again.`)
    }
    current = w
  }
  const target = async (ctx: ToolContext, p: { x: number; y: number }) => {
    const all = await desk.windows(), near = all.find((w) => w.id === closeUp)
    // A picture of one window shows it without what covers it.
    const before = near && behind(near) ? near : at(all, p.x, p.y)
    if (!before) throw new Error('There is no window at that point.')
    const was = shown?.windows.find((w) => w.id === before.id)
    if (!was || was.x !== before.x || was.y !== before.y || was.width !== before.width || was.height !== before.height) throw new Error('The window at that point was moved, resized or opened after the last picture, so nothing was clicked. Look at the screen again with screen_view.')
    await allow(ctx, before)
    await desk.prepare?.()
    ctx.signal.throwIfAborted()
    const quiet = behind(before)
    if (quiet) {
      const now = (await desk.windows()).find((w) => w.id === before.id)
      if (!now || now.app !== before.app || now.x !== before.x || now.y !== before.y || now.width !== before.width || now.height !== before.height) throw new Error('That window has moved or closed. Look at the screen again.')
      current = before
      last = p
      return { quiet, w: before }
    }
    // Asking takes time, and brought Zeroth to the front.
    await front(before)
    await desk.move(p.x, p.y)
    last = p
    if (at(await desk.windows(), p.x, p.y)?.id !== before.id || (await desk.overOwn())) throw new Error('Something else is at that point now. Look at the screen again.')
    return { w: before }
  }

  const windowId = (args: Record<string, unknown>) => str(args, 'window').replace(/[[\]\s]/g, '')
  const find = async (id: string) => {
    const w = (await desk.windows()).find((x) => x.id === id)
    if (!w) throw new Error('There is no such window.')
    return w
  }

  const tools: Tool[] = [
    {
      name: 'screen_open',
      description: 'Open an installed program on the desktop, perhaps with a file of the project. Without a name, lists what is installed.',
      parameters: { type: 'object', properties: { program: { type: 'string', description: 'Its name' }, file: { type: 'string', description: 'File, relative to the workspace' } } },
      async run(args, ctx) {
        const all = await programs(), usable = all.filter((p) => !offLimits({ app: p.app, own: false }) && !offLimits({ app: p.name, own: false }) && !ctx.appBlocked(p.app) && !ctx.appBlocked(p.name))
        const wanted = args.program === undefined ? '' : str(args, 'program').trim().toLowerCase()
        if (!wanted) return { text: usable.map((p) => p.name).join('\n') || 'No programs were found.' }
        const p = usable.find((x) => x.name.toLowerCase() === wanted) ?? usable.find((x) => x.app.toLowerCase() === wanted) ?? usable.find((x) => x.name.toLowerCase().includes(wanted))
        if (!p) throw new Error(all.some((x) => x.name.toLowerCase().includes(wanted) || x.app.toLowerCase() === wanted) ? 'The user has to open that program themselves, if at all.' : `No program called "${str(args, 'program')}" was found. Call this without a name for the list.`)
        const file = args.file === undefined ? undefined : (await locate(ctx.workspace, str(args, 'file'), ctx.folders)).abs, key = `app ${p.app}`
        if (!ctx.remembered(key)) await ctx.approve(`Use ${p.name} on your desktop`, file ? `Open it with ${file}` : 'Open it', { origin: key, app: p.app })
        const before = new Set((await desk.windows()).map((w) => w.id))
        p.open(file, !!desk.behind && !inFront())
        for (let i = 0; i < 40; i++) {
          await settle(500)
          ctx.signal.throwIfAborted()
          const fresh = (await desk.windows()).find((w) => !before.has(w.id) && !w.own)
          if (fresh) { await settle(700); if (!offLimits(fresh)) { current = fresh; if (behind(fresh)) closeUp = fresh.id } return look(`Opened: [${fresh.id}] ${fresh.app}: ${fresh.title.slice(0, 80)}. `) }
        }
        return look('It was started, but no new window came within 20 s. It may have been open already. ')
      },
    },
    {
      name: 'screen_view',
      description: 'See the user\'s screen and the list of open windows. For desktop programs only: use the browser tools for websites and the shell for commands. With window, you see just that one, larger, until the next screen_view.' + (desk.behind ? ' It need not be in front, and stays where it is while you use it, so that the user can go on working. Look at a window this way before you use it.' : ''),
      parameters: { type: 'object', properties: { window: { type: 'string', description: 'Its id from the list' }, save: SAVE } },
      async run(args, ctx) {
        const save = await toSave(ctx, args, 'your desktop')
        if (!ctx.remembered('app screen')) await ctx.approve('See your desktop', 'Everything on the screen, including other windows', { origin: 'app screen' })
        closeUp = args.window === undefined ? undefined : windowId(args)
        if (closeUp) { const w = await find(closeUp); await allow(ctx, w); if (behind(w)) current = w; else await front(w) }
        return look('', save)
      },
    },
    {
      name: 'screen_focus',
      description: `Bring a window to the front.${desk.behind ? ' Only for the menu bar, or when a program does not react otherwise.' : ''}`,
      parameters: { type: 'object', properties: { window: { type: 'string', description: 'Its id from the list, such as 0x2a00003' } }, required: ['window'] },
      async run(args, ctx) {
        const w = await find(windowId(args))
        closeUp = closeUp && w.id
        await allow(ctx, w)
        await front(w)
        return look('')
      },
    },
    {
      name: 'screen_click',
      description: 'Click a point on the screen. With to_x and to_y, drag from the first point to the second.',
      parameters: { type: 'object', properties: { x: n('Point in the last picture'), y: n('Point in the last picture'), button: { type: 'string', enum: ['left', 'right', 'middle'] }, double: { type: 'boolean' }, to_x: n('Where to drag to'), to_y: n('Where to drag to') }, required: ['x', 'y'] },
      async run(args, ctx) {
        const p = point(args), drag = args.to_x !== undefined ? point(args, 'to_x', 'to_y') : undefined
        const button: Button = args.button === 'right' || args.button === 'middle' ? args.button : 'left'
        const { quiet, w } = await target(ctx, p)
        // A drag stays inside the window that was approved.
        if (drag && (quiet ? !at([w], drag.x, drag.y) : at(await desk.windows(), drag.x, drag.y)?.id !== current?.id)) throw new Error('Dragging works only within one window.')
        if (quiet) await (drag ? quiet.drag(w, p.x, p.y, drag.x, drag.y) : quiet.click(w, p.x, p.y, button, args.double === true ? 2 : 1))
        else if (drag) await desk.drag(drag.x, drag.y, button)
        else await desk.click(button, args.double === true ? 2 : 1)
        await settle(500)
        return look('Done. ')
      },
    },
    {
      name: 'screen_scroll',
      description: 'Scroll at a point on the screen.',
      parameters: { type: 'object', properties: { x: n('Point in the last picture'), y: n('Point in the last picture'), direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, steps: n('Default 5') }, required: ['x', 'y', 'direction'] },
      async run(args, ctx) {
        const direction = str(args, 'direction')
        if (!['up', 'down', 'left', 'right'].includes(direction)) throw new Error('direction must be up, down, left or right.')
        const p = point(args), { quiet, w } = await target(ctx, p), steps = Math.min(50, Math.max(1, Math.round(optNum(args, 'steps') ?? 5)))
        await (quiet ? quiet.scroll(w, p.x, p.y, direction as Direction, steps) : desk.scroll(direction as Direction, steps))
        await settle(400)
        return look('Done. ')
      },
    },
    {
      name: 'screen_type',
      description: 'Type text, or press a key, in the window you used last. Click the field first.',
      parameters: { type: 'object', properties: { text: { type: 'string' }, key: { type: 'string', description: `Such as Return, Escape, ${MAC ? 'cmd' : 'ctrl'}+s; pressed after the text` } } },
      async run(args, ctx) {
        const text = args.text === undefined ? '' : str(args, 'text'), key = args.key === undefined ? undefined : str(args, 'key')
        if (!text && !key) throw new Error('Give text or key.')
        const wrong = key && keyProblem(key)
        if (wrong) throw new Error(wrong)
        const w = current && (await desk.windows()).find((x) => x.id === current!.id && x.app === current!.app)
        if (!w) throw new Error('Click into a window first, or bring one to the front with screen_focus.')
        await allow(ctx, w)
        await desk.prepare?.()
        ctx.signal.throwIfAborted()
        const quiet = behind(w)
        if (!quiet) await front(w)
        if (text) await (quiet ? quiet.type(w, text) : desk.type(text))
        if (key) await (quiet ? quiet.press(w, key) : desk.press(key))
        await settle(500)
        return look('Done. ')
      },
    },
  ]
  return tools.map((t) => ({ ...t, run: async (args, ctx) => { await watch.free(ctx.signal); return t.run(args, ctx) } }))
}
