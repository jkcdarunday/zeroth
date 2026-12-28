import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { WHO, applyPatch, git, repoRoot, snapshot } from './git'
import { type Files, unpackFiles } from './move'
import type { Worktree } from '../shared/types'

/**
 * One git worktree per thread, so parallel threads cannot overwrite each other. They start on a
 * detached HEAD to avoid piling up branches.
 */
export class Worktrees {
  constructor(private usual: string, private wishes: () => { folder: string; fetch: boolean } = () => ({ folder: '', fetch: false })) {}
  private get dir() { const f = this.wishes().folder; return path.isAbsolute(f) ? f : this.usual }

  /** The newer state of a branch on the remote, when it only adds commits to what is here. */
  private async newer(root: string, base?: string): Promise<string | undefined> {
    if (!this.wishes().fetch) return undefined
    const name = base ?? (await git(root, ['symbolic-ref', '-q', '--short', 'HEAD'])).trim(), there = (await git(root, ['rev-parse', '--abbrev-ref', `${name}@{upstream}`])).trim()
    await git(root, ['fetch', '--no-tags', '--no-recurse-submodules', there.split('/')[0]!], { timeout: 20_000 })
    await git(root, ['merge-base', '--is-ancestor', name, there])
    return there
  }

  async create(id: string, project: string, opts: { base?: string; withChanges: boolean; repo?: string }): Promise<{ workspace: string; worktree: Worktree }> {
    const root = await repoRoot(project)
    if (!root) throw new Error('A worktree needs a git repository.')
    // Uncommitted changes belong to the commit they were made on. Without a network the copy starts from what is here.
    const start = (opts.withChanges ? undefined : await this.newer(root, opts.base).catch(() => undefined)) ?? opts.base
    const head = await git(root, ['rev-parse', '--verify', '-q', `${start ?? 'HEAD'}^{commit}`]).then((s) => s.trim(), () => '')
    if (!head) throw new Error(opts.base ? `There is no branch "${opts.base}".` : 'This repository has no commits yet.')
    const target = path.join(this.dir, id.slice(0, 8), path.basename(root))
    await mkdir(path.dirname(target), { recursive: true })
    await git(root, ['worktree', 'prune'])
    await git(root, ['worktree', 'add', '--detach', target, head])
    try {
      if (opts.withChanges) {
        const changes = await git(root, ['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-renames', 'HEAD', await snapshot(root)])
        await applyPatch(target, changes, 'apply').catch(() => { throw new Error('Your uncommitted changes do not apply to that starting point.') })
      }
      await this.copyIncluded(root, target)
    } catch (e) {
      await git(root, ['worktree', 'remove', '--force', target]).catch(() => {})
      throw e
    }
    const workspace = path.join(target, path.relative(root, path.resolve(project)))
    // A folder with only ignored files does not exist in a fresh checkout.
    await mkdir(workspace, { recursive: true })
    return { workspace, worktree: { root: target, repo: opts.repo ?? root, base: head, start: opts.withChanges ? await snapshot(target) : undefined } }
  }

  /** `.worktreeinclude` lists ignored files, such as .env, that a new worktree also needs. */
  private async copyIncluded(root: string, target: string) {
    const list = path.join(root, '.worktreeinclude')
    if (!(await readFile(list, 'utf8').catch(() => '')).trim()) return
    const wanted = (await git(root, ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${list}`])).split('\0').filter(Boolean)
    const ignored = new Set((await git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard'])).split('\0').filter(Boolean))
    for (const file of wanted.filter((f) => ignored.has(f))) {
      await cp(path.join(root, file), path.join(target, file), { recursive: false, verbatimSymlinks: true })
    }
  }

  /** Saves everything in the worktree under a private ref, then removes the folder. */
  async park(id: string, w: Worktree): Promise<Worktree> {
    if (!(await stat(w.root).catch(() => undefined))) return w
    const head = (await git(w.root, ['rev-parse', 'HEAD'])).trim()
    const saved = (await git(w.root, ['commit-tree', await snapshot(w.root), '-p', head, '-m', `Zeroth: saved worktree of thread ${id}`], { env: WHO })).trim()
    await git(w.repo, ['update-ref', this.ref(id), saved])
    await git(w.repo, ['worktree', 'remove', '--force', w.root])
    return { ...w, saved }
  }

  async restore(w: Worktree): Promise<Worktree> {
    if (!w.saved || (await stat(w.root).catch(() => undefined))) return w
    await mkdir(path.dirname(w.root), { recursive: true })
    await git(w.repo, ['worktree', 'prune'])
    await git(w.repo, ['worktree', 'add', '--detach', w.root, `${w.saved}^`])
    await applyPatch(w.root, await git(w.repo, ['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-renames', `${w.saved}^`, w.saved]), 'apply')
    await this.copyIncluded(w.repo, w.root)
    return { ...w, saved: undefined }
  }

  /** A copy for a thread that comes from another computer. The checkout of the user is not touched. */
  async receive(id: string, project: string, files: Files): Promise<{ workspace: string; worktree: Worktree }> {
    const repo = await repoRoot(project)
    if (!repo) throw new Error('A worktree needs a git repository.')
    const base = await unpackFiles(repo, files, this.ref(id))
    const root = path.join(this.dir, id.slice(0, 8), path.basename(repo))
    const worktree = await this.restore({ root, repo, base, saved: files.saved })
    const workspace = path.join(root, path.relative(repo, path.resolve(project)))
    await mkdir(workspace, { recursive: true })
    return { workspace, worktree }
  }

  /** For deleted threads. The saved ref stays, so even this can be undone with git. */
  async remove(id: string, w: Worktree) {
    await this.park(id, w)
    await rm(path.dirname(w.root), { recursive: true, force: true })
  }

  /** Brings the thread's changes, committed or not, into the user's own checkout. */
  async applyToProject(w: Worktree): Promise<number> {
    const now = await snapshot(w.root)
    const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames']
    let problem = ''
    // The project normally still has the uncommitted changes that were copied at the start, so only
    // what came after is applied. If the user has discarded them since, all of it is.
    for (const from of [w.start, w.base]) {
      if (!from) continue
      try {
        const names = (await git(w.root, [...diff, '--name-only', '-z', from, now])).split('\0').filter(Boolean)
        if (names.length) await applyPatch(w.repo, await git(w.root, [...diff, '--binary', from, now]), 'apply')
        return names.length
      } catch (e) { problem ||= (e as Error).message.split('\n')[0]! }
    }
    throw new Error(`The changes do not fit your current checkout, so nothing was applied. ${problem}`)
  }

  private ref = (id: string) => `refs/zeroth/threads/${id}`
}
