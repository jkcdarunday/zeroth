import { execFile } from 'node:child_process'
import type { PullCheck, PullDetail, PullFilter, PullReview, PullSummary } from '../shared/types'
import { git } from './git'

/** Pull requests go through the GitHub CLI, so Zeroth never holds a GitHub login itself. */
export function gh(cwd: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, { cwd, maxBuffer: 50e6, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } }, (e, out, err) => {
      if (!e) return resolve(out)
      reject(new Error((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'The GitHub CLI (gh) is not installed.' : err.trim() || e.message))
    })
    child.stdin!.on('error', () => {})
    child.stdin!.end(input ?? '')
  })
}

/** What a place for repositories can do. */
export interface Forge {
  /** For a branch that was pushed. Returns the address. */
  create(cwd: string, branch: string, title: string, body: string, draft: boolean): Promise<string>
  listPulls(cwd: string, filter: PullFilter): Promise<PullSummary[]>
  viewPull(cwd: string, number: number): Promise<PullDetail>
  submitReview(cwd: string, number: number, review: PullReview): Promise<void>
  mergePull(cwd: string, number: number, method: 'merge' | 'squash' | 'rebase', head: string, later?: boolean): Promise<void>
  /** Whether somebody may change the repository. */
  mayWrite(cwd: string, who: string): Promise<boolean>
  pullReady(cwd: string, number: number): Promise<void>
  reply(cwd: string, number: number, id: string, text: string): Promise<void>
  edit(cwd: string, number: number, title: string, body: string): Promise<void>
  failedLog(cwd: string, job: string): Promise<string>
  events(cwd: string, kind: 'issue' | 'comment', word: string, since: number): Promise<Event[]>
  headRef(number: number): string
}

const SEARCH: Record<PullFilter, string> = { review: 'review-requested:@me', mine: 'author:@me', assigned: 'assignee:@me', all: '' }
const FIELDS = 'number,title,author,headRefName,baseRefName,updatedAt,isDraft,reviewDecision,statusCheckRollup,url,state,mergeable,headRefOid'

function checks(raw: any[] | undefined): PullCheck[] {
  return (raw ?? []).map((c) => {
    const result = String(c.conclusion || c.state || c.status || '').toUpperCase()
    const url = String(c.detailsUrl ?? c.targetUrl ?? '')
    return {
      name: String(c.name ?? c.context ?? 'check'),
      state: ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(result) ? 'passed' : ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(result) ? 'failed' : 'running',
      job: /\/job\/(\d+)/.exec(url)?.[1],
    }
  })
}
const summary = (p: any): PullSummary => ({
  number: p.number, title: p.title, author: p.author?.login ?? '', branch: p.headRefName, base: p.baseRefName, updatedAt: Date.parse(p.updatedAt),
  draft: !!p.isDraft, decision: p.reviewDecision || undefined, checks: checks(p.statusCheckRollup), url: p.url, state: p.state ?? 'OPEN', conflicts: p.mergeable === 'CONFLICTING', head: p.headRefOid ?? '',
})

export async function listPulls(cwd: string, filter: PullFilter): Promise<PullSummary[]> {
  const search = SEARCH[filter]
  return JSON.parse(await gh(cwd, ['pr', 'list', '--limit', '50', '--json', FIELDS, ...(search ? ['--search', `${search} state:open`] : [])])).map(summary)
}

/** The change in a comment, with the lines that it is for. Those come from the diff that the comment holds, since the file may have moved on. */
export function suggested(c: any): { before: string; after: string } | undefined {
  const text = /^[ \t]*```suggestion[^\n]*\n([\s\S]*?)^[ \t]*```/m.exec(String(c.body ?? '').replace(/\r/g, ''))?.[1]
  const last = c.original_line ?? c.line, count = last - (c.original_start_line ?? c.start_line ?? last) + 1
  if (text === undefined || c.side === 'LEFT' || !(count > 0)) return undefined
  const rows = String(c.diff_hunk ?? '').replace(/\r/g, '').split('\n').slice(1).filter((l) => /^[ +]/.test(l)).map((l) => l.slice(1))
  return rows.length < count ? undefined : { before: rows.slice(-count).join('\n'), after: text.replace(/\n$/, '') }
}
const writer = (cwd: string, who: string) => gh(cwd, ['api', `repos/{owner}/{repo}/collaborators/${encodeURIComponent(who)}/permission`]).then((s) => ['admin', 'write'].includes(JSON.parse(s).permission), () => false)

export async function viewPull(cwd: string, number: number): Promise<PullDetail> {
  const id = String(Math.trunc(number))
  const [raw, diff, lines] = await Promise.all([gh(cwd, ['pr', 'view', id, '--json', `${FIELDS},body,comments,reviews`]), gh(cwd, ['pr', 'diff', id, '--color', 'never']), gh(cwd, ['api', `repos/{owner}/{repo}/pulls/${id}/comments?per_page=100`]).catch(() => '[]')])
  const p = JSON.parse(raw)
  const talk = [
    ...(p.comments ?? []).map((c: any) => ({ author: c.author?.login ?? '', text: c.body, at: Date.parse(c.createdAt) })),
    ...(p.reviews ?? []).map((c: any) => ({ author: c.author?.login ?? '', text: c.body, at: Date.parse(c.submittedAt), state: c.state })),
  ].filter((c) => c.text || c.state === 'APPROVED' || c.state === 'CHANGES_REQUESTED').sort((a, b) => a.at - b.at)
  return { ...summary(p), body: p.body ?? '', talk, diff: diff.slice(0, 2_000_000), lines: ((l) => (Array.isArray(l) ? l : []))(JSON.parse(lines)).map((c: any) => ({ id: String(c.in_reply_to_id ?? c.id), file: c.path, line: c.line ?? c.original_line ?? 0, author: c.user?.login ?? '', text: c.body, at: Date.parse(c.created_at), change: suggested(c) })) }
}

export async function submitReview(cwd: string, number: number, review: PullReview): Promise<void> {
  const payload = { event: review.event, body: review.body, comments: review.comments.map((c) => ({ path: c.file, line: c.line, side: c.side, body: c.text })) }
  await gh(cwd, ['api', '--method', 'POST', `repos/{owner}/{repo}/pulls/${Math.trunc(number)}/reviews`, '--input', '-'], JSON.stringify(payload))
}

/** Only merges what was looked at: GitHub refuses when somebody has pushed since. */
export async function mergePull(cwd: string, number: number, method: 'merge' | 'squash' | 'rebase', head: string, later = false): Promise<void> {
  if (!['merge', 'squash', 'rebase'].includes(method) || !/^[0-9a-f]{40,64}$/.test(head)) throw new Error('This pull request cannot be merged from here.')
  await gh(cwd, ['pr', 'merge', String(Math.trunc(number)), `--${method}`, ...(later ? ['--auto'] : []), '--match-head-commit', head])
}
export const createIssue = async (cwd: string, title: string, body: string): Promise<string> => (await gh(cwd, ['issue', 'create', '--title', title, '--body-file', '-'], body)).trim().split('\n').at(-1)!
export async function pullReady(cwd: string, number: number): Promise<void> {
  await gh(cwd, ['pr', 'ready', String(Math.trunc(number))])
}

/** The end of a failed job's log, where the reason usually is. */
export async function failedLog(cwd: string, job: string): Promise<string> {
  if (!/^\d+$/.test(job)) throw new Error('This check has no log on GitHub Actions.')
  return (await gh(cwd, ['run', 'view', '--job', job, '--log-failed'])).slice(-30_000)
}

/** Fetches the pull request without touching the user's branches. Returns the commits to start from and compare with. */
export async function fetchPull(cwd: string, number: number, base: string, ref = `refs/pull/${Math.trunc(number)}/head`): Promise<{ head: string; base: string }> {
  const fetch = async (ref: string) => {
    await git(cwd, ['fetch', '--no-tags', '--no-recurse-submodules', 'origin', ref])
    return (await git(cwd, ['rev-parse', 'FETCH_HEAD'])).trim()
  }
  const head = await fetch(ref)
  return { head, base: await fetch(`refs/heads/${base}`) }
}

export const github: Forge = {
  listPulls, viewPull, submitReview, mergePull, pullReady, failedLog, events, mayWrite: writer,
  async reply(cwd, number, id, text) { if (!/^\d+$/.test(id)) throw new Error('That comment is unknown.'); await gh(cwd, ['api', '--method', 'POST', `repos/{owner}/{repo}/pulls/${Math.trunc(number)}/comments/${id}/replies`, '--input', '-'], JSON.stringify({ body: text })) },
  async edit(cwd, number, title, body) { await gh(cwd, ['pr', 'edit', String(Math.trunc(number)), '--title', title, '--body-file', '-'], body) },
  create: async (cwd, _branch, title, body, draft) => (await gh(cwd, ['pr', 'create', '--title', title, '--body', body, ...(draft ? ['--draft'] : [])])).trim().split('\n').pop()!,
  headRef: (number) => `refs/pull/${Math.trunc(number)}/head`,
}

export interface Event { id: string; text: string; url: string }
/** New issues with a label, or comments with a word, by people who may write to the repository. Others could give the agent orders. */
async function events(cwd: string, kind: 'issue' | 'comment', word: string, since: number): Promise<Event[]> {
  const from = new Date(since).toISOString()
  const raw = JSON.parse(await gh(cwd, ['api', kind === 'issue' ? `repos/{owner}/{repo}/issues?state=open&since=${from}&per_page=50${word ? `&labels=${encodeURIComponent(word)}` : ''}` : `repos/{owner}/{repo}/issues/comments?since=${from}&per_page=50`])) as any[]
  const meant = raw.filter((x) => x.user?.login && !x.pull_request && (kind === 'issue' || !word || String(x.body).toLowerCase().includes(word.toLowerCase())))
  // Members and collaborators may have been given reading only, so what they are to the repository says too little.
  const may = new Map<string, boolean>()
  for (const who of new Set(meant.map((x) => String(x.user.login)))) may.set(who, await writer(cwd, who))
  return meant.filter((x) => may.get(String(x.user.login)))
    .map((x) => ({ id: String(x.id), url: x.html_url, text: kind === 'issue' ? `Issue #${x.number}: ${x.title}\n\n${x.body ?? ''}` : `Comment by ${x.user?.login} on ${x.html_url}:\n\n${x.body}` }))
}
