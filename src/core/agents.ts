import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { ReasoningEffort } from '../shared/types'
import { parseFrontmatter } from './frontmatter'
import { projectDirs } from './skills'

/** A kind of agent. Custom ones live in .agents/agents/<name>.md with the prompt as body. */
export interface AgentRole {
  name: string; description: string; prompt: string; readOnly: boolean
  /** Name of a model, or "server/model". */
  model?: string
  effort?: ReasoningEffort
  /** Only these tools, MCP servers and skills; all of them when left out. */
  tools?: string[]; servers?: string[]; skills?: string[]
}

const BUILTIN: AgentRole[] = [
  {
    name: 'research', readOnly: true,
    description: 'finds things out in files or on websites without changing anything',
    prompt: 'You are a research subagent. Find out exactly what was asked, without changing anything. Your last message is all the main agent gets: give the answer with concrete evidence such as file paths with line numbers, quotes and addresses. Say what you could not find.',
  },
  {
    name: 'worker', readOnly: false,
    description: 'carries out one self-contained piece of work, including edits',
    prompt: 'You are a worker subagent. Do exactly the task you were given and nothing beyond it, and check the result. Your last message is all the main agent gets: list what you changed, by file, what you checked with the results, and anything left open.',
  },
]
export const REVIEWER: AgentRole = {
  name: 'reviewer', readOnly: true, description: '',
  prompt: `You are a code reviewer. Look for real problems introduced by the changes: bugs, broken edge cases, security holes, lost data, wrong assumptions about surrounding code. Read the surrounding code to confirm each one before reporting it. Call report_finding once for each confirmed problem. Do not report style, taste, or problems that were already there. Finding nothing is a fine result. End with one or two sentences of overall judgement.`,
}

/** Names that agent files of other programs use for the same tools. */
const TOOLS: Record<string, string[]> = {
  Bash: ['shell', 'terminal_start', 'terminal_read', 'terminal_write', 'terminal_stop'], Read: ['read_file'], Write: ['write_file'], Edit: ['edit_file'], MultiEdit: ['edit_file'], Grep: ['search'], Glob: ['list_dir'], LS: ['list_dir'],
  WebSearch: ['web_search'], WebFetch: ['web_read', 'browser_open', 'browser_read'], TodoWrite: ['update_plan'], browser: ['browser_*'], screen: ['screen_*'], android: ['android_*'], terminal: ['terminal_*'],
}
const EFFORTS: ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']
const words = (v?: string) => { const all = v?.split(/[\s,[\]"']+/).filter((x) => x && x !== '-'); return all?.length ? all : undefined }

/** Whether a role may use a tool. A name can end in * for a whole group. */
export const roleAllows = (role: AgentRole | undefined, tool: string) =>
  !role?.tools || role.tools.some((t) => (t.endsWith('*') ? tool.startsWith(t.slice(0, -1)) : t === tool))

export async function loadRoles(workspace: string, globalDirs: string[], trusted = true): Promise<AgentRole[]> {
  const roles = new Map(BUILTIN.map((r) => [r.name, r]))
  const dirs = [...globalDirs, ...(trusted ? await projectDirs(workspace) : []).map((d) => path.join(d, '.agents', 'agents'))]
  for (const dir of dirs) {
    for (const file of (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.md')).sort()) {
      const { data, body } = parseFrontmatter(await readFile(path.join(dir, file), 'utf8').catch(() => ''))
      const name = data.name || path.basename(file, '.md')
      if (!body.trim() || name === REVIEWER.name) continue
      const tools = words(data.tools)?.filter((t) => t !== '*').flatMap((t) => TOOLS[t.replace(/\(.*$/, '')] ?? [t])
      roles.set(name, {
        name, description: data.description ?? '', prompt: body.trim(), readOnly: data.access === 'read-only',
        ...(data.model && data.model !== 'inherit' && { model: data.model }), ...(EFFORTS.includes(data.effort as ReasoningEffort) && { effort: data.effort as ReasoningEffort }),
        ...(tools?.length && { tools }), ...(data.servers !== undefined && { servers: words(data.servers) ?? [] }), ...(data.skills !== undefined && { skills: words(data.skills) ?? [] }),
      })
    }
  }
  return [...roles.values()]
}
