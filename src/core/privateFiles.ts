import { readdirSync } from 'node:fs'
import path from 'node:path'

let test: RegExp | undefined, except: RegExp | undefined

const toRegex = (globs: string[]) => globs.length ? new RegExp(`^(?:${globs.map((g) => g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')).join('|')})$`, 'i') : undefined

/** File names the agent may read or change only after asking. A leading ! makes an exception. */
export function setPrivateFiles(names: string[]) {
  const patterns = names.map((n) => n.trim()).filter(Boolean)
  test = toRegex(patterns.filter((p) => !p.startsWith('!')))
  except = toRegex(patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1)))
}
export const isPrivate = (file: string) => { const name = path.basename(file); return !!test?.test(name) && !except?.test(name) }

/** Finds them near the top of a project, to hide them from commands. Deeper ones are left out to stay quick. */
export function findPrivate(root: string, depth = 4): string[] {
  if (!test) return []
  const found: string[] = []
  const walk = (dir: string, left: number) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) { if (left && e.name !== 'node_modules' && e.name !== '.git') walk(full, left - 1) }
      else if (e.isFile() && isPrivate(e.name)) found.push(full)
    }
  }
  walk(root, depth)
  return found.slice(0, 200)
}
