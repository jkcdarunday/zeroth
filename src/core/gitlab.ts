import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { PullCheck, PullDetail, PullFilter, PullReview, PullSummary } from '../shared/types'
import { git } from './git'
import type { Event, Forge } from './pulls'

/** GitLab through its own command line program, glab, which holds the sign-in. */
function api(cwd: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const child = execFile('glab', ['api', '--method', method, ...(body ? ['--input', '-', '--header', 'Content-Type: application/json'] : []), path], { cwd, maxBuffer: 50e6, env: { ...process.env, NO_COLOR: '1', GLAB_NO_PROMPT: '1' } }, (e, out, err) => {
      if (e) return reject(new Error((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'The GitLab CLI (glab) is not installed.' : err.trim() || e.message))
      try { resolve(out.trim() ? JSON.parse(out) : undefined) } catch { resolve(out) }
    })
    child.stdin!.on('error', () => {})
    child.stdin!.end(body ? JSON.stringify(body) : '')
  })
}
const at = (n: number) => `projects/:id/merge_requests/${Math.trunc(n)}`
const summary = (p: any, checks: PullCheck[] = []): PullSummary => ({
  number: p.iid, title: p.title, author: p.author?.username ?? '', branch: p.source_branch, base: p.target_branch, updatedAt: Date.parse(p.updated_at), draft: !!p.draft, checks, url: p.web_url,
  state: p.state === 'merged' ? 'MERGED' : p.state === 'closed' ? 'CLOSED' : 'OPEN', conflicts: !!p.has_conflicts, head: p.sha ?? '',
})
const jobs = async (cwd: string, p: any): Promise<PullCheck[]> => {
  const id = p.head_pipeline?.id
  if (!id) return []
  return ((await api(cwd, `projects/:id/pipelines/${id}/jobs?per_page=100`)) as any[]).map((j) => ({ name: `${j.stage}: ${j.name}`, state: ['success', 'skipped', 'manual'].includes(j.status) || (j.status === 'failed' && j.allow_failure) ? 'passed' : ['failed', 'canceled'].includes(j.status) ? 'failed' : 'running', job: String(j.id) }))
}

/** Where a line is in the old and in the new file. GitLab wants both for a line that stayed, and only one for others. */
export function bothLines(diff: string, line: number, side: 'LEFT' | 'RIGHT'): { old_line?: number; new_line?: number } {
  const left = side === 'LEFT'
  let from = 1, to = 1
  for (const row of diff.split('\n')) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row)
    if (h) {
      // An empty side is written as the line before it.
      const a = +h[1]! + (h[2] === '0' ? 1 : 0), b = +h[3]! + (h[4] === '0' ? 1 : 0)
      if (line < (left ? a : b)) break
      from = a; to = b
    } else if (row[0] === '-') { if (left && from === line) return { old_line: line }; from++ } else if (row[0] === '+') { if (!left && to === line) return { new_line: line }; to++ } else if (row[0] === ' ') { if ((left ? from : to) === line) return { old_line: from, new_line: to }; from++; to++ }
  }
  // Between the parts that changed, both go on side by side.
  return left ? { old_line: line, new_line: line + to - from } : { old_line: line + from - to, new_line: line }
}

const writes = (cwd: string, id: number): Promise<boolean> => api(cwd, `projects/:id/members/all/${Math.trunc(id)}`).then((m) => m.access_level >= 30 && m.state === 'active', () => false)

export const gitlab: Forge = {
  async create(cwd, branch, title, body, draft) {
    const { default_branch: target } = await api(cwd, 'projects/:id')
    const open = () => api(cwd, 'projects/:id/merge_requests', 'POST', { source_branch: branch, target_branch: target, title: draft ? `Draft: ${title}` : title, description: body })
    // A branch that was pushed just now is not known everywhere there at once.
    for (let i = 0; ; i++) try { return String((await open()).web_url) } catch (e) { if (i > 14 || !/source_branch.*does not exist/.test((e as Error).message)) throw e; await new Promise((r) => setTimeout(r, 1000)) }
  },
  async listPulls(cwd, filter: PullFilter) {
    const me = filter === 'all' ? '' : encodeURIComponent((await api(cwd, 'user')).username)
    const wish = { all: '', mine: `&author_username=${me}`, review: `&reviewer_username=${me}`, assigned: `&assignee_username=${me}` }[filter]
    return ((await api(cwd, `projects/:id/merge_requests?state=opened&scope=all&per_page=50${wish}`)) as any[]).map((p) => summary(p))
  },
  async viewPull(cwd, number): Promise<PullDetail> {
    const [p, files, talks] = await Promise.all([api(cwd, at(number)), api(cwd, `${at(number)}/diffs?per_page=100`), api(cwd, `${at(number)}/discussions?per_page=100`)])
    const diff = (files as any[]).map((f) => `diff --git a/${f.old_path} b/${f.new_path}\n${f.new_file ? 'new file mode 100644\n' : f.deleted_file ? 'deleted file mode 100644\n' : ''}--- ${f.new_file ? '/dev/null' : `a/${f.old_path}`}\n+++ ${f.deleted_file ? '/dev/null' : `b/${f.new_path}`}\n${f.diff}`).join('')
    const notes = (talks as any[]).flatMap((d) => d.notes.map((n: any) => ({ ...n, thread: d.id }))).filter((n) => !n.system)
    return {
      ...summary(p, await jobs(cwd, p).catch(() => [])), body: p.description ?? '', diff: diff.slice(0, 2_000_000),
      talk: notes.filter((n) => !n.position).map((n) => ({ author: n.author?.username ?? '', text: n.body, at: Date.parse(n.created_at) })),
      lines: notes.filter((n) => n.position).map((n) => ({ id: n.thread, file: n.position.new_path ?? n.position.old_path, line: n.position.new_line ?? n.position.old_line ?? 0, author: n.author?.username ?? '', text: n.body, at: Date.parse(n.created_at), done: !!n.resolved, change: ((s) => (s && !s.applied ? { before: String(s.from_content).replace(/\n$/, ''), after: String(s.to_content).replace(/\n$/, '') } : undefined))(n.suggestions?.[0]) })),
    }
  },
  async submitReview(cwd, number, review: PullReview) {
    if (review.comments.length) {
      const [{ diff_refs: refs }, files] = await Promise.all([api(cwd, at(number)), api(cwd, `${at(number)}/diffs?per_page=100`)])
      for (const c of review.comments) {
        const f = (files as any[]).find((x) => (c.side === 'LEFT' ? x.old_path : x.new_path) === c.file) ?? (files as any[]).find((x) => x.new_path === c.file || x.old_path === c.file)
        await api(cwd, `${at(number)}/discussions`, 'POST', { body: c.text, position: { ...refs, position_type: 'text', new_path: f?.new_path ?? c.file, old_path: f?.old_path ?? c.file, ...bothLines(String(f?.diff ?? ''), c.line, c.side) } })
      }
    }
    if (review.body) await api(cwd, `${at(number)}/notes`, 'POST', { body: review.event === 'REQUEST_CHANGES' ? `**Changes requested**\n\n${review.body}` : review.body })
    if (review.event === 'APPROVE') await api(cwd, `${at(number)}/approve`, 'POST', {})
  },
  async mayWrite(cwd, who) {
    const [u] = (await api(cwd, `users?username=${encodeURIComponent(who)}`)) as any[]
    return !!u && writes(cwd, u.id)
  },
  async mergePull(cwd, number, method, head, later) {
    if (!/^[0-9a-f]{40,64}$/.test(head)) throw new Error('This merge request cannot be merged from here.')
    await api(cwd, `${at(number)}/merge`, 'PUT', { sha: head, squash: method === 'squash', ...(later && { merge_when_pipeline_succeeds: true }) })
  },
  async pullReady(cwd, number) { const p = await api(cwd, at(number)); await api(cwd, at(number), 'PUT', { title: String(p.title).replace(/^\s*(\[draft\]|\(draft\)|draft:|wip:)\s*/i, '') }) },
  async reply(cwd, number, id, text) { if (!/^[0-9a-f]+$/.test(id)) throw new Error('That comment is unknown.'); await api(cwd, `${at(number)}/discussions/${id}/notes`, 'POST', { body: text }) },
  async edit(cwd, number, title, body) { await api(cwd, at(number), 'PUT', { title, description: body }) },
  async failedLog(cwd, job) { if (!/^\d+$/.test(job)) throw new Error('This check has no log.'); return String(await api(cwd, `projects/:id/jobs/${job}/trace`)).slice(-30_000) },
  async events(cwd, kind, word, since) {
    const from = new Date(since).toISOString(), may = new Map<number, Promise<boolean>>()
    // Developers and above may write. Others could give the agent orders.
    const writesHere = (id: number) => { if (!may.has(id)) may.set(id, writes(cwd, id)); return may.get(id)! }
    const out: Event[] = []
    if (kind === 'issue') {
      for (const x of (await api(cwd, `projects/:id/issues?state=opened&scope=all&updated_after=${from}&per_page=50${word ? `&labels=${encodeURIComponent(word)}` : ''}`)) as any[]) if (await writesHere(x.author.id)) out.push({ id: String(x.id), url: x.web_url, text: `Issue #${x.iid}: ${x.title}\n\n${x.description ?? ''}` })
      return out
    }
    const web = String((await api(cwd, 'projects/:id')).web_url)
    // Asked by day there, and the day itself does not count.
    for (const x of (await api(cwd, `projects/:id/events?target_type=note&after=${new Date(since - 864e5).toISOString().slice(0, 10)}&per_page=100`)) as any[]) {
      const n = x.note
      if (!n || n.system || Date.parse(n.created_at) < since || (word && !String(n.body).toLowerCase().includes(word.toLowerCase())) || !(await writesHere(n.author.id))) continue
      const url = n.noteable_type === 'Commit' ? web : `${web}/-/${n.noteable_type === 'MergeRequest' ? 'merge_requests' : 'issues'}/${n.noteable_iid}#note_${n.id}`
      out.push({ id: String(n.id), url, text: `Comment by ${n.author.username} on ${url}:\n\n${n.body}` })
    }
    return out
  },
  headRef: (number) => `refs/merge-requests/${Math.trunc(number)}/head`,
}
/** Servers that glab is signed in to, since those of companies can be called anything. */
const signedIn = async () => {
  const dir = process.env.GLAB_CONFIG_DIR ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), '.config'), 'glab-cli')
  const text = await readFile(path.join(dir, 'config.yml'), 'utf8').catch(() => '')
  return [...(/^hosts:.*\n((?:[ \t]+.*\n?|#.*\n|\n)*)/m.exec(text)?.[1] ?? '').matchAll(/^ {2,4}["']?([a-z0-9.-]+(?::\d+)?)["']?:\s*$/gim)].map((m) => m[1]!.toLowerCase())
}
export const isGitlab = async (cwd: string) => {
  const urls = (await git(cwd, ['remote', '-v']).catch(() => '')).toLowerCase()
  if (!urls || /github\.com/.test(urls)) return false
  return /gitlab/.test(urls) || (await signedIn()).some((h) => urls.includes(`@${h}:`) || urls.includes(`//${h}/`) || urls.includes(`@${h}/`))
}
