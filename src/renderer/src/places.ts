import { farParts } from '../../shared/far'
import type { Settings } from '../../shared/types'

export const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p
/** The other computer a project is on, if any. */
export const hostName = (p: string) => /^ssh:\/\/([^/]+)/.exec(p)?.[1]
/** The path on its own computer. */
export const pathOn = (p: string) => farParts(p)?.folder ?? p
/** What the user calls a project. */
export const projectName = (s: Pick<Settings, 'projects'>, p: string) => s.projects[p]?.name || folderName(p)
/** A whole path, on Windows too. */
export const isFull = (p: string) => /^(\/|[A-Za-z]:[\\/])/.test(p)
export const inFolder = (folder: string, name: string) => `${folder.replace(/[/\\]$/, '')}${/^[A-Za-z]:|\\/.test(folder) ? '\\' : '/'}${name}`
/** The folder of a new project is called like the project, apart from what some system does not take, and from names that are there already. */
export function folderFor(name: string, taken: string[]): string {
  let base = [...name.normalize('NFC').replace(/[<>:"/\\|?*\p{C}]+/gu, '-').replace(/\s+/g, ' ')].slice(0, 60).join('').replace(/^[-. ]+|[-. ]+$/g, '') || 'Project'
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)) base = `Project ${base}`
  const all = new Set(taken.map((t) => t.toLowerCase()))
  let free = base
  for (let n = 2; all.has(free.toLowerCase()); n++) free = `${base} ${n}`
  return free
}
