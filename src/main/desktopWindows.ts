import path from 'node:path'
import type { Desktop, Win } from './desktop'
import { helperProgram, typed } from './desktopHelper'

// Through a small helper of our own, native/desktop-windows.c: Node cannot call Windows itself.

const VK: Record<string, number> = {
  return: 0x0d, enter: 0x0d, tab: 0x09, escape: 0x1b, backspace: 0x08, space: 0x20, delete: 0x2e, insert: 0x2d, home: 0x24, end: 0x23, prior: 0x21, page_up: 0x21, next: 0x22, page_down: 0x22,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28, ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, minus: 0xbd, equal: 0xbb, plus: 0xbb, comma: 0xbc, period: 0xbe, slash: 0xbf,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, 0x70 + i])),
}
export function keyCode(name: string): number {
  const code = VK[name.toLowerCase()] ?? (/^[a-z0-9]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : undefined)
  if (code === undefined) throw new Error(`"${name}" is not a key. Write Return, Escape, Tab, ctrl+s or shift+Tab.`)
  return code
}

/** The desktop itself, the task bar and the like. */
const SHELL = /^(Shell_TrayWnd|Shell_SecondaryTrayWnd|Progman|WorkerW|NotifyIconOverflowWindow)$/
const CONSOLE = /^(ConsoleWindowClass|WineConsoleClass|CASCADIA_HOSTING_WINDOW_CLASS|mintty|PseudoConsoleWindow)$/
const BUTTONS = { left: 0, middle: 1, right: 2 }
const isOwn = (pid: number, exe: string) => pid === process.pid || /^zeroth(\.exe)?$/i.test(exe)

export function readWindows(lines: string[]): Win[] {
  return lines.flatMap((line) => {
    const [id, pid, x, y, width, height, kind, exe, ...title] = line.split('\t') as [string, string, string, string, string, string, string, string, ...string[]]
    if (SHELL.test(kind)) return []
    const name = title.join(' '), app = exe.replace(/\.exe$/i, '')
    // One program shows all apps of the store, so its name says nothing.
    return [{ id: `0x${BigInt(id).toString(16)}`, app: /^ApplicationFrameHost$/i.test(app) ? name : app, title: name, x: +x, y: +y, width: +width, height: +height, own: isOwn(+pid, exe), terminal: CONSOLE.test(kind) }]
  }).reverse()
}

export async function openWindows(): Promise<Desktop> {
  const file = path.join(process.resourcesPath, 'desktop-windows.exe')
  const ask = helperProgram(file)
  await ask('active')
  return {
    windows: async () => readWindows(await ask('list')),
    async activate(id) { await ask(`activate ${BigInt(id)}`) },
    async active() { const id = BigInt((await ask('active'))[0] ?? 0); return id ? `0x${id.toString(16)}` : undefined },
    async move(x, y) { await ask(`move ${x} ${y}`) },
    async overOwn() { const [pid, exe] = ((await ask('under'))[0] ?? '').split('\t'); return isOwn(Number(pid), exe ?? '') },
    async click(button, times) { await ask(`click ${BUTTONS[button]} ${times}`) },
    async drag(x, y, button) { await ask(`drag ${x} ${y} ${BUTTONS[button]}`) },
    async scroll(direction, steps) { await ask(`scroll ${direction === 'left' || direction === 'right' ? 1 : 0} ${direction === 'up' || direction === 'right' ? 1 : -1} ${steps}`) },
    async type(text) { for (const t of typed(text)) await ask(`type ${t}`) },
    async press(key) { await ask(`press ${key.split('+').map(keyCode).join(' ')}`) },
  }
}
