import { execFile } from 'node:child_process'
import type { Desktop, Win } from './desktop'

// Through xdotool.

const run = (file: string, args: string[], input?: string) => new Promise<string>((ok, no) => {
  // xdotool stops at the first letter that its locale does not know.
  const child = execFile(file, args, { timeout: 60_000, env: { ...process.env, LC_ALL: 'C.UTF-8' } }, (e, out) => (e ? no(new Error(`${file} failed: ${e.message.split('\n')[0]}`)) : ok(out)))
  if (input !== undefined) child.stdin?.end(input)
})

async function properties(id: string): Promise<{ app: string; title: string; own: boolean }> {
  const out = await run('xprop', ['-id', id, 'WM_CLASS', '_NET_WM_NAME', 'WM_NAME', '_NET_WM_PID']).catch(() => '')
  const text = (name: string) => new RegExp(`^${name}\\([^)]*\\) = (.*)$`, 'm').exec(out)?.[1] ?? ''
  const app = [...text('WM_CLASS').matchAll(/"((?:[^"\\]|\\.)*)"/g)].pop()?.[1] ?? ''
  return { app, title: /"(.*)"/.exec(text('_NET_WM_NAME') || text('WM_NAME'))?.[1] ?? '', own: Number(text('_NET_WM_PID')) === process.pid || /^zeroth$/i.test(app) }
}

const BUTTONS = { left: '1', middle: '2', right: '3' }, WHEEL = { up: '4', down: '5', left: '6', right: '7' }

export async function openX11(): Promise<Desktop | string> {
  if (!process.env.DISPLAY) return 'This needs a desktop.'
  try { await run('xdotool', ['version']); await run('xprop', ['-version']) } catch { return 'This needs the programs xdotool and xprop.' }
  return {
    async windows() {
      const ids = (await run('xprop', ['-root', '_NET_CLIENT_LIST_STACKING'])).match(/0x[0-9a-f]+/g) ?? []
      const all = await Promise.all(ids.map(async (id): Promise<Win | undefined> => {
        const [p, g, state] = await Promise.all([properties(id), run('xdotool', ['getwindowgeometry', '--shell', id]).catch(() => ''), run('xprop', ['-id', id, 'WM_STATE']).catch(() => '')])
        const n = (k: string) => Number(new RegExp(`^${k}=(-?\\d+)$`, 'm').exec(g)?.[1])
        if (!g || /Iconic/.test(state)) return undefined
        return { id, ...p, x: n('X'), y: n('Y'), width: n('WIDTH'), height: n('HEIGHT') }
      }))
      return all.filter((w) => w !== undefined)
    },
    async activate(id) { await run('xdotool', ['windowactivate', '--sync', id]) },
    async active() { const id = Number((await run('xdotool', ['getactivewindow'])).trim()); return id ? `0x${id.toString(16)}` : undefined },
    async move(x, y) { await run('xdotool', ['mousemove', String(x), String(y)]) },
    async overOwn() {
      const under = /WINDOW=(\d+)/.exec(await run('xdotool', ['getmouselocation', '--shell']))?.[1]
      return !!under && (await properties(`0x${Number(under).toString(16)}`)).own
    },
    async click(button, times) { await run('xdotool', ['click', '--repeat', String(times), '--delay', '80', BUTTONS[button]]) },
    async drag(x, y, button) { await run('xdotool', ['mousedown', BUTTONS[button], 'mousemove', '--sync', String(x), String(y), 'mouseup', BUTTONS[button]]) },
    async scroll(direction, steps) { await run('xdotool', ['click', '--repeat', String(steps), '--delay', '30', WHEEL[direction]]) },
    async type(text) { await run('xdotool', ['type', '--clearmodifiers', '--delay', '12', '--file', '-'], text) },
    async press(key) { await run('xdotool', ['key', '--clearmodifiers', key]) },
  }
}
