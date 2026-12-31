import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, realpath, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ReviewScope } from '../shared/types'
import { gitTool } from './windows'

const GIT = gitTool('git')

/**
 * Repositories are untrusted input: opening one must not run programs or hooks it configures.
 * Hooks run only for actions the user starts, such as a commit.
 */
const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', '-c', 'core.quotePath=false']
/** The author of commits that only Zeroth sees. */
export const WHO = { GIT_AUTHOR_NAME: 'zeroth', GIT_AUTHOR_EMAIL: 'zeroth@localhost', GIT_COMMITTER_NAME: 'zeroth', GIT_COMMITTER_EMAIL: 'zeroth@localhost' }
const DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/']

export function git(cwd: string, args: string[], opts: { input?: string; env?: Record<string, string>; hooks?: boolean; timeout?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    // Without optional locks, looking at a repository never gets in the way of git commands of the user.
    const child = execFile(GIT, [...SAFE, ...(opts.hooks ? [] : ['-c', 'core.hooksPath=/dev/null']), ...args], {
      cwd, maxBuffer: 100e6, timeout: opts.timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...opts.env },
    }, (e, stdout, stderr) => (e ? reject(new Error(stderr.trim() || e.message)) : resolve(stdout)))
    child.stdin!.on('error', () => {})
    child.stdin!.end(opts.input ?? '')
  })
}

export async function repoRoot(cwd: string): Promise<string | undefined> {
  return git(cwd, ['rev-parse', '--show-toplevel']).then((s) => s.trim() || undefined, () => undefined)
}
const revParse = (root: string, ref: string) => git(root, ['rev-parse', '--verify', '-q', ref]).then((s) => s.trim(), () => undefined)
export const isCommit = async (root: string, ref: string) => !ref.startsWith('-') && !!(await revParse(root, `${ref}^{commit}`))
export const isBranch = async (root: string, ref: string) => !!(await revParse(root, `refs/heads/${ref}`)) || !!(await revParse(root, `refs/remotes/${ref}`))

/** Splits a long diff between files, so that a reviewer sees all of it. Only a single file that is too long is cut. */
export function reviewParts(changes: string, max = 80_000): string[] {
  const parts: string[] = []
  for (const file of changes.split(/^(?=diff --git )/m)) {
    const text = file.length > max ? `${file.slice(0, max)}\n[${file.length - max} more characters of this file are not shown; read it in the workspace]\n` : file
    const last = parts.length - 1
    if (last >= 0 && parts[last]!.length + text.length <= max) parts[last] += text
    else parts.push(text)
  }
  return parts
}
const headOrEmpty = async (root: string) => (await revParse(root, 'HEAD')) ?? (await git(root, ['mktree'])).trim()

const LFS = /^git-lfs (clean|smudge|filter-process)( --skip)?( -- %f)?( --skip)?$/
/** `git add` would run filter programs named in the repository's own config. Only Git LFS is expected there. */
async function refuseFilters(root: string) {
  const out = await git(root, ['config', '--local', '--includes', '-z', '--get-regexp', '^filter\\..*\\.(clean|smudge|process)$']).catch(() => '')
  const odd = out.split('\0').filter(Boolean).map((l) => l.slice(l.indexOf('\n') + 1)).find((v) => v.trim() && !LFS.test(v.trim()))
  if (odd) throw new Error(`This repository is set up to run a program of its own on every file (${odd.slice(0, 80)}). Remove that filter from its git config to use reviews and undo here.`)
}

/**
 * Records the working tree, untracked files included, as a git tree. Uses a private index, so the
 * user's staging area is not touched.
 */
export async function snapshot(cwd: string): Promise<string> {
  const root = (await repoRoot(cwd))!
  await refuseFilters(root)
  return treeOf(root, true)
}
/** What is staged, with `all` everything in the folder, as a tree. Works on a copy: writing a tree locks the index, and a git command of the user would fail meanwhile. */
async function treeOf(root: string, all?: boolean): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'zeroth-index-'))
  try {
    const index = path.join(dir, 'index')
    const real = path.resolve(root, (await git(root, ['rev-parse', '--git-path', 'index'])).trim())
    const { mtimeMs } = await stat(real).catch(() => ({ mtimeMs: 0 })) // no index yet in a brand new repo
    if (mtimeMs) {
      await copyFile(real, index)
      // Git compares contents only for files as new as the index. With a newer copy it would miss
      // an edit of the same size made in the second in which the index was written.
      await utimes(index, Math.floor(mtimeMs / 1000), Math.floor(mtimeMs / 1000))
    }
    const env = { GIT_INDEX_FILE: index }
    if (all) await git(root, ['add', '-A'], { env })
    return (await git(root, ['write-tree'], { env })).trim()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Limits a diff to the thread's folder when that is a subfolder of the repository. */
async function pathspec(root: string, cwd: string, file?: string): Promise<string[]> {
  if (file) return ['--', `:(top,literal)${file}`]
  const rel = path.relative(root, await realpath(cwd))
  return rel ? ['--', `:(top,literal)${rel}`] : []
}

export interface DiffRequest { scope: ReviewScope | 'all'; turnTree?: string; base?: string; /** Only this commit. */ commit?: string; file?: string; binary?: boolean; /** Changes of spaces alone do not count. */ space?: boolean }

export async function diff(cwd: string, req: DiffRequest): Promise<string> {
  const root = await repoRoot(cwd)
  if (!root) return ''
  const spec = await pathspec(root, cwd, req.file)
  const flags = [...DIFF, ...(req.binary ? ['--binary'] : []), ...(req.space ? ['-w', '--ignore-blank-lines'] : [])]
  // A commit against the one before it; the first one against nothing.
  if (req.commit) return git(root, ['show', '--format=', '-m', '--first-parent', ...flags, req.commit, ...spec])
  if (req.scope === 'staged') return git(root, ['diff', ...flags, '--cached', ...spec])
  let from: string | undefined
  if (req.scope === 'turn') from = req.turnTree
  else if (req.scope === 'branch') {
    const base = req.base ?? (await defaultBranch(root))
    from = base ? (await git(root, ['merge-base', base, 'HEAD']).catch(() => '')).trim() || undefined : undefined
  } else if (req.scope === 'all') from = await headOrEmpty(root)
  else {
    // An index with conflicts cannot be written as a tree; compare with the last commit instead.
    from = await treeOf(root).catch(() => headOrEmpty(root))
  }
  if (!from) return ''
  return git(root, ['diff', ...flags, from, await snapshot(root), ...spec])
}

/** What a file held, by the ID that the `index` line of a diff gives. Larger ones than `max` are left out. */
export async function blob(cwd: string, id: string, max = 20e6): Promise<Buffer | undefined> {
  if (!/^[0-9a-f]{4,64}$/.test(id) || /^0+$/.test(id)) return undefined
  return new Promise((resolve) => {
    // It is there already, so nothing has to be fetched from a server of the repository.
    execFile(GIT, [...SAFE, 'cat-file', 'blob', id], { cwd, encoding: 'buffer', maxBuffer: max, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' } }, (e, out) => resolve(e ? undefined : out))
  })
}

export type PatchAction = 'stage' | 'unstage' | 'revert' | 'apply'

export async function applyPatch(cwd: string, patch: string, action: PatchAction): Promise<void> {
  if (!patch.trim()) return
  const root = (await repoRoot(cwd))!
  const flags = { stage: ['--cached'], unstage: ['--cached', '-R'], revert: ['-R'], apply: [] }[action]
  await git(root, ['apply', '--whitespace=nowarn', '--recount', ...flags, '-'], { input: patch })
}

export async function defaultBranch(root: string): Promise<string | undefined> {
  const remote = await git(root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']).then((s) => s.trim(), () => '')
  if (remote) return remote
  for (const name of ['main', 'master']) if (await revParse(root, `refs/heads/${name}`)) return name
  return undefined
}

export interface RepoState { branch?: string; branches: string[]; staged: number; ahead: number; hasRemote: boolean; defaultBranch?: string; lastCommit?: string; /** The newest ones. */ log?: { id: string; title: string; at: number; who: string }[] }

export async function repoState(cwd: string): Promise<RepoState | undefined> {
  const root = await repoRoot(cwd)
  if (!root) return undefined
  const branch = await git(root, ['symbolic-ref', '-q', '--short', 'HEAD']).then((s) => s.trim(), () => undefined)
  const branches = (await git(root, ['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', '--count=100', 'refs/heads'])).split('\n').filter(Boolean)
  const staged = (await git(root, ['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean).length
  const base = await defaultBranch(root)
  const against = branch ? ((await revParse(root, `${branch}@{upstream}`)) ?? base) : base
  const ahead = against ? Number(await git(root, ['rev-list', '--count', `${against}..HEAD`]).catch(() => '0')) : 0
  return { branch, branches, staged, ahead, hasRemote: !!(await git(root, ['remote'])).trim(), defaultBranch: base, lastCommit: await git(root, ['log', '-1', '--format=%B']).then((s) => s.trim(), () => undefined),
    log: await git(root, ['log', '-30', '--format=%h%x09%at%x09%an%x09%s']).then((s) => s.split('\n').filter(Boolean).map((l) => { const [id, at, who, ...title] = l.split('\t'); return { id: id!, at: Number(at) * 1000, who: who!, title: title.join(' ') } }), () => []) }
}

/** Commits what is staged, or everything in the folder when nothing is. */
export async function commit(cwd: string, message: string, opts: { amend?: boolean; all?: boolean } = {}): Promise<string> {
  if (!message.trim() && !opts.amend) throw new Error('Write a commit message first.')
  const root = (await repoRoot(cwd))!
  if (opts.all || (!opts.amend && !(await git(root, ['diff', '--cached', '--name-only'])).trim())) await git(root, ['add', '-A', ...(await pathspec(root, cwd))])
  await git(root, ['commit', ...(opts.amend ? ['--amend'] : []), ...(message.trim() ? ['-F', '-'] : ['--no-edit'])], { input: message, hooks: true })
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).trim()
}

export async function createBranch(cwd: string, name: string): Promise<void> {
  await git(cwd, ['check-ref-format', '--branch', name]).catch(() => { throw new Error(`"${name}" is not a valid branch name.`) })
  await git(cwd, ['switch', '-c', name])
}

export async function switchBranch(cwd: string, name: string): Promise<void> {
  if (!(await isBranch(cwd, name))) throw new Error(`There is no branch "${name}".`)
  await git(cwd, ['switch', name], { hooks: true })
}

/** Subjects and texts of the commits that the branch adds. */
export async function branchLog(cwd: string, base?: string): Promise<string> {
  const from = base ?? (await repoState(cwd))?.defaultBranch
  return from ? git(cwd, ['log', '--format=%s%n%b', '--max-count=50', `${from}..HEAD`]).catch(() => '') : ''
}

export async function push(cwd: string, force = false): Promise<void> {
  const state = await repoState(cwd)
  if (!state?.branch) throw new Error('Create a branch first.')
  if (!state.hasRemote) throw new Error('This repository has no remote.')
  const remotes = (await git(cwd, ['remote'])).split('\n').filter(Boolean)
  const remote = await git(cwd, ['config', `branch.${state.branch}.remote`]).then((s) => s.trim(), () => (remotes.includes('origin') ? 'origin' : remotes[0]!))
  await git(cwd, ['push', ...(force ? ['--force-with-lease'] : []), '-u', remote, `HEAD:refs/heads/${state.branch}`], { hooks: true })
}

/** Pushes the branch that a pull request is to be opened for, and returns its name. */
export async function pushForPull(cwd: string, title: string): Promise<string> {
  const state = await repoState(cwd)
  if (!state?.branch || state.branch === state.defaultBranch?.replace(/^origin\//, '')) throw new Error('Create a branch for this work first.')
  if (!title.trim()) throw new Error('Write a title first.')
  await push(cwd)
  return state.branch
}
