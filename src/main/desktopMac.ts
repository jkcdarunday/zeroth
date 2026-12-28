import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { Desktop, Direction, Win } from './desktop'
import { helperProgram, typed } from './desktopHelper'

// Through a small helper of our own, native/desktop-mac.m.

/** Places on the keyboard, named after what they give on an American one. */
const KEYS: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17, 1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, equal: 24, plus: 24, 9: 25, 7: 26, minus: 27, 8: 28, 0: 29,
  o: 31, u: 32, i: 34, p: 35, return: 36, enter: 36, l: 37, j: 38, k: 40, comma: 43, slash: 44, n: 45, m: 46, period: 47, tab: 48, space: 49, backspace: 51, escape: 53,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
  home: 115, prior: 116, page_up: 116, delete: 117, end: 119, next: 121, page_down: 121, left: 123, right: 124, down: 125, up: 126,
}
const HELD: Record<string, number> = { shift: 0x20000, ctrl: 0x40000, control: 0x40000, alt: 0x80000, option: 0x80000, cmd: 0x100000, command: 0x100000 }
export function macKey(key: string): [code: number, held: number] {
  const parts = key.toLowerCase().split('+'), last = parts.pop()!, code = KEYS[last]
  if (code === undefined || parts.some((p) => !(p in HELD))) throw new Error(`"${key}" is not a key. Write Return, Escape, Tab, cmd+s or shift+Tab.`)
  return [code, parts.reduce((n, p) => n | HELD[p]!, 0)]
}
const SIGNS: Record<string, string> = { equal: '=', plus: '+', minus: '-', comma: ',', slash: '/', period: '.' }
/** The letter that a key stands for. Where it is depends on the layout of the keyboard, which the helper looks up. */
export function macLetter(key: string): number | undefined {
  const last = key.toLowerCase().split('+').pop()!, sign = SIGNS[last] ?? (last.length === 1 ? last : undefined)
  return sign?.charCodeAt(0)
}
const pressed = (key: string) => `press ${[...macKey(key), macLetter(key) ?? []].flat().join(' ')}`
/** Sideways or not, and which way. */
const way = (d: Direction) => `${d === 'left' || d === 'right' ? 1 : 0} ${d === 'up' || d === 'right' ? 1 : -1}`
/** The number that stands for the menu bar. */
const MENU_BAR = '0xffffffff00'
const BUTTONS = { left: 0, middle: 1, right: 2 }
const isOwn = (pid: number, app: string) => pid === process.pid || /^zeroth\b/i.test(app)

export const readMacWindows = (lines: string[]): (Win & { layer: number })[] => lines.map((line) => {
  const [id, pid, x, y, width, height, layer, app, ...title] = line.split('\t') as [string, string, string, string, string, string, string, string, ...string[]]
  return { id: `0x${BigInt(id).toString(16)}`, app, title: title.join(' '), x: +x, y: +y, width: +width, height: +height, own: isOwn(+pid, app), layer: +layer }
}).reverse()

export async function openMac(): Promise<Desktop> {
  const ask = helperProgram(path.join(process.resourcesPath, 'desktop-mac'))
  await ask('trusted')
  /** macOS stacks up one window for every time it is asked, so it is asked once. */
  const wished = new Set<string>(), wish = async (what: string) => { if (!wished.has(what)) { wished.add(what); await ask(`${what} ask`) } }
  /** A menu that was chosen: it has no focus of its own, but the program that shows it is in front. */
  let menu: string | undefined
  return {
    async prepare() {
      if ((await ask('trusted'))[0] !== '1') { await wish('trusted'); throw new Error('macOS does not let Zeroth use the mouse and keyboard yet. The user has to switch it on in System Settings, Privacy & Security, Accessibility.') }
    },
    async windows() {
      if ((await ask('screen'))[0] !== '1') { await wish('screen'); await wish('trusted'); throw new Error('macOS does not let Zeroth see the screen yet. The user has to switch Zeroth on in System Settings, Privacy & Security, both under Screen & System Audio Recording and under Accessibility, and start it again.') }
      return readMacWindows(await ask('list'))
    },
    async activate(id) {
      await ask(`activate ${BigInt(id)}`)
      const w = readMacWindows(await ask('list')).find((x) => x.id === id)
      menu = w && w.layer !== 0 ? id : undefined
    },
    async active() {
      if (menu) { const w = readMacWindows(await ask('list')).find((x) => x.id === menu); if (w) return menu; menu = undefined }
      const id = BigInt((await ask('active'))[0] ?? 0)
      return id ? `0x${id.toString(16)}` : undefined
    },
    async move(x, y) { await ask(`move ${x} ${y}`) },
    async overOwn() { const [pid, app] = ((await ask('under'))[0] ?? '').split('\t'); return isOwn(Number(pid), app ?? '') },
    async click(button, times) { await ask(`click ${BUTTONS[button]} ${times}`) },
    async drag(x, y, button) { await ask(`drag ${x} ${y} ${BUTTONS[button]}`) },
    async scroll(direction, steps) { await ask(`scroll ${way(direction)} ${steps}`) },
    async type(text) { for (const t of typed(text)) await ask(`type ${t}`) },
    async press(key) { await ask(pressed(key)) },
    behind: {
      can: (w) => w.id !== MENU_BAR,
      async picture(w) {
        const dir = await mkdtemp(path.join(tmpdir(), 'zeroth-')), file = path.join(dir, 'window.png')
        try { await promisify(execFile)('/usr/sbin/screencapture', ['-x', '-o', '-l', String(BigInt(w.id)), file], { timeout: 15_000 }); return await readFile(file) } finally { await rm(dir, { recursive: true, force: true }) }
      },
      async click(w, x, y, button, times) { await ask(`in ${BigInt(w.id)} click ${x} ${y} ${BUTTONS[button]} ${times}`) },
      async drag(w, x, y, toX, toY) { await ask(`in ${BigInt(w.id)} drag ${x} ${y} ${toX} ${toY}`) },
      async scroll(w, x, y, direction, steps) { await ask(`in ${BigInt(w.id)} scroll ${x} ${y} ${way(direction)} ${steps}`) },
      async type(w, text) { for (const t of typed(text)) await ask(`in ${BigInt(w.id)} type ${t}`) },
      async press(w, key) { await ask(`in ${BigInt(w.id)} ${pressed(key)}`) },
    },
  }
}
