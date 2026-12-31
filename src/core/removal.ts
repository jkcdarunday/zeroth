import { readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { FolderLoss } from '../shared/types'
import { git, repoRoot } from './git'

const real = (p: string) => realpath(p).catch(() => undefined)
/** Whether the second is the first or lies in it. */
const holds = (outer: string, p: string) => { const r = path.relative(outer, p); return !r || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)) }

export interface Around { /** Folders that must stay, such as the home folder. */ keep: string[]; /** Folders of other projects. */ others: string[] }

/** Why a folder must not be deleted, if there is a reason. */
export async function refusal(folder: string, { keep, others }: Around): Promise<string | undefined> {
  if (!path.isAbsolute(folder)) return 'That folder is not on this computer.'
  const at = await real(folder)
  if (!at || !(await stat(at)).isDirectory()) return 'The folder is not there any more.'
  if (path.dirname(at) === at) return 'This is a whole disk.'
  for (const k of keep) { const r = await real(k); if (r && holds(at, r)) return r === at ? 'The system or other programs need this folder.' : `It holds a folder that has to stay: ${k}` }
  for (const o of others) { const r = await real(o); if (r && holds(at, r)) return r === at ? 'Another project uses this folder too.' : `Another project is in it: ${o}` }
}

/** How much is in a folder. Stops counting early in very large ones. */
async function measure(folder: string, until: number) {
  let files = 0, bytes = 0, repos = 0, more = false
  const left = [folder]
  while (left.length) {
    if (Date.now() > until) { more = true; break }
    const dir = left.pop()!, sizes: Promise<unknown>[] = []
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, e.name)
      if (e.name === '.git' && dir !== folder) repos++
      if (e.isDirectory()) left.push(p)
      else { files++; if (e.isFile()) sizes.push(stat(p).then((s) => { bytes += s.size }, () => {})) }
    }
    await Promise.all(sizes)
  }
  return { files, bytes, repos, more }
}

async function unsaved(folder: string): Promise<FolderLoss['git']> {
  const root = await repoRoot(folder)
  // One that git refuses to look at is not the same as none.
  if (!root) return (await stat(path.join(folder, '.git')).catch(() => undefined)) ? 'unknown' : undefined
  const count = async (...args: string[]) => (await git(folder, args)).split('\n').filter(Boolean).length
  try {
    const changes = await count('status', '--porcelain', '--untracked-files=all', '--', '.')
    // In a part of a larger repository, the history is elsewhere.
    if ((await real(root)) !== (await real(folder))) return { changes, commits: 0, stashes: 0, remote: true }
    const only = async (...refs: string[]) => Number(await git(folder, ['rev-list', '--count', ...refs, '--not', '--remotes']))
    return { changes, commits: await only('--branches', 'HEAD').catch(() => only('--branches')), stashes: await count('stash', 'list'), remote: !!(await count('remote')) }
  } catch { return 'unknown' }
}

/** What would be gone with a folder. */
export async function losses(folder: string, around: Around, wait = 4000): Promise<FolderLoss> {
  const refused = await refusal(folder, around)
  if (refused) return { refused, files: 0, bytes: 0, repos: 0 }
  const [size, git] = await Promise.all([measure(folder, Date.now() + wait), unsaved(folder)])
  return { ...size, git }
}
