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
