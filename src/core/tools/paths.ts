import { realpath } from 'node:fs/promises'
import path from 'node:path'

/** Resolves symlinks in the longest existing prefix, so a link cannot smuggle a write outside. */
export async function resolveReal(workspace: string, target: string): Promise<string> {
  const abs = path.resolve(workspace, target)
  let existing = abs
  const rest: string[] = []
  for (;;) {
    try {
      return path.join(await realpath(existing), ...rest)
    } catch (e) {
      const parent = path.dirname(existing)
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || parent === existing) throw e
      rest.unshift(path.basename(existing))
      existing = parent
    }
  }
}

const within = (root: string, abs: string): string | undefined => {
  const rel = path.relative(root, abs)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) ? rel : undefined
}

/**
 * `inside` covers the workspace and the project's other folders. `rel` is relative only for the workspace.
 * `git` marks a repository's own data, whose hooks and settings can run programs later.
 */
export async function locate(workspace: string, target: string, folders: string[] = []): Promise<{ abs: string; inside: boolean; rel: string; git: boolean }> {
  const root = await realpath(workspace)
  const abs = await resolveReal(root, target)
  for (const [i, r] of [root, ...folders].entries()) {
    const real = i ? await realpath(r).catch(() => undefined) : r
    const rel = real && within(real, abs)
    if (rel !== undefined) return { abs, inside: true, rel: i ? abs : rel || '.', git: rel.split(path.sep).includes('.git') }
  }
  return { abs, inside: false, rel: abs, git: abs.split(path.sep).includes('.git') }
}
