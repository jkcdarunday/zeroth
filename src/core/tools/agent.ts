import { manageTools } from './manage'
import type { SandboxLevel } from './sandbox'
import { type Tool, type ToolContext, clip, optNum, str } from './types'
import { authorizeCommand } from './workspace'

const s = (description: string) => ({ type: 'string', description })
const n = (description: string) => ({ type: 'number', description })
const optStr = (args: Record<string, unknown>, key: string) => (args[key] === undefined || args[key] === null || args[key] === '' ? undefined : str(args, key))

const askTool: Tool = {
  name: 'ask_user',
  description: 'Ask the user and wait for the answer. Only for decisions that are theirs to make and that change the result; never for things you can find out yourself. Several questions that belong together go in one call.',
  parameters: { type: 'object', properties: {
    question: s('The question'), options: { type: 'array', items: { type: 'string' }, description: 'Up to 6 suggested answers' }, multiple: { type: 'boolean', description: 'More than one answer can be picked' },
    more: { type: 'array', description: 'Up to 3 further questions, asked in the same card', items: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, multiple: { type: 'boolean' } }, required: ['question'] } },
  }, required: ['question'] },
  async run(args, ctx) {
    const one = (a: Record<string, unknown>) => ({ question: str(a, 'question'), options: Array.isArray(a.options) ? a.options.map(String).slice(0, 6) : [], multiple: a.multiple === true })
    const more = Array.isArray(args.more) ? args.more.filter((x) => x && typeof x === 'object').slice(0, 3) as Record<string, unknown>[] : []
    return { text: `The user answered: ${await ctx.ask([one(args), ...more.map(one)])}` }
  },
}

const planTool: Tool = {
  name: 'present_plan',
  description: 'Only in plan mode: show the user your complete plan as Markdown and stop until they respond. Cover the goal, the approach, the files to change, and how the result will be checked.',
  parameters: { type: 'object', properties: { plan: s('The complete plan in Markdown') }, required: ['plan'] },
  async run(args, ctx) { return { text: ctx.presentPlan(str(args, 'plan')) } },
}

const skillTool: Tool = {
  name: 'use_skill',
  description: 'Load the instructions of a skill listed in your system prompt, or a file that belongs to it. Load a skill before doing a task it covers.',
  parameters: { type: 'object', properties: { name: s('Skill name'), file: s('A file of the skill; leave out for its instructions') }, required: ['name'] },
  async run(args, ctx) { return { text: clip(await ctx.readSkill(str(args, 'name'), optStr(args, 'file')), 40_000) } },
}

const subagentTool: Tool = {
  name: 'subagent',
  description: 'Hand a self-contained task to a helper with an empty memory, and get back only its final report. Good for searching widely or for separate pieces of work, because it keeps your own context small. It knows nothing of this conversation: state the goal, the relevant paths, and what to report. Roles are listed in your system prompt. To give more work to an earlier helper, which remembers what it did, pass its id as "continue". With background=true you carry on at once and its report arrives later as a message.',
  parameters: { type: 'object', properties: { role: s('Role name, such as research or worker'), name: s('Short label for the user'), task: s('Everything the helper needs to know'), continue: s('Id of an earlier subagent'), background: { type: 'boolean', description: 'Do not wait for the report' } }, required: ['role', 'task'] },
  run: (args, ctx) => ctx.runSubagent({ role: str(args, 'role'), task: str(args, 'task'), name: optStr(args, 'name'), continue: optStr(args, 'continue'), background: args.background === true }),
}

const pastTool: Tool = {
  name: 'past_threads',
  description: 'Search earlier threads of this project, or read one by its id. Use it when the user refers to earlier work, or when a decision may have been made before.',
  parameters: { type: 'object', properties: { query: s('Words to look for'), id: s('Read this thread') } },
  async run(args, ctx) { return { text: clip(ctx.pastThreads({ query: optStr(args, 'query'), id: optStr(args, 'id') }), 20_000) } },
}

const findingTool: Tool = {
  name: 'report_finding',
  description: 'Report one confirmed problem in the changes under review.',
  parameters: {
    type: 'object',
    properties: { file: s('Path from the repository root'), line: n('Line number in the new version'), severity: { type: 'string', enum: ['high', 'medium', 'low'] }, text: s('What goes wrong, and when') },
    required: ['file', 'line', 'severity', 'text'],
  },
  async run(args, ctx) {
    const severity = args.severity === 'high' || args.severity === 'low' ? args.severity : 'medium'
    ctx.reportFinding({ file: str(args, 'file').replace(/^\.\//, ''), line: optNum(args, 'line') ?? 1, severity, text: str(args, 'text') })
    return { text: 'Recorded.' }
  },
}

const terminalStart: Tool = {
  name: 'terminal_start',
  description: 'Start a long-running command, such as a dev server or watcher, in a terminal the user can see. Returns at once with an id and the first output. The sandbox rules of the shell tool apply; a server that the browser or other commands must reach needs unsandboxed=true.',
  parameters: { type: 'object', properties: { command: s('Bash command'), name: s('Short label'), unsandboxed: { type: 'boolean', description: 'Run without the sandbox' }, reason: s('Why the sandbox must be left') }, required: ['command'] },
  async run(args, ctx) {
    if (ctx.mode === 'read-only') throw new Error('Long-running commands cannot be started in read-only or plan mode.')
    const command = str(args, 'command')
    const level: SandboxLevel = await authorizeCommand(ctx, command, args.unsandboxed === true, args.reason)
    const box = await ctx.box()
    if (level === 'workspace-write') await box.inside?.start()
    const { info } = ctx.terminals.start(ctx.threadId, ctx.workspace, { command, name: optStr(args, 'name'), level, agent: true, folders: ctx.folders, box })
    const text = await ctx.terminals.read(info.id, ctx.threadId, { waitMs: 4000, signal: ctx.signal })
    return { text: `Terminal ${info.id}${stateOf(ctx, info.id)}\n${clip(text, 8000) || '(no output yet)'}` }
  },
}
const stateOf = (ctx: ToolContext, id: string) => {
  const t = ctx.terminals.info(id, ctx.threadId)
  return `${t.exitCode === undefined ? ' is running' : ` ended with exit code ${t.exitCode}`}${t.inside ? ' (in the container: other commands there and the browser reach it on localhost)' : t.sandboxed ? ' (sandboxed: not reachable from the browser or other commands)' : ''}`
}

const terminalRead: Tool = {
  name: 'terminal_read',
  description: 'Read the latest output of a terminal, including ones the user opened. Without an id, lists all terminals.',
  parameters: { type: 'object', properties: { id: s('Terminal id'), wait_seconds: n('Wait up to this long for new output first (max 600)') } },
  async run(args, ctx) {
    const id = optStr(args, 'id')
    if (!id) {
      const all = ctx.terminals.list(ctx.threadId)
      return { text: all.map((t) => `${t.id} "${t.name}"${stateOf(ctx, t.id)}${t.agent ? '' : ', opened by the user'}`).join('\n') || 'No terminals are open.' }
    }
    const wait = Math.min(Math.max(optNum(args, 'wait_seconds') ?? 0, 0), 600)
    const text = await ctx.terminals.read(id, ctx.threadId, { waitMs: wait * 1000, signal: AbortSignal.any([ctx.signal, ctx.steered]) })
    return { text: `Terminal ${id}${stateOf(ctx, id)}\n${text.length > 12_000 ? `[...]\n${text.slice(-12_000)}` : text || '(no output)'}` }
  },
}

const terminalWrite: Tool = {
  name: 'terminal_write',
  description: 'Type into a terminal that you started, for programs that wait for input. End with \\n to press Enter; \\u0003 is Ctrl+C.',
  parameters: { type: 'object', properties: { id: s('Terminal id'), text: s('What to type') }, required: ['id', 'text'] },
  async run(args, ctx) {
    const id = str(args, 'id'), text = str(args, 'text')
    const t = ctx.terminals.info(id, ctx.threadId)
    if (!t.agent) throw new Error('That terminal belongs to the user. Start your own with terminal_start.')
    if (ctx.mode === 'read-only') throw new Error('Not possible in read-only or plan mode.')
    // Typing into an unsandboxed shell could run anything, so it needs the same consent as a command.
    if (!t.sandboxed || ctx.mode === 'ask') await ctx.approve(`Type into the terminal "${t.name}"`, text)
    ctx.terminals.write(id, text)
    const out = await ctx.terminals.read(id, ctx.threadId, { waitMs: 3000, signal: ctx.signal })
    return { text: `Terminal ${id}${stateOf(ctx, id)}\n${out.slice(-6000)}` }
  },
}

const terminalStop: Tool = {
  name: 'terminal_stop',
  description: 'Stop a terminal that you started.',
  parameters: { type: 'object', properties: { id: s('Terminal id') }, required: ['id'] },
  async run(args, ctx) {
    const id = str(args, 'id')
    if (!ctx.terminals.info(id, ctx.threadId).agent) throw new Error('That terminal belongs to the user.')
    await ctx.terminals.stop(id)
    return { text: `Terminal ${id}${stateOf(ctx, id)}` }
  },
}

const waitTool: Tool = {
  name: 'wait',
  description: 'Rest for a while without doing anything, for example between two checks of something that takes its time. Ends early when the user writes. To wait for a terminal, prefer terminal_read with its own wait.',
  parameters: { type: 'object', properties: { seconds: n('1 to 3600'), reason: s('What you are waiting for') }, required: ['seconds', 'reason'] },
  async run(args, ctx) { return { text: await ctx.rest(Math.min(3600, Math.max(1, optNum(args, 'seconds') ?? 60))) } },
}

export const agentTools: Tool[] = [askTool, waitTool, planTool, skillTool, subagentTool, pastTool, terminalStart, terminalRead, terminalWrite, terminalStop, ...manageTools]
export const reviewTools: Tool[] = [findingTool]

/** Only offered when MCP servers are set up. Their tool lists are fetched on demand to keep the prompt small. */
export const mcpTools: Tool[] = [
  {
    name: 'mcp_list_tools',
    description: 'List the tools of an MCP server with their arguments. Call this before the first mcp_call to that server.',
    parameters: { type: 'object', properties: { server: s('Server name'), filter: s('Only tools whose name or description contains this') }, required: ['server'] },
    async run(args, ctx) {
      const filter = optStr(args, 'filter')?.toLowerCase()
      const tools = (await ctx.mcp.tools(str(args, 'server'))).filter((t) => !filter || `${t.name} ${t.description}`.toLowerCase().includes(filter))
      const about = filter ? undefined : await ctx.mcp.instructions(str(args, 'server'))
      const intro = about ? `The server says about itself:\n${about}\n\n` : ''
      const full = intro + tools.map((t) => `## ${t.name}\n${clip(t.description ?? '', 1500)}\nArguments: ${JSON.stringify(t.inputSchema)}`).join('\n\n')
      if (full.length <= 30_000) return { text: full || 'No tools.' }
      return { text: `${intro}${tools.length} tools; use "filter" to see arguments.\n${tools.map((t) => `- ${t.name}: ${(t.description ?? '').split('\n')[0]!.slice(0, 140)}`).join('\n')}` }
    },
  },
  {
    name: 'mcp_call',
    description: 'Call a tool of an MCP server.',
    parameters: { type: 'object', properties: { server: s('Server name'), tool: s('Tool name'), arguments: { type: 'object', description: 'Arguments as described by mcp_list_tools' } }, required: ['server', 'tool'] },
    async run(args, ctx) {
      const server = str(args, 'server'), tool = str(args, 'tool')
      let input = args.arguments ?? {}
      if (typeof input === 'string') { try { input = JSON.parse(input) } catch { throw new Error('"arguments" must be an object.') } }
      if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('"arguments" must be an object.')
      // Before asking the user, who should not have to judge a call that cannot work.
      const known = (await ctx.mcp.tools(server)).map((t) => t.name)
      if (!known.includes(tool)) throw new Error(`"${server}" has no tool "${tool}". It has: ${known.join(', ')}`)
      const key = ctx.mcp.key(server, tool)
      if (!ctx.isMcpAllowed(key) && !(await ctx.mcp.free(server, tool))) await ctx.approve(`Use ${tool} from ${server}`, clip(JSON.stringify(input, null, 2), 6000), { mcpTool: key })
      const r = await ctx.mcp.call(server, tool, input as Record<string, unknown>)
      return { ...r, text: clip(r.text) || '(no output)' }
    },
  },
  {
    name: 'mcp_read',
    description: 'List the resources (documents and data) an MCP server offers, or read one by its uri.',
    parameters: { type: 'object', properties: { server: s('Server name'), uri: s('Leave out to list them') }, required: ['server'] },
    async run(args, ctx) {
      const server = str(args, 'server'), uri = optStr(args, 'uri')
      const key = ctx.mcp.key(server, 'resources')
      if (uri && !ctx.isMcpAllowed(key)) await ctx.approve(`Read from ${server}`, uri, { mcpTool: key })
      return { text: clip(await ctx.mcp.resources(server, uri), 40_000) }
    },
  },
]
