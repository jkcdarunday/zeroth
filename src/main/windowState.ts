import { readFileSync, writeFileSync } from 'node:fs'
import type { BrowserWindow, Rectangle } from 'electron'
import { screen } from 'electron'

interface Saved { bounds: Rectangle; maximized?: boolean; full?: boolean }

/** Where the window was last, if a screen is still there. */
export function windowState(file: string) {
  let was: Saved | undefined
  try { was = JSON.parse(readFileSync(file, 'utf8')) as Saved } catch {}
  const b = was?.bounds
  const seen = b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80)
  return {
    bounds: seen ? b : undefined,
    watch(w: BrowserWindow) {
      if (was?.maximized) w.maximize()
      if (was?.full) w.setFullScreen(true)
      let timer: ReturnType<typeof setTimeout> | undefined
      const save = () => { clearTimeout(timer); if (!w.isDestroyed()) try { writeFileSync(file, JSON.stringify({ bounds: w.getNormalBounds(), maximized: w.isMaximized(), full: w.isFullScreen() } satisfies Saved)) } catch {} }
      const soon = () => { clearTimeout(timer); timer = setTimeout(save, 500) }
      for (const e of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) w.on(e as 'resize', soon)
      w.on('close', save)
    },
  }
}
