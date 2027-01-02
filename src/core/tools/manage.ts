import { type Tool, optNum, str } from './types'

const s = (description: string) => ({ type: 'string', description })
const opt = (args: Record<string, unknown>, key: string) => (args[key] === undefined || args[key] === null || args[key] === '' ? undefined : str(args, key))
const pick = <T extends string>(args: Record<string, unknown>, key: string, of: readonly T[]): T => {
  const v = str(args, key) as T
  if (!of.includes(v)) throw new Error(`"${key}" must be one of: ${of.join(', ')}`)
  return v
}

const HELPER = ['list', 'wait', 'steer', 'stop'] as const
export type HelperAction = (typeof HELPER)[number]
const helpersTool: Tool = {
  name: 'subagents',
  description: 'Look after the subagents of this thread: "list" them, "wait" for a report (of one, or of the first to finish), "steer" one that is working with a further message, or "stop" one.',
  parameters: { type: 'object', properties: { action: { type: 'string', enum: HELPER }, id: s('Id of the subagent; optional for list and wait'), message: s('For steer: what it should know'), seconds: { type: 'number', description: 'For wait: at most this long (default 300)' } }, required: ['action'] },
  async run(args, ctx) { return { text: await ctx.helpers({ action: pick(args, 'action', HELPER), id: opt(args, 'id'), message: opt(args, 'message'), seconds: Math.min(3600, Math.max(1, optNum(args, 'seconds') ?? 300)) }) } },
}

const THREAD = ['start', 'send', 'rename', 'archive', 'unarchive', 'pin', 'unpin', 'places', 'move'] as const
export type ThreadAction = (typeof THREAD)[number]
const threadsTool: Tool = {
  name: 'manage_threads',
  description: 'Work with other threads of this project, which the user sees in the sidebar: "start" one with a first message, "send" a message to one, whose agent then answers you, "rename", "archive", "unarchive", "pin" or "unpin" it. "places" lists the other computers of the user that have this project, and "move" takes a thread there with its files. Only when the user asks for it or names a thread; for help with your own task use subagent. To find and read threads use past_threads.',
  parameters: { type: 'object', properties: { action: { type: 'string', enum: THREAD }, id: s('Id of the thread, except for start; "this" is your own'), message: s('For start and send'), title: s('For start and rename'), to: s('For move: one of the places'), project: s('For start, only if you look after several projects: which one'), answer: { type: 'boolean', description: 'For send: false leaves only a note, which wakes nobody and is not answered. For start: true to get its result as a message' }, separate_copy: { type: 'boolean', description: 'For start: work in a separate copy of the project' } }, required: ['action'] },
  async run(args, ctx) { return { text: await ctx.threads({ action: pick(args, 'action', THREAD), id: opt(args, 'id'), message: opt(args, 'message'), title: opt(args, 'title'), to: opt(args, 'to'), project: opt(args, 'project'), copy: args.separate_copy === true, answer: typeof args.answer === 'boolean' ? args.answer : undefined }) } },
}

const TASK = ['list', 'create', 'change', 'delete'] as const
export type TaskAction = (typeof TASK)[number]
const tasksTool: Tool = {
  name: 'scheduled_tasks',
  description: 'List, create, change or delete scheduled tasks of this project: prompts that run by themselves at set times while Zeroth is open. The user confirms every change.',
  parameters: { type: 'object', properties: { action: { type: 'string', enum: TASK }, id: s('Id of the task, for change and delete'), name: s('Short name'), when: s('"every 30 minutes", "daily at 9:00", five cron fields, or an RRULE'), prompt: s('What to do each time; it has to stand on its own unless it runs in this thread'), here: { type: 'boolean', description: 'Continue this thread instead of starting a new one each time' }, enabled: { type: 'boolean', description: 'Off keeps the task without running it' } }, required: ['action'] },
  async run(args, ctx) { return { text: await ctx.tasks({ action: pick(args, 'action', TASK), id: opt(args, 'id'), name: opt(args, 'name'), when: opt(args, 'when'), prompt: opt(args, 'prompt'), here: typeof args.here === 'boolean' ? args.here : undefined, enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined }) } },
}

const boardTool: Tool = {
  name: 'board',
  description: 'The notice board that you share with the main agent and the other subagents of this task. Without "text" it shows the notes; with "text" it adds one, for one of them ("to") or for all. A working agent sees a note addressed to it before its next step. Use it to hand over results, claim files, or ask one another; keep notes short.',
  parameters: { type: 'object', properties: { text: s('Your note'), to: s('Name of the reader, "main" for the main agent; leave out for all'), since: { type: 'number', description: 'Show only notes after this number' } } },
  async run(args, ctx) { return { text: ctx.board({ text: opt(args, 'text'), to: opt(args, 'to')?.replace(/^@/, ''), since: optNum(args, 'since') }) } },
}

const workflowTool: Tool = {
  name: 'run_workflow',
  description: `Run a script that directs many subagents, for work with many like parts or fixed stages (review every file, research then verify). Give the "name" of a workflow of the project, or write the "script" yourself. It is the body of an async JavaScript function with these at hand:
agent(prompt, { role, label, phase, model, schema }) starts a subagent and returns its report, or an object when schema (JSON Schema) is given; parallel([() => ..., ...]) runs several and returns all results, null for failed ones; pipeline(items, stage1, stage2, ...) sends each item through the stages; phase(name) names the part that follows; log(text) tells the user; args is your "input". It ends with return. The script itself has no files or network; only its agents do. Use it only when the user asks for it or for work on a large scale.`,
  parameters: { type: 'object', properties: { name: s('Name of a workflow script of the project'), script: s('The script'), input: { description: 'Passed to the script as args' } } },
  async run(args, ctx) { return { text: await ctx.workflow({ name: opt(args, 'name'), script: opt(args, 'script'), input: args.input }) } },
}

export const manageTools: Tool[] = [helpersTool, boardTool, workflowTool, threadsTool, tasksTool]
