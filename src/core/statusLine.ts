import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import type { StatusInfo, Thread } from '../shared/types'
import { git, repoRoot } from './git'
import { killTree, shellArgv } from './tools/sandbox'

/** What the line under the message box shows of the repository. */
export async function repoStatus(cwd: string): Promise<StatusInfo> {
  const root = await stat(cwd).then(() => repoRoot(cwd), () => undefined)
  if (!root) return {}
  const [branch, tracked, fresh] = await Promise.all([
    git(root, ['symbolic-ref', '-q', '--short', 'HEAD']).catch(() => git(root, ['rev-parse', '--short', 'HEAD'])).then((s) => s.trim(), () => undefined),
    git(root, ['diff', '--no-ext-diff', '--no-textconv', '--numstat', 'HEAD'], { timeout: 10_000 }).catch(() => ''),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z'], { timeout: 10_000 }).catch(() => ''),
  ])
  const rows = tracked.split('\n').filter(Boolean).map((l) => l.split('\t')), sum = (i: number) => rows.reduce((n, r) => n + (Number(r[i]) || 0), 0)
  return { branch, files: rows.length + fresh.split('\0').filter(Boolean).length, plus: sum(0), minus: sum(1) }
}

/** What the user's own command learns, in the words that Claude Code uses, so that scripts written for it work here too. */
export function statusFacts(t: Thread, folders: string[], repo: StatusInfo, window: number, version: string): object {
  const u = t.usage, used = u ? u.promptTokens + u.outputTokens : 0, part = window ? Math.min(100, Math.round((used / window) * 100)) : 0
  return {
    hook_event_name: 'Status', session_id: t.id, session_name: t.title, cwd: t.workspace, version,
    model: { id: t.model?.model ?? '', display_name: t.model?.model ?? '' },
    workspace: { current_dir: t.workspace, project_dir: t.project || t.workspace, added_dirs: folders },
    effort: { level: t.effort },
    cost: { total_cost_usd: 0, total_duration_ms: Date.now() - t.createdAt, total_lines_added: repo.plus ?? 0, total_lines_removed: repo.minus ?? 0 },
    context_window: {
      context_window_size: window, total_input_tokens: u?.promptTokens ?? 0, total_output_tokens: u?.outputTokens ?? 0, used_percentage: part, remaining_percentage: 100 - part,
      current_usage: u ? { input_tokens: u.promptTokens - (u.cached ?? 0), output_tokens: u.outputTokens, cache_creation_input_tokens: 0, cache_read_input_tokens: u.cached ?? 0 } : null,
    },
    zeroth: { branch: repo.branch, files: repo.files, permissions: t.approvalMode, speed: u?.speed, took: t.took, goal: t.goal?.condition },
  }
}

interface Going { kill(): void; newer?: Promise<string | undefined> }
const running = new Map<string, Going>()
/** Runs the user's own command. A newer request for the same thread ends the one before, which then answers the same. */
export function ownLine(id: string, command: string, facts: object, cwd: string): Promise<string | undefined> {
  const before = running.get(id), me: Going = { kill: () => {} }
  running.set(id, me)
  const line = new Promise<string | undefined>((resolve) => {
    const child = spawn(...shellArgv(command), { cwd, env: { ...process.env, COLUMNS: '120', LINES: '3' }, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    me.kill = () => killTree(child.pid)
    const timer = setTimeout(me.kill, 5000)
    const done = (text?: string) => { clearTimeout(timer); if (running.get(id) === me) running.delete(id); resolve(me.newer ?? text) }
    child.stdout.setEncoding('utf8').on('data', (d: string) => { if (out.length < 20_000) out += d })
    child.stdin.on('error', () => {}).end(JSON.stringify(facts))
    child.on('error', () => done())
    child.on('close', (code) => done(code === 0 && out.trim() ? out.trimEnd().split('\n').slice(0, 3).join('\n') : undefined))
  })
  if (before) { before.newer = line; before.kill() }
  return line
}
