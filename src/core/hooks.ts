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
/** Asks a tool of an MCP server. */
export type AskServer = (server: string, tool: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<{ text: string; isError?: boolean }>

function applies(h: Hook, event: HookEvent, input: Input): boolean {
  if (h.event !== event || !h.enabled) return false
  if (h.foreign) return foreignApplies(h, input)
  if (h.tools && input.tool && !new RegExp(`^(?:${h.tools})$`).test(input.tool)) return false
  return !h.matches || new RegExp(h.matches).test(input.args ? Object.values(input.args).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('\n') : String(input.text ?? input.detail ?? ''))
}

/** Runs matching hooks in order. A deny ends the chain; later hooks see changed arguments. */
export async function runHooks(hooks: Hook[], event: HookEvent, input: Input, cwd: string, signal: AbortSignal, mcp?: AskServer): Promise<HookOutput> {
  const out: HookOutput = {}
  for (const hook of hooks) {
    const now = { event, ...input, ...(out.args ? { args: out.args } : {}), ...(out.output !== undefined ? { result: out.output } : {}) }
    if (!applies(hook, event, now)) continue
    if (hook.async) { void runOne(hook, now, cwd, new AbortController().signal, mcp).catch(() => {}); continue }
    const r = await runOne(hook, now, cwd, signal, mcp)
    if (r.args && typeof r.args === 'object') out.args = r.args
    if (r.text) out.text = out.text ? `${out.text}\n${r.text}` : r.text
    if (typeof r.output === 'string') out.output = r.output
    if (r.stop) return { ...out, stop: true, reason: r.reason }
    if (r.decision === 'deny') return { ...out, decision: 'deny', reason: r.reason }
    if (r.decision === 'ask' || (r.decision === 'allow' && out.decision !== 'ask')) Object.assign(out, { decision: r.decision, reason: r.reason })
  }
  return out
}

/** Takes values of the event into the input of a tool, written as ${tool_input.file_path}. */
function filled(x: unknown, from: unknown): unknown {
  if (typeof x === 'string') return x.replace(/\$\{([\w.]+)\}/g, (_, at: string) => { const v = at.split('.').reduce((o: any, k) => o?.[k], from); return v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v) })
  if (Array.isArray(x)) return x.map((v) => filled(v, from))
  return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, filled(v, from)])) : x
}
async function askServer(hook: Hook, input: Input, signal: AbortSignal, mcp?: AskServer): Promise<HookOutput> {
  const { server, tool, input: wanted } = hook.mcp!, told = hook.foreign ? toForeign(hook, input) : input, seconds = hook.timeout ?? TIMEOUT_S
  const failed = (why: string) => { if (hook.foreign) return {}; throw new Error(`A hook failed (${server}: ${tool}): ${why}`) }
  if (!mcp) return failed('there are no MCP servers here')
  try {
    const r = await mcp(server, tool, (wanted ? filled(wanted, told) : told) as Record<string, unknown>, AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]))
    if (r.isError) return failed(r.text.slice(0, 500))
    if (hook.foreign) return fromForeign(hook, input, 0, r.text, '')
    return r.text.trim().startsWith('{') ? JSON.parse(r.text) : {}
  } catch (e) { signal.throwIfAborted(); return failed((e as Error).message) }
}

function runOne(hook: Hook, input: Input, cwd: string, signal: AbortSignal, mcp?: AskServer): Promise<HookOutput> {
  if (hook.mcp) return askServer(hook, input, signal, mcp)
  const command = (process.platform === 'win32' && hook.windows) || hook.command
  return new Promise((resolve, reject) => {
    const place = hook.foreign ? cwd : hook.home ?? cwd
    const env = hook.foreign ? { ...process.env, CLAUDE_PROJECT_DIR: cwd, ...(hook.home && { CLAUDE_PLUGIN_ROOT: hook.home, CODEX_PLUGIN_ROOT: hook.home, PLUGIN_ROOT: hook.home }) } : process.env
    const child = spawn(...shellArgv(command), { cwd: place, env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', late = false
    const kill = () => killTree(child.pid)
    const seconds = hook.timeout ?? TIMEOUT_S
    const timer = setTimeout(() => { late = true; kill() }, seconds * 1000)
    signal.addEventListener('abort', kill, { once: true })
    // Nothing of it outlives the app.
    process.once('exit', kill)
    child.stdout.on('data', (d) => { if (stdout.length < 1e6) stdout += d })
    child.stderr.on('data', (d) => { if (stderr.length < 1e5) stderr += d })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(hook.foreign ? toForeign(hook, input) : input))
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill); process.off('exit', kill)
      // A guard that crashed did not give its permission, so this fails closed.
      if (late || (code !== 0 && !hook.foreign)) return reject(new Error(`A hook failed (${command}): ${late ? `it took longer than ${seconds} seconds` : stderr.trim().slice(-500) || `exit code ${code}`}`))
      if (hook.foreign) return resolve(fromForeign(hook, input, code, stdout, stderr))
      try { resolve(stdout.trim().startsWith('{') ? JSON.parse(stdout) : {}) } catch { reject(new Error(`A hook printed invalid JSON (${command}).`)) }
    })
  })
}
