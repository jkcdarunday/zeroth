import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Settings, Thread } from '../shared/types'
import { WHO, git, repoRoot, snapshot } from './git'

// Taking a thread to another computer: the conversation as it is, the files as a git bundle that
// holds only what the other side lacks.

const MAX = 150e6
const ID = /^[0-9a-f]{40,64}$/
const lines = (s: string) => s.split('\n').filter(Boolean)

/** What a folder on one computer knows, to tell whether another has the same project. */
export interface RepoFacts { /** The first commits. */ roots: string[]; /** The newest ones, which need not be sent. */ tips: string[] }
export interface Files { saved: string; base: string; /** Base64. */ bundle: string }
type Carried = Pick<Thread, 'title' | 'messages' | 'compactedUpTo' | 'summary' | 'plan' | 'planning' | 'planDoc' | 'findings' | 'goal' | 'model' | 'effort' | 'approvalMode' | 'createdAt'>
export interface Parcel { thread: Carried; files?: Files }

const existing = async (root: string, ids: string[]) =>
  lines(await git(root, ['cat-file', '--batch-check'], { input: `${ids.filter((i) => ID.test(i)).join('\n')}\n` })).flatMap((l) => (l.split(' ')[1] === 'commit' ? [l.split(' ')[0]!] : []))

export async function repoFacts(project: string): Promise<RepoFacts | undefined> {
  if (!(await stat(project).catch(() => undefined))?.isDirectory()) throw new Error(`There is no folder ${project} on that computer.`)
  const root = await repoRoot(project)
  if (!root) return undefined
  const roots = await git(root, ['rev-list', '--max-parents=0', 'HEAD']).catch(() => { throw new Error('The repository there has no commits yet.') })
  const tips = await git(root, ['for-each-ref', '--count=1000', '--sort=-creatordate', '--format=%(objectname) %(*objectname)', 'refs/heads', 'refs/remotes', 'refs/tags'])
  return { roots: lines(roots), tips: [(await git(root, ['rev-parse', 'HEAD'])).trim(), ...tips.split(/\s+/).filter(Boolean)] }
}

export async function packFiles(id: string, workspace: string, there: RepoFacts | undefined, base?: string): Promise<Files | undefined> {
  const root = await repoRoot(workspace)
  if (!root) return undefined
  if (!there) throw new Error('The folder there is not a git repository, so the files cannot be brought along.')
  const mine = await repoFacts(workspace)
  if (!mine!.roots.some((r) => there.roots.includes(r))) throw new Error('The folder there holds a different project: the two share no history.')
  const head = mine!.tips[0]!
  const saved = (await git(root, ['commit-tree', await snapshot(root), '-p', head, '-m', `Zeroth: files of thread ${id}`], { env: WHO })).trim()
  const ref = `refs/zeroth/move/${id}`, dir = await mkdtemp(path.join(tmpdir(), 'zeroth-move-')), file = path.join(dir, 'files')
  try {
    await git(root, ['update-ref', ref, saved])
    await git(root, ['bundle', 'create', '-q', file, '--stdin'], { input: `${ref}\n${(await existing(root, there.tips)).map((t) => `^${t}\n`).join('')}` })
    if ((await stat(file)).size > MAX) throw new Error('The two copies of the project differ by more than 150 MB. Push and pull with git first.')
    return { saved, base: base ?? head, bundle: (await readFile(file)).toString('base64') }
  } finally {
    await git(root, ['update-ref', '-d', ref]).catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
}

/** Puts the commit of a bundle under `ref`. Returns the commit that the thread's work is compared with. */
export async function unpackFiles(repo: string, files: Files, ref: string): Promise<string> {
  if (!ID.test(files.saved)) throw new Error('The files arrived damaged.')
  const dir = await mkdtemp(path.join(tmpdir(), 'zeroth-move-')), file = path.join(dir, 'files')
  try {
    await writeFile(file, Buffer.from(files.bundle, 'base64'), { mode: 0o600 })
    await git(repo, ['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', file, `+refs/zeroth/move/*:${ref}/*`])
    const [got] = lines(await git(repo, ['for-each-ref', '--format=%(objectname) %(refname)', `${ref}/`]))
    const [commit, name] = got?.split(' ') ?? []
    if (name) await git(repo, ['update-ref', '-d', name])
    if (commit !== files.saved) throw new Error('The files arrived damaged.')
    await git(repo, ['update-ref', ref, commit])
  } finally { await rm(dir, { recursive: true, force: true }) }
  const known = await existing(repo, [files.base])
  return known[0] ?? (await git(repo, ['rev-parse', `${files.saved}^`])).trim()
}

export function carry(t: Thread): Carried {
  return {
    title: t.title, compactedUpTo: t.compactedUpTo, summary: t.summary, plan: t.plan, planning: t.planning, planDoc: t.planDoc, findings: t.findings, createdAt: t.createdAt,
    goal: t.goal?.status === 'active' ? { ...t.goal, status: 'paused' } : t.goal, model: t.model, effort: t.effort, approvalMode: t.approvalMode,
    // Views belong to MCP servers of the computer it leaves.
    messages: t.messages.map(({ app: _, ...m }) => m),
  }
}
/** Another computer may not decide how free the agent is here, only that it is less so. */
export const arrivingMode = (mode: Thread['approvalMode'], s: Settings) => (mode === 'read-only' || mode === 'ask' ? mode : s.defaultApprovalMode)
