import { spawn } from 'node:child_process'
import type { Hook, HookEvent } from '../shared/types'
import { foreignApplies, fromForeign, toForeign } from './foreignHooks'
import { killTree, shellArgv } from './tools/sandbox'

/** What a hook may print as JSON. Anything else it prints is ignored. */
export interface HookOutput {
  decision?: 'allow' | 'ask' | 'deny'
  reason?: string
  /** before_tool: replaces the tool's arguments. */
  args?: Record<string, unknown>
  /** user_message and after_tool: extra text for the model. run_end: keeps the run going with this message. */
  text?: string
  /** after_tool: what the model gets instead of the tool's own result. */
  output?: string
  /** Ends the run, with `reason` shown to the user. */
  stop?: boolean
}
type Input = { tool?: string; args?: Record<string, unknown>; [k: string]: unknown }

const TIMEOUT_S = 60

function applies(h: Hook, event: HookEvent, input: Input): boolean {
  if (h.event !== event || !h.enabled) return false
  if (h.foreign) return foreignApplies(h, input)
  if (h.tools && input.tool && !new RegExp(`^(?:${h.tools})$`).test(input.tool)) return false
  return !h.matches || new RegExp(h.matches).test(input.args ? Object.values(input.args).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('\n') : String(input.text ?? input.detail ?? ''))
}

/** Runs matching hooks in order. A deny ends the chain; later hooks see changed arguments. */
export async function runHooks(hooks: Hook[], event: HookEvent, input: Input, cwd: string, signal: AbortSignal): Promise<HookOutput> {
  const out: HookOutput = {}
  for (const hook of hooks) {
    const now = { event, ...input, ...(out.args ? { args: out.args } : {}), ...(out.output !== undefined ? { result: out.output } : {}) }
    if (!applies(hook, event, now)) continue
    const r = await runOne(hook, now, cwd, signal)
    if (r.args && typeof r.args === 'object') out.args = r.args
    if (r.text) out.text = out.text ? `${out.text}\n${r.text}` : r.text
    if (typeof r.output === 'string') out.output = r.output
    if (r.stop) return { ...out, stop: true, reason: r.reason }
    if (r.decision === 'deny') return { ...out, decision: 'deny', reason: r.reason }
    if (r.decision === 'ask' || (r.decision === 'allow' && out.decision !== 'ask')) Object.assign(out, { decision: r.decision, reason: r.reason })
  }
  return out
}

function runOne(hook: Hook, input: Input, cwd: string, signal: AbortSignal): Promise<HookOutput> {
  const { command } = hook
  return new Promise((resolve, reject) => {
    const place = hook.foreign ? cwd : hook.home ?? cwd
    const env = hook.foreign ? { ...process.env, CLAUDE_PROJECT_DIR: cwd, ...(hook.home && { CLAUDE_PLUGIN_ROOT: hook.home, CODEX_PLUGIN_ROOT: hook.home, PLUGIN_ROOT: hook.home }) } : process.env
    const child = spawn(...shellArgv(command), { cwd: place, env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', late = false
    const kill = () => killTree(child.pid)
    const seconds = hook.timeout ?? TIMEOUT_S
    const timer = setTimeout(() => { late = true; kill() }, seconds * 1000)
    signal.addEventListener('abort', kill, { once: true })
    child.stdout.on('data', (d) => { if (stdout.length < 1e6) stdout += d })
    child.stderr.on('data', (d) => { if (stderr.length < 1e5) stderr += d })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(hook.foreign ? toForeign(hook, input) : input))
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      // A guard that crashed did not give its permission, so this fails closed.
      if (late || (code !== 0 && !hook.foreign)) return reject(new Error(`A hook failed (${command}): ${late ? `it took longer than ${seconds} seconds` : stderr.trim().slice(-500) || `exit code ${code}`}`))
      if (hook.foreign) return resolve(fromForeign(hook, input, code, stdout, stderr))
      try { resolve(stdout.trim().startsWith('{') ? JSON.parse(stdout) : {}) } catch { reject(new Error(`A hook printed invalid JSON (${command}).`)) }
    })
  })
}
