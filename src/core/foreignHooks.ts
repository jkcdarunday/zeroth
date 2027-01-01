import type { Hook, HookEvent } from '../shared/types'
import type { HookOutput } from './hooks'

/** Hooks written for Claude Code and Codex: other names for the same moments, other JSON in and out. */
export const FOREIGN_EVENTS: Record<string, HookEvent> = {
  PreToolUse: 'before_tool', PostToolUse: 'after_tool', PostToolUseFailure: 'after_tool', UserPromptSubmit: 'user_message', Stop: 'run_end', SessionStart: 'thread_start', SessionEnd: 'thread_end',
  PreCompact: 'before_compact', PostCompact: 'after_compact', SubagentStart: 'subagent_start', SubagentStop: 'subagent_end', PermissionRequest: 'approval', Notification: 'approval',
  PreModelRequest: 'before_model', PostModelRequest: 'after_model', Interrupt: 'interrupt',
}
const TOOLS: Record<string, string> = { shell: 'Bash', write_file: 'Write', edit_file: 'Edit', read_file: 'Read', list_dir: 'Glob', search: 'Grep', web_search: 'WebSearch', browser_open: 'WebFetch', subagent: 'Task', update_plan: 'TodoWrite' }

type Input = { tool?: string; args?: Record<string, unknown>; [k: string]: unknown }
const toolName = (i: Input) => (i.tool === 'mcp_call' ? `mcp__${i.args?.server}__${i.args?.tool}` : TOOLS[i.tool ?? ''] ?? i.tool ?? '')

export function parseForeign(hooks: Record<string, unknown>, home: string | undefined, enabled = true): Hook[] {
  return Object.entries(hooks).flatMap(([event, groups]) => (FOREIGN_EVENTS[event] && Array.isArray(groups) ? groups : []).flatMap((g: any) => (g?.hooks ?? []).filter((h: any) => typeof h?.command === 'string' || (h?.type === 'mcp_tool' && typeof h.server === 'string' && typeof h.tool === 'string')).map((h: any): Hook => {
    const matcher = g.matcher && g.matcher !== '*' ? String(g.matcher) : undefined
    if (matcher) new RegExp(matcher)
    return { event: FOREIGN_EVENTS[event]!, foreign: event, command: typeof h.command === 'string' ? h.command : '', enabled, ...(h.type === 'mcp_tool' && { mcp: { server: h.server, tool: h.tool, ...(h.input && typeof h.input === 'object' && { input: h.input }) } }), ...(h.async === true && { async: true }),
      ...(typeof (h.commandWindows ?? h.command_windows) === 'string' && { windows: String(h.commandWindows ?? h.command_windows) }), ...(matcher && { tools: matcher }), timeout: Number(h.timeout) > 0 ? Number(h.timeout) : 600, ...(home && { home }) }
  })))
}

export function foreignApplies(h: Hook, input: Input): boolean {
  if (h.foreign === 'PostToolUse' && input.isError) return false
  if (h.foreign === 'PostToolUseFailure' && !input.isError) return false
  if (h.foreign === 'SessionStart') return !h.tools || new RegExp(`^(?:${h.tools})$`).test('startup')
  return !h.tools || !input.tool || new RegExp(`^(?:${h.tools})$`).test(toolName(input))
}

export function toForeign(h: Hook, input: Input): object {
  const a = input.args ?? {}, { path, ...rest } = a
  return {
    session_id: input.threadId, cwd: input.workspace, hook_event_name: h.foreign, permission_mode: 'default', transcript_path: '',
    ...(input.tool && { tool_name: toolName(input), tool_input: input.tool === 'mcp_call' ? a.arguments ?? {} : path === undefined ? a : { ...rest, file_path: path } }),
    ...(input.result !== undefined && { tool_response: input.result }),
    ...(h.foreign === 'UserPromptSubmit' && { prompt: input.text }),
    ...(h.foreign === 'Stop' && { stop_hook_active: !!input.again, last_assistant_message: input.text }),
    ...(input.model !== undefined && { model: input.model }), ...(h.foreign === 'PostModelRequest' && { last_assistant_message: input.text }),
    ...(h.foreign === 'SessionStart' && { source: 'startup' }), ...(h.foreign === 'PreCompact' && { trigger: 'auto' }),
    ...(h.foreign === 'Notification' && { message: input.title, notification_type: 'permission_prompt' }), ...(input.role !== undefined && { agent_type: input.role }),
  }
}

/** Exit code 2 blocks with what was written to the error output; other codes are only failures. */
export function fromForeign(h: Hook, input: Input, code: number | null, stdout: string, stderr: string): HookOutput {
  if (code === 2) {
    const why = stderr.trim() || 'blocked'
    return h.event === 'run_end' ? { text: why } : h.event === 'after_tool' ? { text: why } : { decision: 'deny', reason: why }
  }
  if (code !== 0) return {}
  let o: any
  try { o = stdout.trim().startsWith('{') ? JSON.parse(stdout) : undefined } catch {}
  if (!o) return stdout.trim() && (h.event === 'user_message' || h.event === 'thread_start') ? { text: stdout.trim() } : {}
  const s = o.hookSpecificOutput ?? {}, out: HookOutput = {}
  const said = s.permissionDecision ?? s.decision?.behavior ?? (o.decision === 'approve' ? 'allow' : o.decision === 'block' ? 'deny' : undefined)
  const why = s.permissionDecisionReason ?? s.decision?.message ?? o.reason
  if (said === 'deny' && (h.event === 'run_end' || h.event === 'after_tool')) out.text = String(why ?? 'Go on.')
  else if (['allow', 'ask', 'deny'].includes(said)) Object.assign(out, { decision: said, reason: why && String(why) })
  const changed = s.updatedInput ?? s.decision?.updatedInput
  if (changed && typeof changed === 'object') {
    const { file_path, ...rest } = changed
    out.args = input.tool === 'mcp_call' ? { ...input.args, arguments: changed } : { ...rest, ...(file_path !== undefined && { path: file_path }) }
  }
  if (s.additionalContext) out.text = [out.text, String(s.additionalContext)].filter(Boolean).join('\n')
  const replaced = s.updatedToolOutput ?? s.updatedMCPToolOutput
  if (replaced !== undefined) out.output = typeof replaced === 'string' ? replaced : JSON.stringify(replaced)
  if (o.continue === false) { out.stop = true; out.reason = String(o.stopReason ?? out.reason ?? 'A hook ended the work.') }
  return out
}
