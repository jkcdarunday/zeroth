import type { Box } from '../access'
import type { LineCount } from '../../shared/lines'
import type { Ruling } from '../rules'
import type { Decision, AgentQuestion, ApprovalMode, FileRule, Finding, Grant, ImageData, McpAppView, PlanStep, SiteAction, SiteRule } from '../../shared/types'
import type { HelperRequest, TaskRequest, ThreadRequest } from '../manage'
import type { McpHub } from '../mcp'
import type { Terminals } from '../terminals'
import type { ToolSpec } from '../../extension-api'

export interface ToolResult { text: string; images?: ImageData[]; isError?: boolean; review?: string; decisions?: Decision[]; app?: McpAppView; lines?: LineCount }

export interface Remember { origin?: string; /** The site that can be allowed or blocked for good. */ site?: string; /** The same for a program on the desktop. */ app?: string; /** Something else that can be allowed on a site for good. */ right?: { host: string; what: SiteAction }; rule?: string[]; mcpTool?: string; /** What can be allowed for the whole thread, as a key and in words. */ session?: { key: string; label: string }; grant?: Grant; /** Asks in full access too. */ always?: boolean; /** It only looks at something, so the model need not judge it. */ looks?: boolean; /** Nobody could tell the agent why it was refused, so a doubt goes to the user at once. */ unheard?: boolean }

export interface ToolContext {
  threadId: string
  /** See webOnly.ts. */
  webOnly?: boolean
  workspace: string
  /** Further folders of the project, with the same rights as the workspace. */
  folders: string[]
  mode: ApprovalMode
  signal: AbortSignal
  /** The user wrote something, which should be read soon: stop waiting, without ending what runs. */
  steered: AbortSignal
  /** Asks the user. Rejects with ToolDenied when refused. Always passes in full mode. */
  approve(title: string, detail: string, remember?: Remember): Promise<void>
  /** What the user's command rules say about running this outside the sandbox. */
  decideCommand(command: string): Ruling
  /** What the user's file rules say about a path, given as a full path. */
  access(abs: string): FileRule['access'] | undefined
  /** Commands run in a container of the project, so leaving it is always for the user to decide. */
  inside?: boolean
  /** What commands in the sandbox get besides the project. */
  box(): Promise<Box>
  /** Whether the user allowed this for the whole thread. */
  remembered(key: string): boolean
  /** Where an address on localhost is reached, when it means a server in the container. */
  reachUrl(url: string): Promise<string>
  /** Whether only the model said yes to this site, so that what matters there is looked at again. */
  judgedSite?(url: string): boolean
  siteAccess(url: string, ownChrome: boolean, what?: SiteAction): SiteRule
  /** Whether the user lets no agent use this program. */
  appBlocked(name: string): boolean
  setPlan(steps: PlanStep[]): void
  /** Asks the user a question and returns their answer. */
  ask(questions: AgentQuestion[]): Promise<string>
  /** Waits without the model; ends early when the user writes. */
  rest(seconds: number): Promise<string>
  presentPlan(plan: string): string
  readSkill(name: string, file?: string): Promise<string>
  runSubagent(o: { role: string; task: string; name?: string; continue?: string; background?: boolean }): Promise<ToolResult>
  workflow(o: { name?: string; script?: string; input?: unknown }): Promise<string>
  board(o: { to?: string; text?: string; since?: number }): string
  helpers(o: HelperRequest): Promise<string>
  threads(o: ThreadRequest): Promise<string>
  tasks(o: TaskRequest): Promise<string>
  /** Earlier threads of this project: a search, or one thread's text. */
  pastThreads(o: { query?: string; id?: string }): string
  reportFinding(f: Omit<Finding, 'id'>): void
  isMcpAllowed(tool: string): boolean
  /** The hub, limited to what this thread's project may use. */
  mcp: {
    tools(server: string): ReturnType<McpHub['tools']>
    call(server: string, tool: string, args: Record<string, unknown>): ReturnType<McpHub['call']>
    resources(server: string, uri?: string): Promise<string>
    /** Whether the user lets it run without a question. */
    free(server: string, tool: string): Promise<boolean>
    instructions(server: string): Promise<string | undefined>
    /** Name under which an approval is remembered. */
    key(server: string, tool: string): string
  }
  terminals: Terminals
  /** Returns the text to give the model. */
  updateGoal(status: 'met' | 'blocked', evidence: string): Promise<string>
}

export interface Tool extends ToolSpec {
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>
}

export class ToolDenied extends Error {}

export function str(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  if (typeof v !== 'string') throw new Error(`"${key}" must be a string`)
  return v
}
export function optNum(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key]
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`"${key}" must be a number`)
  return n
}

/** Validates against the subset of JSON Schema our tools use, with messages a model can act on. */
export function checkArgs(tool: ToolSpec, args: Record<string, unknown>): string | undefined {
  const known = Object.keys(tool.parameters.properties)
  const missing = (tool.parameters.required ?? []).filter((k) => args[k] === undefined)
  if (missing.length) return `Missing required argument(s): ${missing.join(', ')}. ${tool.name} takes: ${known.join(', ')}.`
  const unknown = Object.keys(args).filter((k) => !known.includes(k))
  if (unknown.length) return `Unknown argument(s): ${unknown.join(', ')}. ${tool.name} takes: ${known.join(', ') || 'no arguments'}.`
  return undefined
}

/** Keeps head and tail, since errors tend to be at the end of output. */
export function clip(text: string, max = 24_000): string {
  if (text.length <= max) return text
  const half = Math.floor(max / 2)
  return `${text.slice(0, half)}\n\n[... ${text.length - 2 * half} characters omitted ...]\n\n${text.slice(-half)}`
}
