import { type ChildProcess, execFile, spawn } from 'node:child_process'
import type { Box, Desktop, Win } from './desktop'
import { keysym } from './keysyms'

// Sway, which lets programs of its user ask about windows and move the mouse. grim takes the pictures and wtype types.

const run = (file: string, args: string[], input?: string) => new Promise<Buffer>((ok, no) => {
  const child = execFile(file, args, { timeout: 60_000, encoding: 'buffer', maxBuffer: 200e6, env: { ...process.env, LC_ALL: 'C.UTF-8' } }, (e, out) => (e ? no(new Error(`${file} failed: ${e.message.split('\n')[0]}`)) : ok(out)))
  child.stdin?.on('error', () => {})
  if (input !== undefined) child.stdin?.end(input)
})
const ask = async (what: string) => JSON.parse((await run('swaymsg', ['-r', '-t', what])).toString())
const tell = async (command: string) => { await run('swaymsg', ['--', command]) }

const BUTTONS = { left: 'button1', middle: 'button2', right: 'button3' }, WHEEL = { up: 'button4', down: 'button5', left: 'button6', right: 'button7' }
const MODIFIERS: Record<string, string> = { ctrl: 'ctrl', control: 'ctrl', shift: 'shift', alt: 'alt' }

/**
 * wtype gives the characters of a call the codes of a real keyboard, one after another. The first is Escape and the 14th
 * is Backspace, and many programs believe the code. So the first is spent on letting go of Escape, and no call needs a 14th.
 */
const FIRST = ['-p', 'Escape']
export function typingParts(text: string): string[] {
  const parts: string[] = []
  let part = '', known = new Set<string>()
  for (const c of text) {
    if (!known.has(c) && known.size === 12) { parts.push(part); part = ''; known = new Set() }
    known.add(c); part += c
  }
  return part ? [...parts, part] : parts
}

interface Node { id: number; type: string; name: string | null; app_id?: string | null; pid?: number; visible?: boolean; focused: boolean; fullscreen_mode?: number; rect: Box; nodes: Node[]; floating_nodes: Node[]; window_properties?: { class?: string } }
/** Those on screen, the topmost last. */
export function swayWindows(tree: Node): (Win & { focused: boolean })[] {
  const flat: Node[] = [], floating: Node[] = []
  const walk = (n: Node, floats: boolean) => {
    if (n.pid && !n.nodes.length && n.visible) (floats ? floating : flat).push(n)
    n.nodes.forEach((c) => walk(c, floats))
    n.floating_nodes.forEach((c) => walk(c, true))
  }
  walk(tree, false)
  return [...flat, ...floating].sort((a, b) => Number(!!a.fullscreen_mode) - Number(!!b.fullscreen_mode)).map((n) => {
    const app = n.app_id || n.window_properties?.class || ''
    return { id: String(n.id), app, title: n.name ?? '', x: n.rect.x, y: n.rect.y, width: n.rect.width, height: n.rect.height, own: n.pid === process.pid || /^zeroth$/i.test(app), focused: n.focused }
  })
}

export async function openSway(): Promise<Desktop | string> {
  try { await ask('get_version') } catch { return 'Sway could not be reached.' }
  const missing = (await Promise.all(['grim', 'wtype'].map((p) => run('which', [p]).then(() => '', () => p)))).filter(Boolean)
  if (missing.length) return `This needs the program${missing.length > 1 ? 's' : ''} ${missing.join(' and ')}.`
  const windows = async () => swayWindows(await ask('get_tree'))
  const move = (x: number, y: number) => tell(`seat - cursor set ${Math.round(x)} ${Math.round(y)}`)
  let watching: ChildProcess | undefined
  return {
    windows,
    async stopKey(pressed) {
      // Only until Sway is reloaded or ends, and it leaves the user's own settings alone.
      await tell('bindsym --no-warn Ctrl+Mod1+Escape nop zeroth-stop')
      if (watching) return
      const child = (watching = spawn('swaymsg', ['-r', '-m', '-t', 'subscribe', '["binding"]'], { stdio: ['ignore', 'pipe', 'ignore'] }))
      child.stdout.on('data', (d: Buffer) => { if (d.includes('nop zeroth-stop')) pressed() })
      child.on('error', () => {}).on('exit', () => { watching = undefined })
      process.once('exit', () => child.kill())
    },
    async activate(id) { if (/^\d+$/.test(id)) await tell(`[con_id=${id}] focus`) },
    async active() { return (await windows()).find((w) => w.focused)?.id },
    move,
    // Sway does not list menus, but they close when another window comes to the front.
    async overOwn() { return false },
    async click(button, times) { for (let i = 0; i < times; i++) { await tell(`seat - cursor press ${BUTTONS[button]}`); await tell(`seat - cursor release ${BUTTONS[button]}`) } },
    async drag(x, y, button) { await tell(`seat - cursor press ${BUTTONS[button]}`); try { await move(x, y) } finally { await tell(`seat - cursor release ${BUTTONS[button]}`) } },
    async scroll(direction, steps) { for (let i = 0; i < steps; i++) { await tell(`seat - cursor press ${WHEEL[direction]}`); await tell(`seat - cursor release ${WHEEL[direction]}`) } },
    async type(text) { for (const part of typingParts(text.replace(/\r\n?/g, '\n'))) await run('wtype', [...FIRST, '-d', '8', '-'], part) },
    async press(name) {
      const parts = name.split('+'), last = parts.pop()!, held = parts.map((p) => { const m = MODIFIERS[p.toLowerCase()]; if (!m) throw new Error(`"${name}" is not a key.`); return m })
      await run('wtype', [...FIRST, ...held.flatMap((m) => ['-M', m]), '-k', `0x${keysym(last).toString(16)}`, ...held.flatMap((m) => ['-m', m])])
    },
    async picture() {
      const screens = ((await ask('get_outputs')) as { active: boolean; focused: boolean; rect: Box; name: string }[]).filter((o) => o.active)
      const main = screens.find((o) => o.focused) ?? screens[0]
      if (!main) throw new Error('There is no screen.')
      const x = Math.min(...screens.map((s) => s.rect.x)), y = Math.min(...screens.map((s) => s.rect.y))
      const of = { x, y, width: Math.max(...screens.map((s) => s.rect.x + s.rect.width)) - x, height: Math.max(...screens.map((s) => s.rect.y + s.rect.height)) - y }
      return { png: await run('grim', ['-t', 'png', '-']), of, main: main.rect }
    },
  }
}
