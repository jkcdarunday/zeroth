import { VERSION } from '../shared/version'
import { NAME } from '../shared/brand'
import { type Sight, sightOf } from './sight'
import { Circles, STUCK, stuckAt } from './circles'
import { LOCAL_HOST } from './containerPorts'
import { contextOf } from '../shared/context'
import type { ContainerSpec, Containers, Inside } from './containers'
import { readFile, readdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import path from 'node:path'
import type { Answer, Preset, Decision, Judged, ContextUse, CoordinateSpace, AgentQuestion, ApprovalDecision, ApprovalRequest, EngineEvent, Finding, Goal, Grant, Hook, HookEvent, ImageData, McpServer, PackInfo, Message, ModelInfo, ModelRef, ModelSettings, RunStatus, Settings, TextFile, Thread, ThreadMeta, ThreadStart, ToolCall, SiteAction, SiteRule, Sender } from '../shared/types'
import { type AgentRole, REVIEWER, loadRoles, roleAllows } from './agents'
import { namedThread, threadKey } from './fromThread'
import { type HookOutput, runHooks } from './hooks'
import { type Parcel, type RepoFacts, arrivingMode, carry, packFiles } from './move'
import { type Pack, type Plugin, loadPack, loadPlugins, packInfo } from './packs'
import { toMarkdown } from './transcript'
import type { McpHub } from './mcp'
import { applyPatch, defaultBranch, diff, isBranch, isCommit, repoRoot, repoState, reviewParts, snapshot } from './git'
import { parseSchedule } from './schedule'
import { type Skill, fillArguments, loadSkills, readSkill, skillsIn } from './skills'
import { exec, sandboxAvailable, shellArgv } from './tools/sandbox'
import type { Terminals } from './terminals'
import { forWebOnly, ownFile } from './webOnly'
import type { Worktrees } from './worktrees'
import { contextUse } from './contextUse'
import { COMPACT_PROMPT, compactionCut, estimateTokens, modelMessages } from './context'
import { goalAuditText, goalContinueText, goalStartText, parseGoalCommand, planContinueText, KEEP_GOING } from './goal'
import { siteKey, siteRule } from './hosts'
import { type Box, accessOf, opened } from './access'
import type { ApprovalMode } from '../shared/types'
import { RANK } from './manage'
import type { Nets } from './nets'
import { projectFile } from './projectFile'
import type { Span, Telemetry } from './otel'
import { ruleOn } from './rules'
import { type HelperRequest, manageHelpers, manageTasks, manageThreads } from './manage'
import { buildSystemPrompt, globalInstructions } from './prompt'
import { REVIEW_SYSTEM, type Risk, canReview, parseReview, reviewPrompt } from './reviewer'
import type { AgentEvent, AgentTurn, ChatRequest, ModelProvider, StreamEvent, ToolSpec } from '../extension-api'
import { toldTo } from './told'
import { extractTextToolCalls } from '../extension-api/toolText'
import { acquireSlot } from './providers/queue'
import type { ProviderRegistry } from './providers/registry'
import type { Store } from './store'
import { agentTools, mcpTools, reviewTools } from './tools/agent'
import { LIGHT_BELOW, describe, lightTools, switchedOff, unwrap } from './tools/light'
import { namedTools } from './tools/named'
import { type Remember, type Tool, type ToolContext, ToolDenied, type ToolResult, checkArgs, clip } from './tools/types'
import { JUDGE_SYSTEM, judgePrompt, parseVerdict } from './goalJudge'
import { runScript } from './script'
import { jsonIn, mismatch } from './structured'
import { imageTool } from './tools/image'
import { readWeb, webSearch } from './tools/web'
import { styleText } from './style'
import { workspaceTools } from './tools/workspace'
import { titleOf } from './title'

type NewMessage = Omit<Message, 'id' | 'createdAt'>
const answerOf = ({ text, reasoning, thought, createdAt }: Message): Answer => ({ text, reasoning, thought, createdAt })
export type ThreadPatch = Partial<Pick<Thread, 'title' | 'model' | 'approvalMode' | 'effort' | 'pinned' | 'unread' | 'planning' | 'findings' | 'start' | 'profile' | 'grants' | 'recap' | 'follow' | 'persistent' | 'preset' | 'inbox'>>

/** Keeps the time that a goal is active, whatever changes it. */
function timed(was: Goal | undefined, goal: Goal): Goal {
  const now = Date.now()
  if (goal.status === 'active') return was?.status === 'active' && was.since ? { ...goal, since: goal.since ?? now } : { ...goal, since: now }
  return goal.since ? { ...goal, since: undefined, active: (goal.active ?? 0) + now - goal.since } : goal
}

/** Safety net for a model that never stops calling tools. */
const MAX_STEPS = 300

const PLAN_CONTEXT = `[Plan mode. Do not change anything yet. Explore the project with read-only tools, ask_user about decisions that are the user's to make, then call present_plan with the complete plan. The user will approve it or comment on it.]`
const PLAN_FEEDBACK = '[Still in plan mode. Take this into account and call present_plan again with the complete, updated plan. Do not change anything yet.]'
/** Tools that need the user's thread, not a helper's. */
const MAIN_ONLY = new Set(['subagent', 'subagents', 'run_workflow', 'manage_threads', 'scheduled_tasks', 'present_plan', 'update_goal', 'ask_user'])
/** What an agent file cannot take away, since the work itself depends on it. */
const ALWAYS = new Set(['present_plan', 'update_plan', 'update_goal', 'ask_user', 'report_finding'])
const stricter = (a: ApprovalMode | undefined, b: ApprovalMode) => (a && RANK[a] <= RANK[b] ? a : b)
/** Full access that is switched off holds nowhere, whatever a project or an older thread says. */
const withoutFull = (mode: ApprovalMode, s: Settings): ApprovalMode => (mode !== 'full' || s.fullAccess ? mode : s.defaultApprovalMode === 'full' ? 'review' : s.defaultApprovalMode)
/** What is left in lockdown. */
const LOCAL = new Set(['read_file', 'list_dir', 'search', 'shell', 'update_plan', 'update_goal', 'ask_user', 'present_plan', 'use_skill', 'past_threads', 'subagent', 'subagents', 'board'])
const WRITES = new Set(['write_file', 'edit_file', 'make_document', 'terminal_start', 'terminal_write', 'terminal_stop'])
/** A run_end hook may keep a run going this often. */
const MAX_HOOK_CONTINUES = 10

export interface EngineDeps {
  store: Store
  registry: ProviderRegistry
  worktrees: Worktrees
  settings: Settings
  mcp: McpHub
  terminals: Terminals
  emit(e: EngineEvent): void
  /** Personal skills and agents, for all projects. */
  skillDirs?: string[]
  agentDirs?: string[]
  /** Folders whose AGENTS.md holds for all projects. */
  instructionDirs?: string[]
  pluginDir?: string
  extraTools?(threadId: string): Tool[]
  /** The plugins were read again. */
  onPlugins?(): void
  onIdle?(thread: Thread, failed: boolean): void
  /** Who an assistant is, for its system prompt. Only a new `key` makes that be built again. */
  persona?(t: Thread): { key: string; text: string } | undefined
  /** Makes the thread a security scan and returns what its agent is to do. */
  scan?(t: Thread, words: string): Promise<string>
  onUsage?(read: number, written: number): void
  nets?: Nets
  containers?: Containers
  /** Starts the search server of Zeroth if need be, and says where it answers. */
  search?(): Promise<string>
  /** Before and after an agent wrote a file. */
  onWrote?(threadId: string, abs: string): Promise<void>
  telemetry?: Telemetry
  /** Puts a long text that was attached into a file, and says where. */
  keepText?(name: string, text: string, folder: string): Promise<string>
  /** Where those are. */
  keptTexts?: string
  onRan?(thread: Thread, ms: number): void
  /** Notes from earlier threads, for the first message. */
  memories?(thread: Thread): string | undefined
  /** The engine changed settings itself, for example by remembering a rule. */
  onSettings?(): void
}

export interface SendOptions { queue?: boolean; files?: TextFile[]; /** Nobody is there to answer, so anything that asks is denied. */ unattended?: boolean; /** Not the user's words. */ wake?: boolean; /** The one of the waiting messages this is. */ waited?: string; /** Another thread wrote it. */ from?: Sender; /** With `wake`: it comes of what the thread itself had begun. */ echo?: boolean }

interface Run {
  abort: AbortController
  queue: Message[]
  /** Fires when the user writes: whatever keeps the agent from reading it ends, but no command does. New after each reading. */
  steer: AbortController
  step: number
  done: Promise<void>
  unattended?: boolean
  /** Arguments of the call in progress, for hooks. */
  args?: Record<string, unknown>
  /** What the user allowed for this run only. */
  grants?: Grant[]
  /** How often in a row the model did not approve something itself. */
  refused?: number
  /** It was told no and may find another way. The next time the user is asked. */
  warned?: boolean
  /** Decisions of the call in progress, and why the model left the next one to the user. */
  decisions?: Decision[]
  doubt?: string
  /** What that check has let through, by app or site and purpose. */
  passed?: Set<string>
  span?: Span
  /** Why a hook ends the run. */
  ended?: string
  /** Stopped only so that the user's message is read at once. */
  hurried?: boolean
  /** It showed a plan, and ends with that. */
  planned?: boolean
  /** End the run after the current tool calls and wait for the user. */
  pause?: boolean
  error?: string
  hookContinues: number
  /** Continuations for open steps of the plan, and the step at which the last one was sent. */
  pushed?: { count: number; at: number }
  /** Step at which a "met" claim was sent back for an audit. */
  auditedAt?: number
  /** How often the independent check said no. */
  refusals?: number
  circles: Circles
  /** Why the model has to be stopped: it repeats itself. */
  stuck?: string
}

const confetti = (burst: () => void): Tool => ({
  name: 'show_confetti', description: 'Lets confetti rain in the window. Only when the user asks for it or celebrates something.', parameters: { type: 'object', properties: {} },
  run: async () => { burst(); return { text: 'Confetti is falling.' } },
})

/** Problems that often pass by themselves. */
const FLEETING = /fetch failed|ECONN|Nothing is running at|Connection closed by|EPIPE|socket hang up|terminated|other side closed|returned (408|425|429|5\d\d)/i
const same = (a?: ModelRef, b?: ModelRef) => a?.model === b?.model && a?.providerId === b?.providerId

/** The file that a call is about to write, from the part of its arguments that is there. */
export function fileOf(tool: string, args: string): string | undefined {
  const named = (key: string) => { const m = new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(args); try { return m ? String(JSON.parse(m[1]!)) : undefined } catch { return undefined } }
  return ['write_file', 'edit_file', 'make_document'].includes(tool === 'use_tool' ? named('name') ?? '' : tool) ? named('path') : undefined
}

/** After Stop a tool gets a moment to tidy up. One that does not come back is left behind, or the thread would work for ever. */
function unlessStuck<T>(work: Promise<T>, signal: AbortSignal, moment = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined
    const stopped = () => { timer = setTimeout(() => reject(signal.reason as Error), moment) }
    if (signal.aborted) stopped(); else signal.addEventListener('abort', stopped, { once: true })
    void work.then(resolve, reject).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', stopped) })
  })
}

export class Engine {
  private threads = new Map<string, Thread>()
  private runs = new Map<string, Run>()
  private approvals = new Map<string, { request: ApprovalRequest; resolve(d: ApprovalDecision, note?: string): void }>()
  private models = new Map<string, ModelInfo[]>()
  private tools = new Map<string, Tool>()
  /** The agent files that threads work by, as last read. */
  private roleOf = new Map<string, AgentRole>()

  private packs = new Map<string, Pack | undefined>()
  private plugins: Plugin[] = []
  private setups = new Map<string, Promise<unknown>>()
  public settings: Settings
  private store: Store
  private registry: ProviderRegistry
  private worktrees: Worktrees
  private emit: (e: EngineEvent) => void

  constructor(private deps: EngineDeps) {
    this.settings = deps.settings
    this.store = deps.store
    this.registry = deps.registry
    this.worktrees = deps.worktrees
    this.emit = (e) => deps.emit(e)
    for (const t of [...workspaceTools, ...agentTools]) this.tools.set(t.name, t)
  }

  async load() {
    const lost: [Thread, string][] = []
    for (const t of await this.store.loadThreads()) {
      closeOpenCalls(t.messages, 'Interrupted: Zeroth was closed before this finished.')
      if (t.goal?.status === 'active') Object.assign(t.goal, { status: 'paused', since: undefined, active: (t.goal.active ?? 0) + Math.max(0, t.updatedAt - (t.goal.since ?? t.updatedAt)) })
      // Saved by a version without these fields.
      t.project ??= t.workspace
      t.queued ??= []
      if (t.arrived) { t.messages.push(...t.arrived); t.arrived = undefined }
      // No run goes on that could give these answers.
      for (const id of t.waitsFor ?? []) lost.push([t, id])
      t.owes = t.waitsFor = undefined
      // What it had not read when Zeroth ended is kept for the user to send again.
      if (t.coming) { t.queued.unshift(...t.coming); t.coming = undefined }
      t.approvalMode = withoutFull(t.approvalMode, this.settings)
      this.threads.set(t.id, t)
    }
    // Started from a chat by a version that took its folder for a project.
    for (const t of this.threads.values()) if (!t.loose && this.isChat(t.project)) t.loose = true
    for (const [t, id] of lost) {
      const of = this.threads.get(id)
      if (of) { t.messages.push({ id: randomUUID(), createdAt: Date.now(), role: 'user', synthetic: 'thread', from: { id, title: of.title, kind: 'answer' }, text: '(Zeroth was closed before it answered.)' }); this.save(t) }
    }
  }

  // --- threads ---

  listThreads(): ThreadMeta[] {
    return [...this.threads.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(({ id, title, project, updatedAt, pinned, archived, unread, parentId, parentCall, loose, worktree, createdAt, side, temporary, webOnly, noTools, inbox, waitsFor, lasting, role, phase, branch, pull, follow, messages }) => ({ branch, pull, following: !!follow || undefined, lasting, role, phase, id, title, project, createdAt, updatedAt, pinned, archived, unread, parentId, parentCall, loose, side, temporary, webOnly, noTools, inbox, waitsFor, worktree: !!worktree, empty: side ? messages.at(-1)?.synthetic === 'moved' || !messages.length : !messages.length }))
  }

  search(text: string): { id: string; excerpt?: string }[] {
    const needle = text.trim().toLowerCase()
    if (!needle) return []
    const hits: { id: string; excerpt?: string }[] = []
    for (const { id, parentId } of this.listThreads()) {
      if (parentId) continue
      const t = this.threads.get(id)!
      if (`${t.title} ${t.project} ${t.branch ?? ''}`.toLowerCase().includes(needle)) hits.push({ id })
      else {
        const m = t.messages.findLast((x) => x.role !== 'tool' && (!x.synthetic || !!x.from) && x.text.toLowerCase().includes(needle))
        if (!m) continue
        const at = m.text.toLowerCase().indexOf(needle)
        hits.push({ id, excerpt: m.text.slice(Math.max(0, at - 30), at + 70).replace(/\s+/g, ' ') })
      }
    }
    return hits.slice(0, 50)
  }

  getThread(id: string): Thread {
    const t = this.threads.get(id)
    if (!t) throw new Error('No such thread')
    return t
  }

  /** A conversation from another program, to read or go on with. */
  async adoptThread(project: string, from: { title: string; messages: Message[]; at: number; loose?: boolean }): Promise<Thread> {
    const t = await this.createThread(project, { loose: from.loose })
    Object.assign(t, { title: from.title, messages: from.messages.map((m) => ({ ...m, id: randomUUID() })), createdAt: from.messages[0]?.createdAt ?? from.at, updatedAt: from.at })
    this.store.saveThread(t)
    this.emit({ type: 'threads', threads: this.listThreads() })
    return t
  }

  async createThread(project: string, opts: { worktree?: boolean; base?: string; withChanges?: boolean; /** Off for code of other people, which a setup script would run. */ setup?: boolean; loose?: boolean; temporary?: boolean; webOnly?: boolean; noTools?: boolean; start?: ThreadStart } = {}): Promise<Thread> {
    // A command or a file of the user would outlive the chat, so a private one has the web at most.
    const noTools = opts.noTools || (opts.temporary && !opts.webOnly), limited = noTools || opts.webOnly
    const now = Date.now()
    const id = randomUUID()
    project = path.resolve(project)
    const place = opts.worktree
      ? await this.worktrees.create(id, project, { base: opts.base, withChanges: opts.withChanges ?? false })
      : { workspace: project }
    const t: Thread = {
      id, title: 'New thread', project, ...place, loose: opts.loose ?? (this.isChat(project) || undefined), start: opts.start, ...(opts.temporary && { temporary: true }), ...(limited && { webOnly: true, memories: 'off' as const }), ...(noTools && { noTools: true }), queued: [], createdAt: now, updatedAt: now,
      ...this.defaults(project),
      messages: [], compactedUpTo: 0, plan: [], allowedOrigins: [],
    }
    this.threads.set(t.id, t)
    this.store.saveThread(t)
    this.emit({ type: 'threads', threads: this.listThreads() })
    if (t.worktree) await this.settle(t, opts.setup)
    return t
  }

  /** Makes the separate copy that was chosen for a new thread. Only now, so that changing one's mind costs nothing. */
  private async begin(t: Thread) {
    const start = t.start
    if (!start) return
    if (start.worktree && !t.worktree && !t.loose) {
      this.emit({ type: 'status', threadId: t.id, status: 'tool', detail: 'Making a separate copy' })
      try {
        this.patch(t, { ...(await this.worktrees.create(t.id, t.project, { base: start.base, withChanges: start.withChanges ?? false })), start: undefined })
      } finally { this.status(t, 'idle') }
      await this.settle(t)
      this.emit({ type: 'threads', threads: this.listThreads() })
    } else this.patch(t, { start: undefined })
  }

  /** A conversation beside the main one: it knows what was said so far, and only reads unless the user changes that. */
  async sideChat(id: string): Promise<Thread> {
    const t = this.getThread(id), messages = structuredClone(t.messages)
    if (t.parentId) throw new Error('Side chats start from a thread of their own.')
    await this.wake(id)
    closeOpenCalls(messages, 'This was still running when the side chat began.')
    const side: Thread = {
      ...structuredClone({ ...t, messages: [] }), messages, id: randomUUID(), title: 'Side chat', owes: undefined, waitsFor: undefined, arrived: undefined, chatter: undefined, judgedSites: undefined, worktree: undefined, goal: undefined, queued: [], coming: undefined, start: undefined, findings: undefined, planning: false, planDoc: undefined, plan: [],
      approvalMode: 'read-only', parentId: id, side: true, pinned: false, unread: false, createdAt: Date.now(), updatedAt: Date.now(),
    }
    this.threads.set(side.id, side)
    this.save(side)
    if (messages.length) this.append(side, { role: 'user', synthetic: 'moved', text: '[This is a side chat. The work above goes on in the main thread, so do not continue it here. Answer what the user asks next; look things up, but change nothing unless asked.]' })
    this.emit({ type: 'threads', threads: this.listThreads() })
    return side
  }

  /** Gives a loose chat, or a thread of another project, a new place. */
  async moveTo(id: string, project: string) {
    const t = this.getThread(id)
    if (this.runs.has(id)) throw new Error('Wait for the current run to finish before moving the thread.')
    if (t.worktree) throw new Error('This thread works in a separate copy. Move it back to its project folder first.')
    if (t.parentId) throw new Error('A subagent moves only with its thread.')
    // What pages left in it would come along to where there is something to take.
    if (t.webOnly) throw new Error('This chat only has the web, so it stays where it is. Start an ordinary thread and take over what you need.')
    await this.deps.terminals.closeThread(id)
    this.patch(t, { project, workspace: project, loose: undefined, turnTree: undefined, findings: undefined })
    if (t.messages.length) this.append(t, { role: 'user', synthetic: 'moved', text: `[The workspace is now ${project}. Files from before stay where they were. Use this location from now on. Terminals were closed.]` })
    this.emit({ type: 'threads', threads: this.listThreads() })
  }

  /** What every new copy needs: the project's setup, and room among the others. */
  private async settle(t: Thread, setup = true) {
    t.worktree!.setup = setup
    this.startSetup(t)
    await this.limitCopies(t.id)
  }

  /** That of a separate copy goes with the copy. */
  private dropContainer = async (t: Thread) => { if (t.worktree && this.containerOf(t)) await this.deps.containers!.remove(t.workspace).catch(() => {}) }

  private startSetup(t: Thread) {
    const command = this.environment(t)?.setup?.trim()
    if (!t.worktree?.setup || !command) return
    const exited = this.openTerminal(t, { name: 'Setup', command }).then((x) => x.exited, () => 1)
    this.setups.set(t.id, exited)
    void exited.then(() => this.setups.delete(t.id))
  }

  /** Puts the copies used longest ago away in git. They come back when their thread is opened. */
  private async limitCopies(keep: string) {
    if (!this.settings.copies.tidy) return
    const live = [...this.threads.values()].filter((t) => t.worktree && !t.worktree.saved && !t.archived && !t.pinned).sort((a, b) => a.updatedAt - b.updatedAt)
    let over = live.length - Math.max(1, this.settings.maxCopies)
    for (const t of live) {
      if (over <= 0) return
      const family = [t.id, ...[...this.threads.values()].filter((x) => x.parentId === t.id).map((x) => x.id)]
      if (t.id === keep || family.some((id) => this.runs.has(id) || this.deps.terminals.list(id).some((x) => x.exitCode === undefined))) continue
      // One that cannot be saved stays where it is.
      const saved = await this.worktrees.park(t.id, t.worktree!).catch(() => undefined)
      if (!saved) continue
      await this.dropContainer(t)
      this.patch(t, { worktree: saved })
      over--
    }
  }

  /** Puts one copy away now. Its state stays in git and comes back when the thread is opened. */
  async parkCopy(id: string) {
    const t = this.getThread(id)
    if (!t.worktree || t.worktree.saved) return
    if (this.runs.has(id)) throw new Error('An agent is working in that copy.')
    await this.deps.terminals.closeThread(id)
    await this.dropContainer(t)
    this.patch(t, { worktree: await this.worktrees.park(id, t.worktree) })
    this.emit({ type: 'threads', threads: this.listThreads() })
  }

  private waking = new Map<string, Promise<void>>()
  /** Brings a copy back that was put away. Needed before anything looks at the thread's files. */
  wake(id: string): Promise<void> {
    const t = this.getThread(id)
    const owner = t.parentId ? this.threads.get(t.parentId) ?? t : t
    if (!owner.worktree?.saved || owner.archived) return Promise.resolve()
    let job = this.waking.get(owner.id)
    if (!job) {
      job = (async () => {
        this.patch(owner, { worktree: await this.worktrees.restore(owner.worktree!) })
        this.startSetup(owner)
        await this.limitCopies(owner.id)
      })().finally(() => this.waking.delete(owner.id))
      this.waking.set(owner.id, job)
    }
    return job
  }

  /** Puts threads away that nobody needed for long, and packs the files of old ones. */
  async tidy(now = Date.now()) {
    if (this.deps.keptTexts) {
      // Forks share them, so they go when no thread has them any more.
      const used = new Set([...this.threads.values()].flatMap((t) => t.messages.flatMap((m) => m.kept ?? [])))
      for (const f of await readdir(this.deps.keptTexts).catch(() => [] as string[])) if (!used.has(f)) await rm(path.join(this.deps.keptTexts, f), { recursive: true, force: true })
    }
    const { archiveAfter, compressHistory } = this.settings
    const quiet = (t: Thread, days: number) => now - t.updatedAt > days * 86_400_000 && !this.runs.has(t.id)
    for (const t of [...this.threads.values()]) {
      // Somebody opened it once and never wrote.
      if (t.lasting) continue
      if (!t.messages.length && !t.parentId && !t.pinned && quiet(t, 30)) { await this.deleteThread(t.id).catch((e) => console.error('deleting', e)); continue }
      if (archiveAfter > 0 && !t.parentId && !t.archived && !t.pinned && !t.queued.length && quiet(t, archiveAfter)) await this.setArchived(t.id, true).catch((e) => console.error('archiving', e))
      if (compressHistory && quiet(t, 30)) await this.store.pack(t.id)
    }
  }

  /** Permissions that are switched off are not reached from elsewhere either. */
  private offered = (mode: Thread['approvalMode']) => !this.settings.modesOff.includes(mode) && (mode !== 'full' || this.settings.fullAccess)
  updateThread(id: string, patch: ThreadPatch) {
    if (patch.approvalMode && patch.approvalMode !== this.getThread(id).approvalMode && !this.offered(patch.approvalMode)) throw new Error('These permissions are switched off in the settings.')
    const was = this.getThread(id).approvalMode
    this.patch(this.getThread(id), patch)
    // Helpers at work follow, except those that only read or were given permissions of their own.
    if (patch.approvalMode && patch.approvalMode !== was) for (const c of this.childrenOf(id)) if (!c.side && this.runs.has(c.id) && c.approvalMode === was && !this.roleOf.get(c.id)?.readOnly) this.updateThread(c.id, { approvalMode: patch.approvalMode })
    this.emit({ type: 'threads', threads: this.listThreads() })
  }

  /** Archiving frees the worktree folder; its contents are kept in git and come back on unarchive. */
  async setArchived(id: string, archived: boolean) {
    const t = this.getThread(id)
    if (archived) {
      if (!t.parentId) await this.tell(t, 'thread_end', { reason: 'archived' })
      await this.halt(id)
      void this.answerThreads(t, '(It was put into the archive before it could answer.)')
      await this.deps.terminals.closeThread(id)
      for (const child of [...this.threads.values()].filter((x) => x.parentId === id)) await this.halt(child.id)
    }
    if (archived) await this.dropContainer(t)
    const worktree = t.worktree && (archived ? await this.worktrees.park(id, t.worktree) : await this.worktrees.restore(t.worktree))
    this.patch(t, { archived, worktree })
    this.emit({ type: 'threads', threads: this.listThreads() })
  }

  /** Copies the conversation up to a message into a new thread, which gets its own worktree if the original has one. */
  async fork(id: string, upTo?: string, copyFiles?: boolean): Promise<Thread> {
    const t = this.getThread(id)
    const end = upTo ? t.messages.findIndex((m) => m.id === upTo) + 1 : t.messages.length
    if (upTo && !end) throw new Error('No such message')
    const messages = structuredClone(t.messages.slice(0, end))
    closeOpenCalls(messages, 'This conversation was forked before the call finished.')
    const newId = randomUUID()
    await this.wake(id)
    // A side chat works in the copy of its thread, and needs one of its own when it becomes a thread.
    const repo = (t.worktree ?? (t.parentId ? this.threads.get(t.parentId)?.worktree : undefined))?.repo
    const place = repo || copyFiles ? await this.worktrees.create(newId, t.workspace, { withChanges: true, repo }) : {}
    const copy: Thread = {
      ...structuredClone(t), ...place, id: newId, title: t.side ? 'From a side chat' : `${t.title} (fork)`, side: undefined, start: undefined, messages, createdAt: Date.now(), updatedAt: Date.now(),
      owes: undefined, waitsFor: undefined, arrived: undefined, chatter: undefined, judgedSites: undefined, goal: undefined, queued: [], coming: undefined, usage: undefined, took: undefined, parentId: undefined, parentCall: undefined, role: undefined, pinned: false, archived: false, unread: false,
      ...(end < t.compactedUpTo ? { compactedUpTo: 0, summary: undefined } : {}),
    }
    this.threads.set(copy.id, copy)
    this.save(copy)
    this.emit({ type: 'threads', threads: this.listThreads() })
    if (copy.worktree) await this.settle(copy)
    return copy
  }

  /** Replaces a message and drops everything after it. Files are not rolled back. */
  async editMessage(id: string, messageId: string, text: string, files = false) {
    const t = this.getThread(id)
    const { images } = await this.rewind(id, messageId, files)
    await this.send(t.id, text, images)
  }

  /** Takes back a message and all that came after it, and with `files` also what was changed since. Returns the message. */
  async rewind(id: string, messageId: string, files = false): Promise<Message> {
    const t = this.getThread(id)
    if (this.runs.has(id)) throw new Error('Stop the current run before going back.')
    const at = t.messages.findIndex((m) => m.id === messageId && m.role === 'user' && !m.synthetic)
    if (at < 0) throw new Error('Only your own messages can be edited.')
    const message = t.messages[at]!
    if (files) {
      if (!message.tree) throw new Error('The files of that time were not kept.')
      await this.wake(id)
      const patch = await diff(t.workspace, { scope: 'turn', turnTree: message.tree, binary: true })
      await applyPatch(t.workspace, patch, 'revert').catch((e: Error) => { throw new Error(`The files could not be put back: ${e.message}`) })
    }
    t.messages.splice(at)
    // What was asked, here or from here, is gone with it.
    void this.answerThreads(t, '(The user took back what it was working on, so there is no answer.)')
    for (const x of this.threads.values()) if (x.owes?.some((o) => o.to === id)) this.patch(x, { owes: x.owes.filter((o) => o.to !== id) })
    this.patch(t, { usage: undefined, waitsFor: undefined, ...(at < t.compactedUpTo ? { compactedUpTo: 0, summary: undefined } : {}) })
    this.emit({ type: 'truncated', threadId: id, length: at })
    this.save(t)
    return message
  }

  /** Has the model answer again, or go on where a run broke off. */
  async retry(id: string) {
    const t = this.getThread(id)
    if (this.runs.has(id)) throw new Error('It is already working.')
    await this.wake(id)
    const last = t.messages.at(-1)
    if (!last) throw new Error('There is nothing to do again.')
    // A finished answer is replaced; after a break the work goes on from the last result.
    const again = last.role === 'assistant' && !last.toolCalls?.length ? last : undefined
    if (again) {
      const at = t.messages.length - 1
      t.messages.splice(at)
      this.patch(t, { usage: undefined, ...(at < t.compactedUpTo ? { compactedUpTo: 0, summary: undefined } : {}) })
      this.emit({ type: 'truncated', threadId: id, length: at })
    }
    const length = t.messages.length
    this.startRun(t, async (r) => { try { await this.loop(t, r) } finally { if (again?.text.trim()) this.keepAnswer(t, again, length) } })
  }
  /** Puts the earlier answers beside the new one, or the last one back when none came. */
  private keepAnswer(t: Thread, before: Message, length: number) {
    const now = t.messages.at(-1), all = before.answers ?? [answerOf(before)]
    if (t.messages.length <= length) t.messages.push(before)
    else if (now?.role === 'assistant' && now.text.trim() && !now.toolCalls?.length) Object.assign(now, { answers: [...all, answerOf(now)], answer: all.length })
    else return
    this.save(t)
    this.emit({ type: 'message', threadId: t.id, message: { ...t.messages.at(-1)! } })
  }
  /** Goes back to another answer. Only the last one, as everything after it was written with the one that stood there. */
  chooseAnswer(id: string, n: number) {
    const t = this.getThread(id), m = t.messages.at(-1), a = m?.answers?.[n]
    if (this.runs.has(id) || !m || !a) throw new Error('That answer cannot be chosen now.')
    Object.assign(m, { reasoning: undefined, thought: undefined, ...a, answer: n })
    this.save(t)
    this.emit({ type: 'message', threadId: id, message: { ...m } })
  }

  /** Moves a thread and its changes between the project folder and a separate copy. */
  async handOff(id: string): Promise<string> {
    const t = this.getThread(id)
    if (this.runs.has(id)) throw new Error('Wait for the current run to finish before moving the thread.')
    let note: string
    await this.wake(id)
    await this.deps.terminals.closeThread(id)
    if (t.worktree) {
      const n = await this.worktrees.applyToProject(t.worktree)
      await this.dropContainer(t)
      // The copy stays in git under a private name, like that of an archived thread.
      await this.worktrees.park(id, t.worktree)
      this.patch(t, { worktree: undefined, workspace: t.main ?? t.project, turnTree: undefined })
      note = `Now working in your project folder. ${n ? `${n} changed file${n > 1 ? 's were' : ' was'} brought along.` : ''}`.trim()
    } else {
      this.patch(t, { ...(await this.worktrees.create(id, t.main ?? t.project, { withChanges: true })), turnTree: undefined })
      await this.settle(t)
      note = 'Now working in a separate copy. Your project folder stays as it is.'
    }
    if (t.messages.length) this.append(t, { role: 'user', synthetic: 'moved', text: `[The workspace has moved to ${t.workspace}. It has the same files and changes. Use this location from now on. Terminals were closed.]` })
    this.emit({ type: 'threads', threads: this.listThreads() })
    return note
  }

  /** What another computer needs to go on with this thread. The thread stays here as it is. */
  async pack(id: string, there: RepoFacts | undefined): Promise<Parcel> {
    const t = this.getThread(id)
    if (this.runs.has(id)) throw new Error('Wait for the current run to finish before moving the thread.')
    if (t.parentId) throw new Error('A subagent moves only with its thread.')
    // What pages left in it would come along to where there is something to take.
    if (t.webOnly) throw new Error('This chat only has the web, so it stays where it is. Start an ordinary thread and take over what you need.')
    await this.wake(id)
    const files = await packFiles(id, t.workspace, there, t.worktree?.base)
    return structuredClone({ thread: carry(t), files })
  }
  /** Goes on with a thread of another computer, in a separate copy. Returns its new ID. */
  async receive(project: string, { thread: from, files }: Parcel): Promise<string> {
    const id = randomUUID()
    const place = files ? await this.worktrees.receive(id, project, files) : { workspace: project }
    const messages = structuredClone(from.messages)
    closeOpenCalls(messages, 'The thread moved to another computer before the call finished.')
    const t: Thread = {
      title: String(from.title), messages, compactedUpTo: from.compactedUpTo, summary: from.summary, plan: from.plan ?? [], planning: from.planning, planDoc: from.planDoc, findings: from.findings, goal: from.goal, effort: from.effort,
      model: from.model && this.settings.providers.some((p) => p.id === from.model!.providerId) ? from.model : this.settings.defaultModel, approvalMode: withoutFull(arrivingMode(from.approvalMode, this.settings), this.settings),
      id, project, ...place, queued: [], allowedOrigins: [], createdAt: from.createdAt, updatedAt: Date.now(),
    }
    this.threads.set(id, t)
    this.save(t)
    this.emit({ type: 'threads', threads: this.listThreads() })
    if (messages.length) this.append(t, { role: 'user', synthetic: 'moved', text: `[This thread now runs on another computer. The workspace is ${t.workspace}. ${files ? 'It has the same files and changes' : 'Files were not brought along, so look at what is there'}. Use this location from now on. Programs and terminals from before are not here.]` })
    if (t.worktree) await this.settle(t)
    return id
  }

  private async halt(id: string) {
    this.stop(id)
    await this.runs.get(id)?.done
  }

  async deleteThread(id: string) {
    await this.halt(id)
    const t = this.getThread(id)
    void this.answerThreads(t, '(It was deleted before it could answer.)')
    for (const child of [...this.threads.values()].filter((x) => x.parentId === id)) await this.deleteThread(child.id)
    await this.deps.terminals.closeThread(id)
    if (t.worktree) { await this.dropContainer(t); await this.worktrees.remove(id, t.worktree) }
    this.threads.delete(id)
    await this.store.deleteThread(id)
    this.emit({ type: 'threads', threads: this.listThreads() })
  }

  isRunning = (id: string) => this.runs.has(id)
  /** Whether a thread has rights of its own that another does not have, apart from how it asks. */
  hasOtherRights(t: Thread, than: Thread): boolean {
    const ref = this.modelFor(t), alone = (r?: ModelRef) => !!r && !!this.settings.providers.some((p) => p.id === r.providerId) && !!this.provider(r).api.agent
    return t.profile !== than.profile || !!t.grants?.some((g) => !than.grants?.some((x) => JSON.stringify(x) === JSON.stringify(g))) || (alone(ref) && !alone(this.modelFor(than)))
  }
  childrenOf = (id: string) => [...this.threads.values()].filter((x) => x.parentId === id && !x.side)
  /** The thread that a subagent works for, and the name it goes by on the board. */
  private topOf(t: Thread): Thread { while (t.parentId && !t.side && this.threads.has(t.parentId)) t = this.threads.get(t.parentId)!; return t }
  private nameOf = (t: Thread) => (t.parentId && !t.side ? t.title : 'main')
  private note(t: Thread, from: string, to: string | undefined, text: string) {
    const top = this.topOf(t), n = (top.board?.at(-1)?.n ?? 0) + 1
    this.patch(top, { board: [...(top.board ?? []).slice(-300), { n, from, ...(to && { to }), text: clip(text, 4000), at: Date.now() }] })
    return n
  }
  private useBoard(t: Thread, o: { to?: string; text?: string; since?: number }): string {
    const top = this.topOf(t), me = this.nameOf(t), all = [top, ...this.childrenOf(top.id)]
    if (o.text) {
      const to = o.to ? all.find((x) => this.nameOf(x).toLowerCase() === o.to!.toLowerCase()) : undefined
      if (o.to && !to) throw new Error(`Nobody here is called "${o.to}". There are: ${all.map(this.nameOf).join(', ')}.`)
      const n = this.note(t, me, to && this.nameOf(to), o.text)
      if (to && to !== t && this.runs.has(to.id)) this.steer(to.id, `[Note ${n} on the board, from ${me}:] ${o.text}`)
      return `Note ${n} is on the board.${to && to !== t && !this.runs.has(to.id) ? ` ${this.nameOf(to)} is not working at the moment.` : ''}`
    }
    return (top.board ?? []).filter((p) => p.n > (o.since ?? 0)).slice(-40).map((p) => `#${p.n} ${p.from} to ${p.to ?? 'all'}: ${clip(p.text, 1500)}`).join('\n\n') || 'The board is empty.'
  }

  /** The result of a thread as JSON. A request of its own, since servers do not take a schema and tools together. */
  async structured(id: string, schema: object, signal: AbortSignal, prompt = 'Give the result of your work as one JSON value that follows this JSON Schema, and nothing else:'): Promise<unknown> {
    const t = this.getThread(id), { config, api } = this.provider(t.model!)
    const messages: Message[] = [...modelMessages(t), { id: 'schema', role: 'user', createdAt: 0, text: `${prompt}\n${JSON.stringify(schema)}` }]
    for (let n = 0; ; n++) {
      const release = await acquireSlot(api.queueKey ?? config.id, signal, () => {}, api.concurrency)
      let text = ''
      try { for await (const e of api.chat({ model: t.model!.model, system: await this.systemPrompt(t), messages, schema, effort: 'low', contextWindow: await this.contextWindow(t), ...this.sampling(t.model!) }, signal)) if (e.type === 'text') text += e.delta } finally { release() }
      let problem: string | undefined
      try { const value = jsonIn(text); problem = mismatch(value, schema); if (!problem) return value } catch (e) { problem = (e as Error).message }
      if (n >= 2) throw new Error(`The model gave no result of the wanted form: ${problem}.`)
      messages.push({ id: `a${n}`, role: 'assistant', createdAt: 0, text: text || '(nothing)' }, { id: `u${n}`, role: 'user', createdAt: 0, text: `That does not fit the schema: ${problem}. Give the corrected JSON only.` })
    }
  }

  private async runWorkflow(t: Thread, run: Run, callId: string, o: { name?: string; script?: string; input?: unknown }, approve: ToolContext['approve']): Promise<string> {
    const signal = run.abort.signal
    let script = o.script
    if (o.name) {
      const all = (await this.skills(t)).filter((s) => s.script), hit = all.find((s) => s.name === o.name)
      if (!hit) throw new Error(`There is no workflow script "${o.name}". There are: ${all.map((s) => s.name).join(', ') || 'none'}.`)
      script = await readFile(hit.script!, 'utf8')
    }
    if (!script) throw new Error('Give "name" or "script".')
    if (!(await sandboxAvailable())) await approve('Run a workflow script without a sandbox', script)
    else if (t.approvalMode === 'ask') await approve('Run a workflow script', script)
    const logs: string[] = [], roles = await this.roles(t)
    let started = 0
    const value = await runScript(script, o.input ?? null, t.workspace, {
      phase: (name) => { this.status(t, 'tool', name); this.note(t, 'workflow', undefined, `Now: ${name}`) },
      log: (text) => { logs.push(text); this.note(t, 'workflow', undefined, text) },
      agent: async (prompt, opts) => {
        const role = roles.find((r) => r.name === (opts.role ?? 'worker'))
        if (!role) throw new Error(`There is no role "${opts.role}". Use one of: ${roles.map((r) => r.name).join(', ')}.`)
        started++
        const { text, failed, child } = await this.runChild(t, run, opts.model ? { ...role, model: String(opts.model) } : role, String(prompt), { name: String(opts.label ?? prompt).replace(/\s+/g, ' ').slice(0, 60), callId, phase: opts.phase && String(opts.phase) })
        if (failed) throw new Error(text)
        return opts.schema ? this.structured(child.id, opts.schema, signal) : text
      },
    }, signal)
    return `${logs.length ? `Log:\n${clip(logs.join('\n'), 4000)}\n\n` : ''}Result after ${started} subagents:\n${clip(typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '(nothing)', 40_000)}`
  }

  steer(id: string, text: string) { this.submit(this.getThread(id), { role: 'user', synthetic: 'subagent', text }, { unattended: true }) }
  /** Told when one thread starts another. */
  began?: (by: string, threadId: string) => void
  /** Other computers of the user, where the app knows some. */
  away?: { places(id: string): Promise<{ project: string; name: string }[]>; move(id: string, project: string, whenDone: boolean): Promise<string> }
  report(id: string, message: string) { this.emit({ type: 'error', threadId: id, message }) }
  setTasks(tasks: Settings['tasks']) { this.settings.tasks = tasks; this.deps.onSettings?.() }

  listRoles = async (id: string) => (await this.roles(this.getThread(id))).map(({ name, description, readOnly, model }) => ({ name, description, readOnly, model }))
  /** Has a thread work as one of the agents from the agent files, or as usual again. */
  async setRole(id: string, name?: string) {
    const t = this.getThread(id)
    if (this.runs.has(id)) throw new Error('Wait for the current run to finish first.')
    if (!name) { this.roleOf.delete(id); return this.patch(t, { role: undefined }) }
    const role = (await this.roles(t)).find((r) => r.name === name)
    if (!role) throw new Error(`There is no agent "${name}".`)
    this.roleOf.set(id, role)
    this.patch(t, { role: name, model: await this.roleModel(role, t.model), effort: role.effort ?? t.effort, ...(role.readOnly && { approvalMode: 'read-only' as const }) })
  }
  /** An agent file names a model as people write it: alone, or behind the name of its server. */
  private async roleModel(role: AgentRole, usual?: ModelRef): Promise<ModelRef | undefined> {
    if (!role.model) return usual
    for (const p of this.settings.providers.toSorted((a, b) => Number(b.id === usual?.providerId) - Number(a.id === usual?.providerId))) {
      const wanted = [role.model, ...[p.id, p.name].filter((n) => role.model!.startsWith(`${n}/`)).map((n) => role.model!.slice(n.length + 1))]
      if (!this.models.has(p.id)) await this.listModels(p.id).catch(() => {})
      const hit = this.models.get(p.id)?.find((m) => wanted.includes(m.id))
      if (hit) return { providerId: p.id, model: hit.id }
    }
    return usual
  }
  private serverNames = (t: Thread) => { if (t.webOnly) return []; const only = this.roleOf.get(t.id)?.servers; return this.deps.mcp.names(t.project).filter((n) => !only || only.includes(n)) }

  setRecap(id: string, recap: Thread['recap']) { this.patch(this.getThread(id), { recap }) }
  private patch(t: Thread, patch: Partial<Omit<Thread, 'messages'>>) {
    if (patch.goal) patch = { ...patch, goal: timed(t.goal, patch.goal) }
    Object.assign(t, patch)
    this.save(t)
    this.emit({ type: 'thread-patch', threadId: t.id, patch })
  }
  /** A run can outlive its deleted thread for a moment; it must not write the file back. */
  private save(t: Thread) {
    if (this.threads.has(t.id)) this.store.saveThread(t)
  }
  private append(t: Thread, m: Omit<Message, 'id' | 'createdAt'>): Message {
    const message: Message = { id: randomUUID(), createdAt: Date.now(), ...m }
    t.messages.push(message)
    t.updatedAt = Date.now()
    this.save(t)
    this.emit({ type: 'message', threadId: t.id, message })
    return message
  }
  private status(t: Thread, status: RunStatus, detail?: string) {
    // What a tool still does after its run has ended must not make the thread look busy for good.
    if (status !== 'idle' && !this.runs.has(t.id)) return
    this.emit({ type: 'status', threadId: t.id, status, detail })
  }

  // --- models ---

  /** What a new thread in this project starts with. */
  private defaults = (project: string, s = this.settings) => {
    const own = s.projects[project], strict = this.ownFile(project).approvalMode
    // A profile holds unless the project says something of its own.
    const wanted = own?.profile ?? (own?.approvalMode || strict ? undefined : s.defaultProfile), profile = s.profiles.find((p) => p.id === wanted)
    return { model: own?.model ?? s.defaultModel, approvalMode: withoutFull(profile?.mode ?? own?.approvalMode ?? stricter(strict, s.defaultApprovalMode), s), profile: profile?.id, effort: own?.effort ?? this.ownFile(project).effort ?? s.defaultEffort }
  }

  setSettings(settings: Settings) {
    const before = this.settings
    this.settings = settings
    // A thread that has not begun follows the new defaults, unless something else was chosen there.
    for (const t of this.threads.values()) {
      if (t.messages.length || t.parentId) continue
      const was = this.defaults(t.project, before), now = this.defaults(t.project), next: Partial<typeof now> = {}
      if (same(t.model, was.model) && !same(now.model, was.model)) next.model = now.model
      if (t.approvalMode === was.approvalMode && t.profile === was.profile && (now.approvalMode !== was.approvalMode || now.profile !== was.profile)) Object.assign(next, { approvalMode: now.approvalMode, profile: now.profile })
      if (t.effort === was.effort && now.effort !== was.effort) next.effort = now.effort
      if (Object.keys(next).length) this.patch(t, next)
    }
    if (!settings.fullAccess && before.fullAccess) for (const t of this.threads.values()) if (t.approvalMode === 'full') this.updateThread(t.id, { approvalMode: withoutFull('full', settings), profile: undefined })
    this.models.clear()
    void this.registry.retain(settings.providers.map((p) => p.id))
    void this.refreshPacks().then(() => this.deps.mcp.refresh([...this.servers(), ...[...this.packs.keys()].flatMap((p) => this.trustedPack(p)?.servers ?? [])]))
  }

  private provider(ref: ModelRef) {
    const config = this.settings.providers.find((p) => p.id === ref.providerId)
    if (!config) throw new Error('The selected model’s provider no longer exists. Pick another model.')
    return { config, api: this.registry.get(config, this.settings.requestTimeoutSec * 1000) }
  }

  /** Passes on a request from another machine, in the same queue as our own. */
  async *relay(providerId: string, req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
    const { config, api } = this.provider({ providerId, model: req.model })
    const release = await acquireSlot(api.queueKey ?? config.id, signal, () => {}, api.concurrency)
    try { yield* api.chat(req, signal) } finally { release() }
  }

  async listModels(providerId: string): Promise<ModelInfo[]> {
    const models = await this.provider({ providerId, model: '' }).api.listModels()
    this.models.set(providerId, models)
    if (models.length === 1 && models[0]!.only) this.follow({ providerId, model: models[0]!.id })
    return models
  }
  /** Somebody started the server with another model. It answers for the old name too, so only the names here are wrong. */
  private follow(now: ModelRef) {
    const old = (m?: ModelRef) => m?.providerId === now.providerId && m.model !== now.model
    const threads = [...this.threads.values()].filter((t) => old(t.model))
    // Not saved for this alone: that would write every thread, and it is found again after a restart.
    for (const t of threads) { t.model = { ...now }; this.emit({ type: 'thread-patch', threadId: t.id, patch: { model: t.model } }) }
    if (threads.length) this.emit({ type: 'model-changed', threads: threads.map((t) => t.id), model: now.model })
    if (old(this.settings.defaultModel)) { this.settings.defaultModel = { ...now }; this.deps.onSettings?.() }
  }

  async modelInfo(ref: ModelRef): Promise<ModelInfo | undefined> {
    if (!this.models.has(ref.providerId)) await this.listModels(ref.providerId)
    return this.models.get(ref.providerId)?.find((m) => m.id === ref.model)
  }

  // --- user input ---

  async send(id: string, text: string, images: ImageData[] = [], opts: SendOptions = {}) {
    const t = this.getThread(id)
    if (t.archived) await this.setArchived(id, false)
    await this.wake(id)
    await this.begin(t)
    if (opts.queue && this.runs.has(id)) {
      this.patch(t, { queued: [...t.queued, { id: randomUUID(), text, images: images.length ? images : undefined, files: opts.files, ...(opts.wake && { wake: true }) }] })
      return
    }
    // Commands, skills and tools by name are for the user to call.
    const own = !opts.from, goalCommand = own ? parseGoalCommand(text) : undefined
    if (goalCommand) {
      // The message box shows and edits the goal itself.
      if (goalCommand.type === 'show') return
      if (goalCommand.type === 'edit') {
        if (!t.goal) throw new Error('There is no goal to change. Set one with /goal <what should be true when done>.')
        this.patch(t, { goal: { ...t.goal, condition: goalCommand.condition } })
        // A running goal hears of it at once; otherwise the next continuation carries the new text.
        if (this.runs.has(id)) return this.submit(t, { role: 'user', text: `The goal has changed. It is now: ${goalCommand.condition}`, synthetic: 'goal' }, opts)
        return
      }
      if (goalCommand.type === 'clear') return this.patch(t, { goal: undefined })
      if (goalCommand.type === 'pause') {
        if (t.goal?.status === 'active') this.patch(t, { goal: { ...t.goal, status: 'paused' } })
        return
      }
      const goal: Goal =
        goalCommand.type === 'set'
          ? { condition: goalCommand.condition, status: 'active', turns: 0, maxTurns: this.settings.goalMaxTurns }
          : t.goal ? { ...t.goal, status: 'active', turns: 0, tokens: 0, ms: 0 } : failGoal()
      this.patch(t, { goal })
      const run = this.runs.get(id)
      if (run) run.auditedAt = undefined
      return this.submit(t, { role: 'user', text: goalStartText(goal), images: images.length ? images : undefined, synthetic: 'goal' }, opts)
    }
    const compact = own ? /^\/compact(?:\s+([\s\S]+))?$/.exec(text.trim()) : undefined
    if (compact) {
      if (this.runs.has(id)) throw new Error('Wait for the current run to finish before compacting.')
      this.startRun(t, async (run) => this.compact(t, run, true, compact[1]))
      return
    }
    const command = own ? /^\/([\w][\w.-]*)(?:\s+([\s\S]*))?$/.exec(text.trim()) : undefined
    const rest = command?.[2]?.trim() ?? ''
    if (t.temporary && /^(security|schedule|memories)$/.test(command?.[1] ?? '')) throw new Error(`Nothing of a private chat is kept, so /${command![1]} does not work here.`)
    if (command?.[1] === 'plan') {
      if (rest === 'off' || !rest) return this.patch(t, { planning: rest !== 'off' })
      this.patch(t, { planning: true, planDoc: undefined })
      text = rest
    } else if (command?.[1] === 'review') return this.review(t, rest)
    else if (command?.[1] === 'security' && this.deps.scan) text = await this.deps.scan(t, rest)
    else if (command?.[1] === 'schedule') {
      const { cron, prompt } = parseSchedule(rest)
      this.settings.tasks = [...this.settings.tasks, { id: randomUUID(), name: titleOf(prompt), prompt, cron, enabled: true, project: t.project, threadId: t.id, approvalMode: t.approvalMode }]
      this.deps.onSettings?.()
      return
    }
    const message: NewMessage = { role: 'user', text, images: images.length ? images : undefined, ...(opts.wake && { synthetic: 'wake' as const }), ...(opts.from && { synthetic: 'thread' as const, from: opts.from }) }
    const context: string[] = []
    if (opts.files?.length) {
      message.attached = opts.files.map((f) => f.name)
      // A quarter of what the model can take in, at about four letters for a token.
      const room = Math.max(8000, Math.min(100_000, await this.contextWindow(t).catch(() => 100_000)))
      for (const f of opts.files) {
        const other = own && f.thread ? this.threads.get(f.thread) : undefined
        if (other && other.project === t.project && !other.parentId && this.allTools(t).some((x) => x.name === 'manage_threads')) {
          // Naming it is the user's yes to writing there.
          if (!t.allowedOrigins.includes(threadKey(other.id))) this.patch(t, { allowedOrigins: [...t.allowedOrigins, threadKey(other.id)] })
          context.push(namedThread(other, f.text))
          continue
        }
        const kept = f.text.length > room && !f.source && !t.webOnly ? await this.deps.keepText?.(f.name, f.text, (message.kept ??= randomUUID())) : undefined
        context.push(kept ? `[Attached file ${JSON.stringify(f.name)}. It is too long to stand here whole, with ${f.text.length} letters in ${f.text.split('\n').length} lines. All of it lies in ${kept}: look for words in it with the tool "search", and read parts of it with "read_file" and "offset". It begins like this:]\n${clip(f.text, room >> 2)}\n[End of the beginning]`
          : `[Attached file ${JSON.stringify(f.name)}:]\n${clip(f.text, 100_000)}\n[End of file]`)
      }
    }
    if (own && /[$/]\w/.test(text)) for (const { skill, args } of skillsIn(text, await this.skills(t))) context.push(`[The user chose the skill "${skill.name}". Follow its instructions:]\n\n${clip(fillArguments(await readSkill(skill), args), 40_000)}`)
    const asked = own && /^\/([\w-]+):([^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trim()), given = asked && (await this.deps.mcp?.prompt(asked[1]!, asked[2]!, asked[3] ?? '', t.project))
    if (given) { context.push(`[The user chose the prompt "${asked[2]}" of the MCP server "${asked[1]}". Follow it:]\n\n${clip(given.text, 40_000)}`); if (given.images.length) message.images = [...(message.images ?? []), ...given.images] }
    if (t.planning) context.push(t.planDoc ? PLAN_FEEDBACK : PLAN_CONTEXT)
    await this.refreshPacks(t.project)
    if (own && /@\w/.test(text)) context.push(...namedTools(text, this.allTools(t), (await this.room(t)).light, this.serverNames(t)))
    if (!t.messages.length) {
      const start = await this.hook(t, 'thread_start', {})
      if (start.text) context.push(start.text)
      const notes = this.settings.memories.use && t.memories !== 'off' && t.memories !== 'make' ? this.deps.memories?.(t) : undefined
      if (notes) context.push(notes)
    }
    const hook = await this.hook(t, 'user_message', { text })
    if (hook.decision === 'deny' || hook.stop) throw new Error(hook.reason || 'A hook stopped this message.')
    if (hook.text) context.push(hook.text)
    if (context.length) message.context = context.join('\n\n')
    this.submit(t, message, opts)
  }

  /** Ends plan mode and starts the work. */
  async approvePlan(id: string, comments: string) {
    const t = this.getThread(id)
    if (!t.planDoc) throw new Error('There is no plan to approve.')
    if (this.runs.has(id)) throw new Error('Wait until the current run has ended.')
    this.patch(t, { planning: false, planDoc: { ...t.planDoc, status: 'approved' } })
    this.submit(t, { role: 'user', synthetic: 'plan', text: `The plan is approved. Leave plan mode and carry it out now.${comments ? `\n\nWith these comments:\n${comments}` : ''}` })
  }

  // --- what repositories and plugins bring ---

  /** Reads the project's own servers and hooks, and the plugins, again. */
  async refreshPacks(project?: string) {
    this.plugins = this.deps.pluginDir ? await loadPlugins(this.deps.pluginDir, this.settings.plugins) : []
    this.deps.onPlugins?.()
    if (project) this.packs.set(project, await loadPack(path.join(project, '.agents'), project))
  }
  private trustedPack = (project?: string): Pack | undefined => {
    const pack = project ? this.packs.get(project) : undefined
    return pack && this.settings.trusted[project!] === pack.hash && this.settings.projects[project!]?.trust !== 'no' ? pack : undefined
  }
  async projectPack(project: string): Promise<PackInfo | undefined> {
    await this.refreshPacks(project)
    const pack = this.packs.get(project)
    return pack && packInfo(pack, !!this.trustedPack(project))
  }
  /** Those switched on, except where a project does without one. */
  enabledPlugins = (project?: string) => (this.settings.pluginsOn ? this.plugins.filter((p) => p.enabled && !(project && this.settings.projects[project]?.pluginsOff?.includes(p.id))) : [])
  /** The user's own servers win over others with the same name. */
  servers = (project?: string): McpServer[] => {
    const all = [...this.settings.mcpServers, ...this.enabledPlugins(project).flatMap((p) => p.pack?.servers ?? []), ...(this.trustedPack(project)?.servers ?? [])]
    return all.filter((s, i) => all.findIndex((x) => x.name === s.name) === i)
  }
  private async hooksFor(t: Thread, event: HookEvent): Promise<Hook[]> {
    const before = this.trustedPack(t.project)
    if (before?.hooks.some((h) => h.event === event)) {
      // The agent may have edited them since, and they run outside its sandbox.
      await this.refreshPacks(t.project)
      if (!this.trustedPack(t.project)) throw new Error('The hooks of this project have changed. The user has to trust them again before work can go on.')
    }
    return [...this.settings.hooks, ...this.enabledPlugins(t.project).flatMap((p) => p.pack?.hooks ?? []), ...(this.trustedPack(t.project)?.hooks ?? [])]
  }
  private skillDirs = (project?: string) => [...this.enabledPlugins(project).flatMap((p) => p.places.skills), ...(this.deps.skillDirs ?? [])]
  private roles = (t: Thread) => t.webOnly ? loadRoles(t.workspace, [], false) : loadRoles(t.workspace, [...this.enabledPlugins(t.project).flatMap((p) => p.places.agents), ...(this.deps.agentDirs ?? [])], this.trusts(t.project))

  allSkills = async (workspace: string, trusted = true, project?: string): Promise<Skill[]> => (await loadSkills(workspace, this.skillDirs(project), trusted)).map((s) => { const of = this.plugins.find((p) => (s.dir ?? s.file)?.startsWith(p.dir + path.sep)); return of ? { ...s, plugin: of.name } : s })
  skills = async (t: Thread): Promise<Skill[]> => { if (t.webOnly) return []; const only = this.roleOf.get(t.id)?.skills; return (await this.allSkills(t.workspace, this.trusts(t.project), t.project)).filter((s) => !this.settings.skillsOff.includes(s.name) && !this.settings.projects[t.project]?.skillsOff?.includes(s.name) && (!only || only.includes(s.name))) }
  private hook = async (t: Thread, event: HookEvent, input: { tool?: string; args?: Record<string, unknown>; [k: string]: unknown }, signal = new AbortController().signal): Promise<HookOutput> =>
    runHooks(await this.hooksFor(t, event), event, { threadId: t.id, workspace: t.workspace, ...input }, t.workspace, signal, async (server, tool, args, until) => {
      if (!this.serverNames(t).includes(server)) throw new Error(`there is no server "${server}" here`)
      return this.deps.mcp.call(server, tool, args, until, { project: t.project })
    })
  /** For moments where a hook is only told; its failure is shown but stops nothing. */
  private tell = (t: Thread, event: HookEvent, input: object) =>
    this.hook(t, event, { ...input }).then(() => {}, (e: Error) => this.emit({ type: 'error', threadId: t.id, message: e.message }))

  private submit(t: Thread, m: NewMessage, opts: SendOptions = {}) {
    if (!t.model) throw new Error('Pick a model first.')
    if (t.title === 'New thread') {
      const base = t.goal && m.synthetic === 'goal' ? t.goal.condition : m.text
      this.updateThread(t.id, { title: titleOf(base) || 'Image' })
    }
    // Whatever two threads talk about, the user has the last word on how long.
    if (t.chatter && (!m.synthetic || (m.synthetic === 'wake' && !opts.echo && !opts.waited))) this.patch(t, { chatter: undefined })
    if (m.from?.wants) {
      const { id: to, wants: question } = m.from, asker = this.threads.get(to)
      this.patch(t, { owes: [...(t.owes ?? []), { to, question, ...(opts.unattended && { unattended: true }) }] })
      if (asker) this.patch(asker, { waitsFor: [...new Set([...(asker.waitsFor ?? []), t.id])] })
    }
    const run = this.runs.get(t.id), left = opts.waited ? { queued: t.queued.filter((q) => q.id !== opts.waited) } : undefined
    // Steering: the model sees it before its next step.
    if (run) {
      const id = randomUUID()
      run.queue.push({ id, createdAt: Date.now(), ...m })
      if (m.from) this.patch(t, { arrived: run.queue.filter((x) => x.from) })
      // Shown as waiting, since the step under way can take minutes.
      this.patch(t, { ...left, ...(!m.synthetic && { coming: [...(t.coming ?? []), { id, text: m.text, images: m.images, files: opts.files }] }) })
      if (!opts.unattended && !m.from) run.unattended = false
      if (!m.synthetic) run.steer.abort()
    } else {
      if (left) this.patch(t, left)
      // What it noted about tools may be about faults that are gone. Said with the new message, so what the server has read stays good.
      if (t.version !== VERSION && t.messages.some((x) => x.role === 'tool')) m = { ...m, context: [m.context, UPDATED].filter(Boolean).join('\n\n') }
      if (t.version !== VERSION) this.patch(t, { version: VERSION })
      this.append(t, m)
      this.startRun(t, (r) => this.loop(t, r), opts.unattended)
    }
    this.emit({ type: 'threads', threads: this.listThreads() })
  }

  /** Puts what was written meanwhile into the thread. Says whether any of it wants an answer. */
  private takeIn(t: Thread, run: Run): boolean {
    const all = run.queue.splice(0)
    if (run.steer.signal.aborted) run.steer = new AbortController()
    if (t.coming || t.arrived) this.patch(t, { coming: undefined, arrived: undefined })
    for (const { id: _, createdAt: __, ...m } of all) this.append(t, m)
    return all.some((m) => !m.synthetic || !!m.from)
  }
  /** Ends the step under way, so that waiting messages are read at once. */
  hurry(id: string) {
    const run = this.runs.get(id)
    if (!run?.queue.length) return
    run.hurried = true
    this.stop(id)
  }

  /** Whether it will go on by itself and can answer better then: it waits for a helper or another thread, and not in a ring. */
  private stillWaits(t: Thread): boolean {
    if (this.childrenOf(t.id).some((c) => this.runs.has(c.id))) return true
    const seen = new Set<string>(), leadsBack = (id: string): boolean => {
      if (id === t.id) return true
      if (seen.has(id)) return false
      seen.add(id)
      return !!this.threads.get(id)?.waitsFor?.some(leadsBack)
    }
    return !!t.waitsFor?.length && !t.waitsFor.some(leadsBack)
  }
  /** Takes words from one thread to another. An idle one begins to work on them, unless they are only a note. */
  async tellThread(from: Thread, to: Thread, text: string, kind: Sender['kind'], o: { wants?: boolean; unattended?: boolean } = {}) {
    const n = (from.chatter ?? 0) + 1, sender: Sender = { id: from.id, title: from.title, kind, ...(o.wants && { wants: randomUUID() }) }
    if (kind === 'note' && !this.runs.has(to.id)) { this.append(to, { role: 'user', synthetic: 'thread', from: sender, text }); this.patch(to, { unread: true }) }
    else await this.send(to.id, text, [], { from: sender, unattended: o.unattended })
    this.patch(from, { chatter: n }); this.patch(to, { chatter: n })
    this.emit({ type: 'threads', threads: this.listThreads() })
  }
  /** Gives the threads that wait for this one what it said, or only `to` what it asked so far. One that the user stopped meanwhile, or put away, is not woken by it. */
  async answerThreads(t: Thread, text?: string, to?: string) {
    const due = (t.owes ?? []).filter((o) => !to || (o.to === to && t.messages.some((m) => m.from?.wants === o.question)))
    if (!due.length) return
    this.patch(t, { owes: t.owes?.filter((o) => !due.includes(o)) })
    text ??= clip(t.messages.findLast((m) => m.role === 'assistant' && m.text.trim())?.text ?? '(It said nothing.)', 20_000)
    for (const id of new Set(due.map((o) => o.to))) {
      const asker = this.threads.get(id)
      if (!asker) continue
      const waits = !!asker.waitsFor?.includes(t.id) && !asker.archived
      if (!t.owes?.some((o) => o.to === id)) this.patch(asker, { waitsFor: asker.waitsFor?.filter((x) => x !== t.id) })
      const put = () => this.append(asker, { role: 'user', synthetic: 'thread', from: { id: t.id, title: t.title, kind: 'answer' }, text: text! })
      // Into a run it goes by the queue, since nothing may come between a tool call and its result.
      if (!waits && !this.runs.has(id)) { put(); continue }
      try { await this.tellThread(t, asker, text, 'answer', { unattended: due.some((o) => o.to === id && o.unattended) }) } catch (e) {
        // It cannot begin to work, but what was said must not be lost, nor may others wait for it in turn.
        const why = (e as Error).message
        put(); this.patch(asker, { unread: true }); this.emit({ type: 'error', threadId: id, message: why })
        await this.answerThreads(asker, `(It could not go on: ${why})`)
      }
    }
  }

  /** `told` lets hooks know that the user did it. */
  stop(id: string, told = false) {
    const t = told ? this.threads.get(id) : undefined
    if (t?.waitsFor?.length) this.patch(t, { waitsFor: undefined })
    if (t?.owes?.length && !this.runs.has(id)) void this.answerThreads(t, '(It was stopped before it could answer.)')
    if (told && this.runs.has(id)) void this.tell(this.getThread(id), 'interrupt', {})
    this.runs.get(id)?.abort.abort(new DOMException('Stopped by the user', 'AbortError'))
  }

  resolveApproval(id: string, decision: ApprovalDecision, note?: string) {
    this.approvals.get(id)?.resolve(decision, note)
  }
  pendingApprovals = (): ApprovalRequest[] => [...this.approvals.values()].map((a) => a.request)

  /** One-off question outside any conversation, such as writing a commit message. */
  async ask(id: string | undefined, system: string, prompt: string, opts: { signal?: AbortSignal; model?: ModelRef; images?: ImageData[] } = {}): Promise<string> {
    const t = id ? this.getThread(id) : undefined
    const model = opts.model ?? t?.model ?? this.settings.defaultModel
    if (!model) throw new Error('Pick a model first.')
    let text = ''
    const messages: Message[] = [{ id: 'ask', role: 'user', text: prompt, createdAt: 0, ...(opts.images?.length && { images: opts.images }) }]
    for await (const e of this.turn(model, { system, messages }, opts.signal)) if (e.type === 'text') text += e.delta
    return text.trim()
  }
  /** A single request outside of any thread, when it is its turn. */
  async *turn(model: ModelRef, req: Pick<ChatRequest, 'system' | 'messages' | 'tools' | 'maxOutputTokens'>, stop?: AbortSignal): AsyncGenerator<StreamEvent> {
    const { config, api } = this.provider(model)
    const timeout = AbortSignal.timeout(this.settings.requestTimeoutSec * 1000)
    const signal = stop ? AbortSignal.any([stop, timeout]) : timeout
    const release = await acquireSlot(api.queueKey ?? config.id, signal, () => {}, api.concurrency)
    try { yield* api.chat({ model: model.model, effort: 'low', contextWindow: await this.contextWindow({ model }), ...this.sampling(model), ...req }, signal) } finally { release() }
  }

  /** Answers a side question about the thread without leaving a trace in it. Reuses the cached prefix. */
  async aside(id: string, question: string, quiet = false): Promise<string> {
    const t = this.getThread(id)
    if (!t.model) throw new Error('Pick a model first.')
    const { config, api } = this.provider(t.model)
    const signal = AbortSignal.timeout(this.settings.requestTimeoutSec * 1000)
    const release = await acquireSlot(api.queueKey ?? config.id, signal, () => {}, api.concurrency)
    try {
      const messages = structuredClone(modelMessages(t))
      // The current step may still be waiting for tool results.
      const last = messages.findLastIndex((m) => m.role === 'assistant')
      const open = messages[last]?.toolCalls?.some((c) => !messages.some((m) => m.toolCallId === c.id))
      const streaming = this.runs.has(id) && last === messages.length - 1
      if (last >= 0 && (open || streaming)) messages.splice(last)
      messages.push({ id: 'aside', role: 'user', createdAt: 0, text: `${question}\n\n[A side question. Answer it briefly from what you already know, without calling tools.]` })
      const system = await this.systemPrompt(t), specs = this.toolsFor(t).map(({ name, description, parameters }) => ({ name, description, parameters }))
      let text = ''
      for await (const e of api.chat({ model: t.model.model, system, messages, tools: specs, effort: t.effort, contextWindow: await this.contextWindow(t), ...this.sampling(t.model) }, signal)) {
        if (e.type === 'text') text += e.delta
      }
      return text.trim() || (quiet ? '' : 'The model had nothing to say without using tools.')
    } finally {
      release()
    }
  }

  // --- helpers with their own threads ---

  /** Starts a helper, or gives more work to one that has finished. */
  private async startChild(t: Thread, run: Run, role: AgentRole, task: string, o: { name: string; callId?: string; again?: Thread; background?: boolean; phase?: string }): Promise<{ child: Thread; report: Promise<{ text: string; failed: boolean; stopped: boolean }> }> {
    const now = Date.now()
    // Names on the board have to differ.
    const taken = new Set(this.childrenOf(t.id).map((c) => c.title))
    let title = o.name
    for (let i = 2; taken.has(title); i++) title = `${o.name} (${i})`
    const child: Thread = o.again ?? {
      id: randomUUID(), title, project: t.project, workspace: t.workspace, queued: [], createdAt: now, updatedAt: now,
      model: await this.roleModel(role, this.settings.subagentModel ?? t.model), effort: role.effort ?? t.effort,
      approvalMode: t.approvalMode, messages: [], compactedUpTo: 0, plan: [], allowedOrigins: [...t.allowedOrigins], ...(t.webOnly && { webOnly: true, memories: 'off' as const }), ...(t.temporary && { temporary: true }), parentId: t.id, parentCall: o.callId, role: role.name, phase: o.phase,
    }
    // Checked each time: the main thread's permissions may have been lowered since.
    child.approvalMode = role.readOnly || t.planning ? 'read-only' : t.approvalMode
    this.roleOf.set(child.id, role)
    await this.tell(t, 'subagent_start', { role: role.name, task })
    this.threads.set(child.id, child)
    this.append(child, { role: 'user', text: task })
    if (role !== REVIEWER) this.note(t, this.nameOf(t), child.title, task)
    this.emit({ type: 'threads', threads: this.listThreads() })
    const childRun = this.startRun(child, (r) => this.loop(child, r, role), run.unattended)
    const stop = () => this.stop(child.id)
    run.abort.signal.addEventListener('abort', stop, { once: true })
    if (run.abort.signal.aborted) stop()
    const report = childRun.done.then(async () => {
      run.abort.signal.removeEventListener('abort', stop)
      const text = child.messages.findLast((m) => m.role === 'assistant' && m.text.trim())?.text ?? ''
      const stopped = childRun.abort.signal.aborted
      await this.tell(t, 'subagent_end', { role: role.name, report: text })
      if (role !== REVIEWER && this.threads.has(t.id)) this.note(t, child.title, this.nameOf(t), childRun.error ? `Failed: ${childRun.error}` : stopped ? 'Stopped.' : text || '(no report)')
      if (childRun.error) return { failed: true, stopped, text: `The subagent failed: ${childRun.error}${text ? `\nIts last words: ${text}` : ''}` }
      if (stopped) return { failed: true, stopped, text: `The user stopped the subagent.${text ? ` Its last words: ${text}` : ''}` }
      return { failed: !text, stopped, text: text || 'The subagent ended without a report.' }
    })
    return { child, report }
  }
  private async runChild(t: Thread, run: Run, role: AgentRole, task: string, o: { name: string; callId?: string; again?: Thread; phase?: string }): Promise<{ text: string; failed: boolean; child: Thread }> {
    const { child, report } = await this.startChild(t, run, role, task, o)
    const result = await report
    run.abort.signal.throwIfAborted()
    return { ...result, child }
  }

  /** Further folders of the thread's project. */
  folders = (t: Thread): string[] => t.webOnly ? [] : [...new Set([...(t.main ? [t.project] : []), ...(this.settings.projects[t.project]?.folders ?? []).filter((f) => f !== t.main), ...opened(this.fileRules(t), t.workspace), ...this.grants(t).filter((g) => g.kind === 'folder' && g.write).map((g) => g.value)])].filter((f) => path.isAbsolute(f))
  profileOf = (t: Thread) => this.settings.profiles.find((p) => p.id === this.topOf(t).profile)
  private ownFile = (project: string) => (this.trusts(project) && !this.isChat(project) ? projectFile(project) : { rules: [], files: [] })
  private fileRules = (t: Thread) => [...this.settings.fileRules, ...(this.profileOf(t)?.files ?? []), ...this.ownFile(t.project).files]
  /** What was allowed for the thread and, while it works, for its run. Subagents share it. */
  private grants = (t: Thread): Grant[] => { const top = this.topOf(t); return [...(top.grants ?? []), ...(this.runs.get(top.id)?.grants ?? []), ...(this.runs.get(t.id)?.grants ?? [])] }
  /** Without the user's word, files of a project do not speak for them. */
  trusts = (project: string) => { const own = this.settings.projects[project]?.trust; return own ? own === 'yes' : this.settings.trustNew || this.isChat(project) }
  /** The set of setup, variables and container that the user chose for the project. */
  environment = (t: Pick<Thread, 'project'>) => { const p = this.settings.projects[t.project]; return (p?.environment && p.environments?.find((e) => e.name === p.environment)) || p }
  /** The container that commands of the thread run in, when its project has a lasting one. */
  private containerOf(t: Pick<Thread, 'project'>, files = this.ruleFiles(t)): ContainerSpec | undefined {
    const e = this.environment(t), image = e?.container?.trim()
    if (!image || !e?.containerKeeps || !this.deps.containers) return undefined
    return { image, setup: e.containerSetup, folders: (this.settings.projects[t.project]?.folders ?? []).filter((f) => path.isAbsolute(f)), files, net: !e.containerOffline && !this.settings.lockdown }
  }
  containerFor = (t: Thread): Inside | undefined => this.containerIn(t.workspace, this.containerOf(t))
  /** An address on localhost means the container of the thread first, then this computer. */
  reachUrl = async (t: Thread, url: string): Promise<string> => {
    if (!URL.canParse(url) || !this.containerOf(t)) return url
    const u = new URL(url), web = /^(http|ws)(s?):$/.exec(u.protocol)
    if (!web || !LOCAL_HOST.test(u.hostname)) return url
    const port = Number(u.port) || (web[2] ? 443 : 80), here = await this.deps.containers!.ports.reach(t.workspace, port)
    if (here === undefined || (here === port && u.hostname !== '0.0.0.0')) return url
    u.hostname = 'localhost'; u.port = String(here)
    return u.href
  }
  containerOfProject = (project: string): Inside | undefined => this.containerIn(project, this.containerOf({ project }))
  private containerIn = (folder: string, spec?: ContainerSpec) => spec && this.deps.containers!.inside(folder, spec)
  private ruleFiles = (t: Pick<Thread, 'project'>) => ('id' in t ? this.fileRules(t as Thread) : [...this.settings.fileRules, ...this.ownFile(t.project).files])
  /** A terminal for the user, in the container if there is one. */
  async openTerminal(t: Thread, o: { name?: string; command?: string; shell?: string; /** On the computer itself. */ outside?: boolean }) {
    const inside = o.outside ? undefined : this.containerFor(t)
    await inside?.start()
    return this.deps.terminals.start(t.id, t.workspace, { name: o.name ?? (inside && o.command === undefined ? 'Container' : undefined), command: o.command, shell: o.shell, ...(inside && { level: 'workspace-write' as const, box: { files: [], reads: [], vars: this.environment(t)?.vars, inside } }) })
  }
  private isChat = (project: string) => [...this.threads.values()].some((x) => x.project === project && x.loose)
  /** Who answers what a thread has to ask. A helper that only reads is held to that by `modeOf`; its questions are answered as in the main thread. */
  private asksAs = (t: Thread) => { const top = this.topOf(t); return t !== top && t.approvalMode === 'read-only' && !top.planning ? top.approvalMode : t.approvalMode }
  /** The model decides what would be asked. */
  private judging = (t: Thread) => this.asksAs(t) === 'review' && !t.planning
  private modeOf = (t: Thread) => (t.planning || this.settings.lockdown ? 'read-only' as const : t.webOnly && t.approvalMode === 'full' ? 'auto' as const : t.approvalMode)

  private async box(t: Thread, approve: ToolContext['approve'], run?: Run): Promise<Box> {
    const inside = this.modeOf(t) === 'read-only' ? undefined : this.containerFor(t)
    if (inside) return {
      vars: this.environment(t)?.vars, files: this.fileRules(t), reads: [],
      inside: {
        ...inside,
        // The first time, an image has to be downloaded. Stop works meanwhile, and the download goes on.
        start: async () => {
          const signal = run?.abort.signal, slow = setTimeout(() => this.status(t, 'setup', 'Getting the container ready'), 700)
          try { await (signal ? Promise.race([inside.start(), new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }))]) : inside.start()) } finally { clearTimeout(slow); if (!signal?.aborted) this.status(t, 'tool', 'shell') }
        },
      },
    }
    const p = this.profileOf(t), s = this.settings, grants = this.grants(t)
    const hosts = [...s.commandHosts, ...(p?.hosts ?? []), ...grants.filter((g) => g.kind === 'site').map((g) => g.value)].map((h) => h.trim()).filter(Boolean)
    const mode = p?.net ?? s.commandNet, of = this.environment(t), box: Box = { vars: of?.vars, container: of?.container?.trim() || undefined, files: this.fileRules(t), reads: grants.filter((g) => g.kind === 'folder' && !g.write).map((g) => g.value) }
    if (mode === 'all') box.net = 'all'
    else if (this.deps.nets && mode !== 'none' && (mode === 'ask' || hosts.some((h) => !h.startsWith('!')))) {
      const quiet = this.runs.get(t.id)?.unattended || this.asksAs(t) === 'never'
      const ask = mode === 'ask' && !quiet ? (host: string) => approve(`Let commands reach ${host}`, 'A command in the sandbox wants to connect to it. It could also send files of the project there.', { grant: { kind: 'site', value: host }, unheard: true }).then(() => true, () => false) : undefined
      const socket = ask || hosts.length ? await this.deps.nets.open(t.id, { hosts, ports: s.commandPorts, ask }) : undefined
      if (socket) box.net = { socket, hosts, socks: s.commandPorts.length > 0 }
    }
    return box
  }

  /** Lets the model judge an action, seeing only the user's own words and the action itself. */
  private async autoReview(t: Thread, run: Run, tool: string, title: string, detail: string, site = false): Promise<{ allow: boolean; risk: Risk; reason: string; /** It gave a clear answer. */ judged?: boolean }> {
    if (!canReview(tool, title, detail)) return { allow: false, risk: 'high', reason: 'this kind of action is always yours to decide' }
    let top = t
    while (top.parentId && this.threads.has(top.parentId)) top = this.threads.get(top.parentId)!
    const wrote = (x: Thread) => x.messages.filter((m) => m.role === 'user' && (!m.synthetic || m.synthetic === 'plan' || (m.synthetic === 'goal' && m.text.startsWith('Goal:'))))
    const starter = top.startedBy ? this.threads.get(top.startedBy) : undefined, said = [...(starter ? wrote(starter) : []), ...wrote(top)]
    this.status(t, 'tool', 'Checking whether this is safe')
    try {
      const answer = await this.ask(t.id, REVIEW_SYSTEM, reviewPrompt(said, t.workspace, tool, title, detail, { site, policy: this.settings.reviewer.policy, steps: t.messages.flatMap((m) => m.toolCalls ?? []).slice(-12, -1).map((c) => `- ${c.name} ${JSON.stringify(c.args).slice(0, 200)}`) }), { signal: run.abort.signal, model: this.settings.subagentModel })
      return { ...parseReview(answer), judged: /^\W*(ALLOW|ASK)\b/im.test(answer) }
    } catch (e) {
      run.abort.signal.throwIfAborted()
      return { allow: false, risk: 'high', reason: `the check failed: ${(e as Error).message}` }
    } finally {
      this.status(t, 'tool', tool)
    }
  }

  private async review(t: Thread, target: string): Promise<void> {
    if (!t.model) throw new Error('Pick a model first.')
    if (this.runs.has(t.id)) throw new Error('Wait for the current run to finish before reviewing.')
    const root = await repoRoot(t.workspace)
    if (!root) throw new Error('A review needs a git repository.')
    // A branch is a base to compare with, a commit is reviewed by itself, and anything else is for the reviewer to read.
    const known = !!target && target !== 'branch' && (await isCommit(root, target))
    const commit = known && !(await isBranch(root, target)) ? target : undefined
    const base = target === 'branch' ? t.worktree?.base ?? (await defaultBranch(root)) : known && !commit ? target : undefined
    const changes = await diff(t.workspace, commit ? { scope: 'all', commit } : base ? { scope: 'branch', base } : { scope: 'all' })
    if (!changes.trim()) throw new Error(commit ? `The commit ${commit} changes nothing here.` : base ? `There are no changes compared with ${base}.` : 'There are no uncommitted changes to review.')
    const parts = reviewParts(changes)
    if (this.settings.git.review === 'apart' && !t.apart) {
      const own = await this.fork(t.id)
      Object.assign(own, { title: `Review of ${t.title}`, messages: [], compactedUpTo: 0, summary: undefined, plan: [], planDoc: undefined, planning: false, apart: true, ...(own.worktree && { worktree: { ...own.worktree, base: t.worktree!.base } }) })
      this.save(own)
      this.emit({ type: 'threads', threads: this.listThreads() })
      this.emit({ type: 'opened', threadId: own.id, from: t.id })
      return this.review(own, target)
    }
    this.append(t, { role: 'user', text: `/review${target ? ` ${target}` : ''}`, context: '[The user started a code review. Its result follows.]' })
    if (t.title === 'New thread') this.updateThread(t.id, { title: 'Review' })
    this.patch(t, { findings: [] })
    this.startRun(t, async (run) => {
      this.status(t, 'tool', 'Reviewing')
      const what = commit ? `the commit ${commit}` : base ? `compared with ${base}` : 'not committed yet'
      const texts: string[] = [], { reviewModel: own, reviewRules } = this.settings.git, rules = reviewRules.trim().slice(0, 8000)
      for (const [i, part] of parts.entries()) {
        const share = parts.length > 1 ? ` This is part ${i + 1} of ${parts.length}; the other files are reviewed separately.` : ''
        const task = `Review these changes (${what}).${share}${!known && target && target !== 'branch' ? ` The user asks: ${target}` : ''}\n\n\`\`\`diff\n${part}\n\`\`\``
        const { text, failed } = await this.runChild(t, run, { ...REVIEWER, ...(own && { model: own.model }), prompt: `${REVIEWER.prompt}${rules ? `\n\nThe user's own rules for reviews:\n${rules}` : ''}` }, task, { name: parts.length > 1 ? `Review ${i + 1} of ${parts.length}` : 'Review' })
        if (failed) throw new Error(text)
        texts.push(text)
      }
      const text = texts.join('\n\n')
      const found = t.findings ?? []
      const list = found.map((f) => `- **${f.severity}** \`${f.file}:${f.line}\` ${f.text}`).join('\n')
      this.append(t, { role: 'assistant', text: `${found.length ? `${found.length} finding${found.length > 1 ? 's' : ''}:\n\n${list}` : 'No problems found.'}\n\n${text}` })
    })
  }

  // --- the loop ---

  private leaving = new Set<string>()
  unqueue(id: string, messageId: string) {
    const t = this.getThread(id), message = [...t.queued, ...(t.coming ?? [])].find((q) => q.id === messageId)
    // It is being sent at this moment.
    if (!message || this.leaving.has(messageId)) return
    const run = this.runs.get(id), at = run?.queue.findIndex((q) => q.id === messageId) ?? -1
    if (at >= 0) run!.queue.splice(at, 1)
    this.patch(t, { queued: t.queued.filter((q) => q.id !== messageId), ...(t.coming && { coming: t.coming.filter((q) => q.id !== messageId) }) })
    return message
  }
  arrangeQueue(id: string, ids: string[]) {
    const t = this.getThread(id), place = (q: { id: string }) => { const i = ids.indexOf(q.id); return i < 0 ? ids.length : i }
    this.patch(t, { queued: t.queued.toSorted((a, b) => place(a) - place(b)) })
  }

  goalLimits(id: string, { maxTurns, maxTokens, maxMinutes }: { maxTurns?: number; maxTokens?: number; maxMinutes?: number }) {
    const t = this.getThread(id), sound = (n?: number) => (n && n > 0 && Number.isFinite(n) ? n : undefined)
    if (t.goal) this.patch(t, { goal: { ...t.goal, maxTurns: sound(maxTurns) ?? t.goal.maxTurns, maxTokens: sound(maxTokens), maxMinutes: sound(maxMinutes) } })
  }
  /** Ends work on a goal that has used up its tokens or its time. */
  private spent(t: Thread): boolean {
    const g = t.goal
    if (g?.status !== 'active') return false
    const why = g.maxTokens && (g.tokens ?? 0) >= g.maxTokens ? `Stopped after ${g.tokens!.toLocaleString('en')} tokens.` : g.maxMinutes && (g.ms ?? 0) >= g.maxMinutes * 60_000 ? `Stopped after ${g.maxMinutes} minutes of work.` : undefined
    if (why) this.patch(t, { goal: { ...g, status: 'exhausted', lastReason: why } })
    return !!why
  }

  /** The user's own command, so it is neither asked about nor kept in the sandbox. */
  async runCommand(id: string, command: string) {
    const t = this.getThread(id)
    await this.wake(id)
    await this.begin(t)
    const r = await exec(shellArgv(command), { cwd: t.workspace, timeoutMs: 300_000, signal: AbortSignal.timeout(300_000), maxBytes: 200_000 })
    const said: NewMessage = { role: 'user', synthetic: 'command', text: `I ran a command myself: ${command}\n\n${clip(r.output.trimEnd(), 20_000) || '(no output)'}${r.code ? `\n[Exit code ${r.code}]` : ''}` }
    const run = this.runs.get(id)
    if (run) run.queue.push({ id: randomUUID(), createdAt: Date.now(), ...said })
    else { this.append(t, said); if (t.title === 'New thread') this.updateThread(id, { title: titleOf(command) }) }
  }

  private startRun(t: Thread, body: (run: Run) => Promise<void>, unattended?: boolean): Run {
    const run: Run = { abort: new AbortController(), queue: [], steer: new AbortController(), step: 0, done: Promise.resolve(), unattended, hookContinues: 0, circles: new Circles() }
    this.runs.set(t.id, run)
    let failed = false
    const since = Date.now()
    // The branch can change during a run; the last one counts.
    const branch = () => void repoState(t.workspace).then((r) => { if (r?.branch !== t.branch && this.threads.has(t.id)) this.patch(t, { branch: r?.branch }) }, () => {})
    if (!t.loose) branch()
    if (!t.temporary) run.span = this.deps.telemetry?.start(t.parentId ? 'subagent' : 'run', { 'thread.id': t.id, model: t.model?.model, permissions: t.approvalMode, ...(this.deps.telemetry.content && { title: t.title }) }, t.parentId ? this.runs.get(t.parentId)?.span : undefined)
    // Before the model server is asked anything, which can take seconds while it is busy.
    this.status(t, 'thinking')
    run.done = body(run)
    if (!t.loose) void run.done.then(branch, branch)
    void run.done
      .catch((e: Error) => {
        if (run.abort.signal.aborted) return
        failed = true
        run.error = e.message
        this.emit({ type: 'error', threadId: t.id, message: e.message })
      })
      .finally(() => {
        const interrupted = closeOpenCalls(t.messages, 'Interrupted by the user before this finished.')
        for (const message of interrupted) this.emit({ type: 'message', threadId: t.id, message })
        // Anything typed at the last moment stays in the history instead of vanishing, and is answered unless the user stopped the run.
        const more = this.takeIn(t, run), again = (!t.parentId || !!t.side) && (run.hurried || (more && !failed && !run.abort.signal.aborted)) && this.threads.has(t.id)
        if (t.goal?.status === 'active' && !again) this.patch(t, { goal: { ...t.goal, status: 'paused' } })
        this.save(t)
        this.runs.delete(t.id)
        this.patch(t, { took: Date.now() - since, ...(!t.parentId && { unread: true }) })
        if (this.threads.has(t.id)) this.emit({ type: 'threads', threads: this.listThreads() })
        this.status(t, 'idle')
        run.span?.end({ steps: run.step + 1 }, run.error)
        if (!t.parentId) this.deps.onRan?.(t, Date.now() - since)
        this.deps.onIdle?.(t, failed)
        if (!again && t.owes?.length) {
          if (failed || run.abort.signal.aborted) void this.answerThreads(t, failed ? `(It stopped with an error: ${run.error})` : '(It was stopped before it could answer.)')
          else if (run.planned) void this.answerThreads(t, `(It made a plan that waits for the user.)\n\n${clip(t.planDoc?.text ?? '', 8000)}`)
          else if (!this.stillWaits(t)) void this.answerThreads(t)
        }
        if (again) return void this.startRun(t, (r) => this.loop(t, r), unattended)
        const next = !failed && !run.abort.signal.aborted ? t.queued[0] : undefined
        if (next && this.threads.has(t.id)) {
          // It stays in sight until it is in the thread, and when it could not be sent.
          this.leaving.add(next.id)
          void this.send(t.id, next.text, next.images, { files: next.files, wake: next.wake, waited: next.id })
            .then(() => { if (t.queued.some((q) => q.id === next.id)) this.patch(t, { queued: t.queued.filter((q) => q.id !== next.id) }) }, (e: Error) => this.emit({ type: 'error', threadId: t.id, message: e.message }))
            .finally(() => this.leaving.delete(next.id))
        }
      })
    return run
  }

  private async loop(t: Thread, run: Run, role?: AgentRole) {
    const setup = this.setups.get(t.id)
    if (setup) {
      this.status(t, 'setup', 'Running the setup script')
      await Promise.race([setup, new Promise((_, no) => run.abort.signal.addEventListener('abort', () => no(run.abort.signal.reason), { once: true }))])
    }
    await this.refreshPrompt(t, role)
    // Lets the review pane show, and undo, just what this turn changed.
    if (await repoRoot(t.workspace)) {
      await snapshot(t.workspace).then((turnTree) => {
        this.patch(t, { turnTree })
        const m = t.messages.findLast((x) => x.role === 'user' && !x.synthetic)
        if (m && !m.tree) { m.tree = turnTree; this.emit({ type: 'message', threadId: t.id, message: { ...m } }) }
      }, (e) => console.error('snapshot failed', e))
    }
    const further = await Promise.all(this.folders(t).map(async (f) => { try { return (await repoRoot(f)) ? [[f, await snapshot(f)]] : [] } catch { return [] } })).then((x) => x.flat())
    if (further.length || t.turnTrees) this.patch(t, { turnTrees: further.length ? Object.fromEntries(further) : undefined })
    const ref = this.modelFor(t), others = ref && this.provider(ref).api.agent
    if (others) return this.handOver(t, run, ref, others)
    let emptyReplies = 0
    for (; run.step < MAX_STEPS; run.step++) {
      run.abort.signal.throwIfAborted()
      if (run.queue.length) run.circles.fresh()
      this.takeIn(t, run)
      if (this.spent(t)) return
      await this.compact(t, run, false)

      const before = await this.hook(t, 'before_model', { model: t.model!.model }, run.abort.signal)
      if (before.decision === 'deny' || before.stop) throw new Error(before.reason || 'A hook ended the work.')
      const began = Date.now(), { message, finish } = await this.persist(t, run)
      if (finish === 'steered') { this.worked(t, began); continue }
      const after = await this.hook(t, 'after_model', { model: t.model!.model, text: message.text, tools: message.toolCalls?.map((c) => c.name) ?? [] }, run.abort.signal)
      if (after.stop) run.ended = after.reason ?? ''
      if (message.toolCalls?.length) {
        emptyReplies = 0
        const images: ImageData[] = []
        // Helpers can work side by side only when the server has room for more than one of them.
        const parallel = (this.provider(t.model!).api.concurrency ?? 1) > 1 && message.toolCalls.every((c) => c.name === 'subagent')
        const early = parallel ? message.toolCalls.map((c) => this.runTool(t, run, c)) : undefined
        if (early) await Promise.allSettled(early)
        for (const [i, call] of message.toolCalls.entries()) {
          run.abort.signal.throwIfAborted()
          const result: ToolResult = early ? await early[i]! : run.steer.signal.aborted ? { text: 'Not done, because the user wrote something first. Read it, and make this call again if it still fits.' } : await this.runTool(t, run, call)
          this.append(t, { role: 'tool', toolCallId: call.id, toolName: call.name, text: result.text, isError: result.isError, review: result.review, decisions: result.decisions, app: result.app, lines: result.lines })
          images.push(...(result.images ?? []))
        }
        // Few local servers accept images inside tool results, so they follow as a user message.
        if (images.length) this.append(t, { role: 'user', text: 'Image output of the tool call above:', images, synthetic: 'image' })
        if (run.ended !== undefined) throw new Error(run.ended || 'A hook ended the work.')
        if (run.stuck && !run.queue.length) this.stopCircling(t, run.stuck)
        run.stuck = undefined
        if (run.pause && !run.queue.length) return
        run.pause = false
        this.worked(t, began)
        continue
      }
      this.worked(t, began)
      if (run.queue.length) continue
      if (finish === 'circles') {
        const stuck = run.circles.cut()
        if (stuck) this.stopCircling(t, stuck)
        this.append(t, { role: 'user', synthetic: 'repair', text: STUCK })
        continue
      }
      if (finish === 'length') throw new Error('The reply was cut off because the context is full. Try /compact, or raise the context size.')
      if (!message.text.trim() && emptyReplies++ < 2) {
        this.append(t, { role: 'user', synthetic: 'repair', text: 'Your last reply was empty. Continue with a tool call, or answer the user.' })
        continue
      }
      if (run.hookContinues < MAX_HOOK_CONTINUES) {
        const hook = await this.hook(t, 'run_end', { text: message.text, again: run.hookContinues > 0 }, run.abort.signal)
        if (hook.stop) return
        if (hook.text) {
          run.hookContinues++
          this.append(t, { role: 'user', synthetic: 'hook', text: hook.text })
          continue
        }
      }
      const again = this.settings.stopCircles ? run.circles.text(message.text) : undefined
      // A goal goes on, but not in circles around an answer that is still to come.
      if (t.goal?.status === 'active' && t.owes?.length && !this.stillWaits(t)) await this.answerThreads(t)
      if (t.goal?.status === 'active' && t.waitsFor?.length) {
        this.status(t, 'tool', 'Waiting for another thread')
        while (t.waitsFor?.length && !run.queue.length) { run.abort.signal.throwIfAborted(); await new Promise((r) => setTimeout(r, 300)) }
        if (run.queue.length) continue
      }
      if (t.goal?.status === 'active') {
        if (t.goal.turns >= t.goal.maxTurns) {
          this.patch(t, { goal: { ...t.goal, status: 'exhausted', lastReason: `Stopped after ${t.goal.maxTurns} continuations.` } })
          return
        }
        if (again) this.stopCircling(t, again)
        const goal = { ...t.goal, turns: t.goal.turns + 1 }
        this.patch(t, { goal })
        this.append(t, { role: 'user', synthetic: 'goal', text: goalContinueText(goal) })
        continue
      }
      const open = (t.persistent ?? this.settings.persistent) && !t.parentId && !t.planning && !t.waitsFor?.length ? t.plan.filter((s) => s.status !== 'completed') : []
      // Two replies in a row without any work mean that it waits for the user, or is done.
      if (again && open.length) this.stopCircling(t, again)
      if (open.length && (run.pushed?.count ?? 0) < this.settings.goalMaxTurns && run.pushed?.at !== run.step - 1) {
        run.pushed = { count: (run.pushed?.count ?? 0) + 1, at: run.step }
        this.append(t, { role: 'user', synthetic: 'goal', text: planContinueText(open.map((s) => s.step)) })
        continue
      }
      // Without a plan it looks once more after every answer that came after work, and is done when it finds nothing to do.
      if (t.persistent && !t.waitsFor?.length && !open.length && !t.parentId && !t.planning && !t.webOnly && run.step > (run.pushed?.at ?? -1) + 1 && (run.pushed?.count ?? 0) < this.settings.goalMaxTurns) {
        if (again) this.stopCircling(t, again)
        run.pushed = { count: (run.pushed?.count ?? 0) + 1, at: run.step }
        this.append(t, { role: 'user', synthetic: 'goal', text: KEEP_GOING })
        continue
      }
      return
    }
    throw new Error(`Stopped after ${MAX_STEPS} steps. Send a message to continue.`)
  }

  /** An agent of others does the work, and what it says and does is written into the thread as if it were ours. */
  private async handOver(t: Thread, run: Run, ref: ModelRef, agent: NonNullable<ModelProvider['agent']>) {
    const name = this.settings.providers.find((p) => p.id === ref.providerId)?.name ?? 'The agent'
    if (t.webOnly || this.modeOf(t) === 'read-only') throw new Error(`${name} works with its own tools and rights, so Zeroth cannot keep it to ${t.webOnly ? 'the web' : 'reading'}. Choose ${t.webOnly ? 'a model' : 'another mode or a model'} for this.`)
    if (t.goal?.status === 'active') throw new Error(`Goals need a model. ${name} would not know when one is met.`)
    for (;;) {
      run.abort.signal.throwIfAborted()
      this.takeIn(t, run)
      const before = t.agent?.provider === ref.providerId ? t.messages.findIndex((m) => m.id === t.agent!.at) : -1, fresh = t.messages.slice(before + 1)
      let message: Message | undefined, thinking = 0, held = ''
      const open = new Set<string>(), results = new Map<string, { text: string; isError: boolean }>(), signal = AbortSignal.any([run.abort.signal, run.steer.signal])
      const tell = (m: Message) => this.emit({ type: 'message', threadId: t.id, message: { ...m } })
      const thought = () => { if (thinking && message) { message.thought = (message.thought ?? 0) + Date.now() - thinking; tell(message) } thinking = 0 }
      const say = (kind: 'text' | 'reasoning', delta: string) => {
        message ??= this.append(t, { role: 'assistant', text: '' })
        if (kind === 'reasoning') thinking ||= Date.now(); else thought()
        message[kind] = (message[kind] ?? '') + delta
        this.emit({ type: 'delta', threadId: t.id, messageId: message.id, kind, delta })
      }
      // Results follow right after the message with their calls. What is said in the meantime comes after them.
      const close = () => {
        for (const c of message?.toolCalls ?? []) { const r = results.get(c.id) ?? { text: 'It did not say how this went.', isError: false }; this.append(t, { role: 'tool', toolCallId: c.id, toolName: c.name, ...r }) }
        open.clear(); message = undefined
        if (held) { const h = held; held = ''; say('text', h) }
      }
      const hear = (e: AgentEvent) => {
        if (e.type === 'text' || e.type === 'reasoning') { if (open.size) { if (e.type === 'text') held += e.delta } else { this.status(t, 'thinking'); say(e.type, e.delta) } }
        else if (e.type === 'call') {
          const there = message?.toolCalls?.find((c) => c.id === e.id)
          if (there) { if (isDeepStrictEqual([there.name, there.args], [e.name, e.args])) return; there.name = e.name; there.args = e.args; return tell(message!) }
          thought()
          message ??= this.append(t, { role: 'assistant', text: '' })
          ;(message.toolCalls ??= []).push({ id: e.id, name: e.name, args: e.args }); open.add(e.id); run.step++
          this.status(t, 'tool', e.name); tell(message)
        } else if (e.type === 'result') { results.set(e.id, { text: e.text, isError: e.isError }); open.delete(e.id); if (!open.size) close() }
        else if (e.type === 'plan') this.patch(t, { plan: e.steps })
        else if (e.type === 'usage') { this.patch(t, { usage: { promptTokens: e.used, outputTokens: 0, window: e.size } }); this.models.delete(ref.providerId) }
      }
      const ask: AgentTurn['ask'] = async (s) => {
        const mode = this.asksAs(t)
        if (mode === 'full') return true
        if (mode === 'never' || run.unattended) return false
        const detail = s.tool === 'shell' ? `$ ${s.args.command}` : [...new Set(s.files)].join('\n') || JSON.stringify(s.args.input ?? {}, null, 2)
        const { decision } = await this.request(t, signal, { tool: 'agent', title: `${name}: ${s.title}`, detail, ...(s.always && { session: s.always }) })
        ;(run.decisions ??= []).push({ what: s.title, about: detail.slice(0, 300), by: 'user', ok: decision !== 'deny' })
        return decision === 'session' ? 'always' : decision !== 'deny' && decision !== 'block' && decision !== 'late'
      }
      try {
        const r = await agent({ cwd: t.workspace, model: ref.model, session: before >= 0 ? t.agent!.session : undefined, text: toldTo(fresh), whole: toldTo(t.messages), images: fresh.flatMap((m) => (m.role === 'user' ? m.images ?? [] : [])), ask }, hear, signal)
        thought(); if (message?.toolCalls || held) close()
        this.patch(t, { agent: { provider: ref.providerId, session: r.session, at: t.messages.at(-1)!.id } })
        if (r.reason === 'refusal') throw new Error(`${name} did not want to go on with this.`)
        if (r.reason === 'max_tokens' || r.reason === 'max_turn_requests') throw new Error(`${name} stopped at a limit of its own. Send a message to go on.`)
      } catch (e) { thought(); if (message?.toolCalls || held) close(); if (!run.steer.signal.aborted || run.abort.signal.aborted) throw e }
      this.save(t)
      if (!run.queue.length) return
    }
  }

  private stopCircling(t: Thread, why: string): never {
    if (t.goal?.status === 'active') this.patch(t, { goal: { ...t.goal, status: 'paused', lastReason: `The model went in circles: ${why}.` } })
    throw new Error(`Stopped, because the model went in circles: ${why}. Tell it what to try instead, or pick another model.`)
  }
  private worked(t: Thread, since: number) {
    if (t.goal?.status === 'active') this.patch(t, { goal: { ...t.goal, tokens: (t.goal.tokens ?? 0) + (t.usage?.outputTokens ?? 0), ms: (t.goal.ms ?? 0) + Date.now() - since } })
  }
  /** Asks the model, and again when the server did not answer. */
  private async persist(t: Thread, run: Run) {
    for (let n = 0; ; n++) {
      const before = t.messages.length
      try { return await this.modelTurn(t, run) } catch (e) {
        const wait = n < this.settings.retries ? this.waits[Math.min(n, this.waits.length - 1)] : undefined, signal = run.abort.signal, why = (e as Error).message
        if (signal.aborted || wait === undefined || !FLEETING.test(`${why} ${((e as Error).cause as Error | undefined)?.message ?? ''}`)) throw e
        // The half of an answer would only confuse the next attempt.
        if (t.messages.length > before) { t.messages.splice(before); this.emit({ type: 'truncated', threadId: t.id, length: before }) }
        for (let s = wait; s > 0 && !run.steer.signal.aborted; s--) {
          this.status(t, 'queued', `The model server did not answer. Trying again in ${s} s`)
          await new Promise<void>((yes, no) => { const timer = setTimeout(yes, 1000); signal.addEventListener('abort', () => { clearTimeout(timer); no(signal.reason) }, { once: true }) })
        }
      }
    }
  }
  /** Seconds before each new attempt. */
  waits = [3, 8, 20, 40]

  /** The tools that are described to the model. It can also use the rest of `allTools`, see tools/light.ts. */
  private toolsFor(t: Thread): Tool[] {
    const all = this.allTools(t)
    return t.systemPrompt?.light ? lightTools(all, { goal: !!t.goal, planning: !!t.planning || !!t.planDoc }) : all
  }
  private allTools(t: Thread): Tool[] {
    const all = this.everyTool(t)
    return t.noTools ? [] : t.webOnly ? all.filter((x) => forWebOnly(x.name)) : all
  }
  private everyTool(t: Thread): Tool[] {
    if (this.settings.lockdown) return [...this.tools.values()].filter((x) => LOCAL.has(x.name) && !(t.parentId && MAIN_ONLY.has(x.name)))
    const role = this.roleOf.get(t.id)
    const all = [...this.tools.values(), ...(this.serverNames(t).length ? mcpTools : []), ...(this.settings.searchHere && this.deps.search ? [webSearch(this.deps.search)] : this.settings.searchUrl === 'exa' || URL.canParse(this.settings.searchUrl) ? [webSearch(this.settings.searchUrl)] : []), ...(this.settings.browser.fetch ? [readWeb] : []), ...(URL.canParse(this.settings.imageServer.url) ? [imageTool(this.settings.imageServer, this.settings.photos)] : []), ...(this.settings.confetti && (!t.parentId || t.side) ? [confetti(() => this.emit({ type: 'confetti', threadId: t.id }))] : []), ...(this.deps.extraTools?.(t.id) ?? [])].filter((x) => (ALWAYS.has(x.name) || roleAllows(role, x.name)) && !switchedOff(x.name, this.settings.tools.off))
    if (!t.parentId || t.side) return all
    const own = t.role === REVIEWER.name ? reviewTools : []
    return [...all.filter((x) => !MAIN_ONLY.has(x.name) && !(t.approvalMode === 'read-only' && WRITES.has(x.name))), ...own]
  }

  /** Planning can use another model than doing. */
  private modelFor = (t: Pick<Thread, 'model' | 'planning'>): ModelRef | undefined => {
    const { planModel } = this.settings
    return t.planning && planModel && this.settings.providers.some((p) => p.id === planModel.providerId) ? planModel : t.model
  }

  async contextWindow(t: Pick<Thread, 'model' | 'planning'>): Promise<number> {
    const ref = this.modelFor(t)!
    return contextOf(ref, await this.modelInfo(ref), this.settings)
  }
  /** What the user has set for this model. */
  private own = (ref: ModelRef): ModelSettings => this.settings.modelSettings[`${ref.providerId}/${ref.model}`] ?? {}
  /** How the model of a thread sees. `usual` is for what works better in another way than the rest. */
  sight(id: string, usual: CoordinateSpace = this.settings.coordinateSpace): Sight {
    const ref = this.modelFor(this.getThread(id))
    return sightOf(ref ? this.own(ref) : {}, usual)
  }
  private presetOf = (t: Thread) => (t.preset ? this.settings.presets.find((p) => p.name === t.preset) : undefined)
  private sampling(ref: ModelRef, preset?: Preset): Pick<ChatRequest, 'sampling'> {
    const { temperature, topP, topK, minP, repeatPenalty } = { ...this.own(ref), ...(preset && Object.fromEntries(Object.entries(preset).filter(([, v]) => typeof v === 'number'))) } as ModelSettings, sampling = { temperature, topP, topK, minP, repeatPenalty }
    return Object.values(sampling).some((v) => v !== undefined) ? { sampling } : {}
  }

  /** How much the model can take in, and whether it gets the short list of tools. */
  private async room(t: Thread) {
    const ref = this.modelFor(t), choice = ref && this.own(ref).tools, mode = this.settings.tools.light
    // While the server cannot be asked, things stay as they are.
    const room = ref ? await this.contextWindow(t).catch(() => undefined) : undefined
    return { room, light: choice ? choice === 'light' : mode === 'auto' ? (room ? room < LIGHT_BELOW : !!t.systemPrompt?.light) : mode === 'always' }
  }

  /**
   * Checked once per run: the prompt is rebuilt, at the price of one cache miss, only when what it
   * offers has changed. Edits to AGENTS.md wait for the next new thread or compaction.
   */
  private async refreshPrompt(t: Thread, role?: AgentRole) {
    // A side chat keeps the words of its thread, which the model server still remembers. What it may do is checked per tool.
    if (t.side && t.systemPrompt) return
    await this.refreshPacks(t.project)
    const roles = await this.roles(t)
    const own = role ?? (t.role === REVIEWER.name ? REVIEWER : t.role ? roles.find((r) => r.name === t.role) : undefined)
    if (own) this.roleOf.set(t.id, own)
    else this.roleOf.delete(t.id)
    const skills = await this.skills(t)
    const mcpServers = this.serverNames(t), wishes = [t.webOnly ? '' : this.settings.instructions.trim(), t.webOnly ? '' : this.presetOf(t)?.instructions?.trim() ?? '', styleText({ ...this.settings, verbosity: this.settings.projects[t.project]?.verbosity ?? this.settings.verbosity }), !t.webOnly && this.settings.git.branchPrefix && `Names of new git branches start with "${this.settings.git.branchPrefix}".`].filter(Boolean).join('\n\n'), persona = this.deps.persona?.(t)
    const { room, light } = await this.room(t)
    // A long AGENTS.md may take a seventh of a small context.
    const limit = Math.min(this.settings.instructionLimit, light && room ? Math.floor(room / 2) : Infinity), browser = this.allTools(t).some((x) => x.name === 'browser_open')
    const inside = this.containerOf(t)
    const key = JSON.stringify([t.workspace, t.approvalMode, skills.map((s) => [s.name, s.description]), roles.map((r) => r.name), mcpServers, wishes, this.folders(t), t.parentId ? 0 : own, this.trusts(t.project), ...(persona ? [persona.key] : []), ...(light ? ['light', limit] : []), ...(browser ? [] : ['no browser']), ...(inside ? [inside.image, inside.net] : [])])
    if (t.systemPrompt?.key === key) return
    const { instructionNames: names } = this.settings
    t.systemPrompt = { key, ...(light && { light }), ...(await buildSystemPrompt(t, { folders: this.folders(t), instructions: wishes, skills, roles, mcpServers, role: persona ? { name: 'assistant', prompt: persona.text } as AgentRole : own, trusted: this.trusts(t.project), helper: !!t.parentId, global: await globalInstructions(t.webOnly ? [] : this.deps.instructionDirs ?? []), rules: { names, limit }, light, browser, container: inside && { image: inside.image, net: inside.net } })) }
    this.emit({ type: 'thread-patch', threadId: t.id, patch: { systemPrompt: t.systemPrompt } })
    this.save(t)
  }
  private async systemPrompt(t: Thread): Promise<string> {
    if (!t.systemPrompt) await this.refreshPrompt(t)
    return t.systemPrompt!.text
  }

  async contextUse(id: string): Promise<ContextUse> {
    const t = this.getThread(id)
    if (!t.messages.length) return { total: 0, counted: false, parts: [], largest: [] }
    if (!t.systemPrompt) await this.wake(id)
    await this.systemPrompt(t)
    return contextUse(t, this.toolsFor(t).map(({ name, description, parameters }) => ({ name, description, parameters })))
  }

  /** One streamed request. `transient` replies (summaries) are not added to the thread. */
  private async modelTurn(t: Thread, run: Run, transient?: Message[]): Promise<{ message: Message; finish: string }> {
    const ref = this.modelFor(t)
    if (!ref) throw new Error('Pick a model first.')
    const { config, api } = this.provider(ref)
    // A message of the user is read at once, not after minutes of thinking. Summaries are finished first.
    const steer = transient ? undefined : run.steer.signal, signal = steer ? AbortSignal.any([run.abort.signal, steer]) : run.abort.signal, steered = () => !!steer?.aborted && !run.abort.signal.aborted
    const system = await this.systemPrompt(t)
    const tools = this.toolsFor(t), known = new Set([...tools, ...this.allTools(t)].map((x) => x.name))
    const contextWindow = await this.contextWindow(t)
    const release = await acquireSlot(api.queueKey ?? config.id, signal, () => this.status(t, 'queued', 'Waiting for the model server'), api.concurrency).catch((e) => { if (!steered()) throw e })
    if (!release) return { message: { id: 'steered', role: 'assistant', text: '', createdAt: Date.now() }, finish: 'steered' }
    const enough = new AbortController()
    let message: Message | undefined
    let thinking = 0
    const thought = () => { if (thinking && message) message.thought = (message.thought ?? 0) + Date.now() - thinking; thinking = 0 }
    let finish = 'stop', whole = false, counted = (_: Record<string, number>) => {}
    try {
      this.status(t, transient ? 'compacting' : 'thinking')
      const info = await this.modelInfo(ref).catch(() => undefined)
      // Not every model hears or watches, and the thread may have begun with another one.
      const takes = (mime: string) => (mime.startsWith('audio/') ? !!info?.audio : mime.startsWith('video/') ? !!info?.video : info?.vision !== false)
      const messages = (transient ?? modelMessages(t)).map((m) => {
        const left = m.images?.filter((i) => !takes(i.mime))
        return left?.length ? { ...m, images: m.images!.filter((i) => takes(i.mime)), text: `${m.text}\n[${left.length} attachment${left.length > 1 ? 's' : ''} left out: this model does not take ${[...new Set(left.map((i) => ({ audio: 'sound', video: 'films' } as Record<string, string>)[i.mime.split('/')[0]!] ?? 'pictures'))].join(' or ')}.]` } : m
      })
      message = transient
        ? { id: 'transient', role: 'assistant', text: '', createdAt: Date.now() }
        : this.append(t, { role: 'assistant', text: '' })
      const specs: ToolSpec[] = tools.map(({ name, description, parameters }) => ({ name, description, parameters }))
      const span = t.temporary ? undefined : this.deps.telemetry?.start('model request', { model: ref.model, 'messages.count': messages.length, effort: t.effort }, run.span)
      counted = (o) => span?.end(o)
      const stream = api.chat({ model: ref.model, system, messages, tools: specs, effort: t.effort, contextWindow, ...this.sampling(ref, this.presetOf(t)) }, AbortSignal.any([signal, enough.signal]))
      let call: { at: number; args: string; told?: boolean } | undefined
      let first = 0, checked = 0, read: number | undefined, doing: string | undefined
      for await (const e of stream) {
        if (e.type === 'progress') {
          const now = e.total > 0 ? Math.min(99, Math.floor((e.done / e.total) * 100)) : undefined
          if ((now !== read || e.what !== doing) && !first) { read = now; doing = e.what; this.status(t, transient ? 'compacting' : e.what ?? 'thinking', now === undefined ? undefined : String(now)) }
          continue
        }
        if (e.type !== 'usage' && e.type !== 'finish' && !first) { first = Date.now(); if (read !== undefined) this.status(t, transient ? 'compacting' : 'thinking') }
        if (e.type === 'reasoning') thinking ||= Date.now()
        else if (thinking) { thought(); if (!transient) this.emit({ type: 'message', threadId: t.id, message: { ...message } }) }
        if (e.type === 'writing') {
          if (call?.at !== e.call) call = { at: e.call, args: '' }
          if (call.told || transient) continue
          call.args += e.delta
          const file = fileOf(e.tool, call.args)
          if (file) this.status(t, 'writing', file)
          // The path comes first, or not at all.
          call.told = !!file || call.args.length > 2000
          continue
        }
        if (e.type === 'text') message.text += e.delta
        else if (e.type === 'reasoning') message.reasoning = (message.reasoning ?? '') + e.delta
        else if (e.type === 'tool_call') (message.toolCalls ??= []).push(unwrap(e.call, (n) => known.has(n)))
        else if (e.type === 'finish') { finish = e.reason; whole = true }
        else if (e.type === 'usage') {
          this.deps.onUsage?.(e.promptTokens, e.outputTokens)
          counted({ 'tokens.prompt': e.promptTokens, 'tokens.output': e.outputTokens })
          counted = () => {}
          if (!transient) {
            // Measured here where the server does not say it, which takes a moment of writing to mean anything.
            const seconds = first ? (Date.now() - first) / 1000 : 0
            this.patch(t, { usage: { promptTokens: e.promptTokens, outputTokens: e.outputTokens, cached: e.cachedTokens, speed: e.outputPerSecond ?? (seconds > .5 ? e.outputTokens / seconds : undefined) } })
          }
        }
        if (!transient && (e.type === 'text' || e.type === 'reasoning')) {
          this.emit({ type: 'delta', threadId: t.id, messageId: message.id, kind: e.type, delta: e.delta })
          const kind = e.type === 'text' ? 'text' : 'reasoning', all = message[kind] ?? ''
          if (this.settings.stopCircles && Math.abs(all.length - checked) > 500) {
            checked = all.length
            const at = stuckAt(all)
            // The server would go on until the context is full.
            if (at !== undefined) { message[kind] = `${all.slice(0, at).replace(/\s*\S*$/, '')} […]`; finish = 'circles'; break }
          }
        }
      }
      if (steered() && !whole) { message.toolCalls = undefined; return { message, finish: 'steered' } }
      if (finish === 'circles') message.toolCalls = undefined
      else if (!message.toolCalls?.length) {
        const found = extractTextToolCalls(message.text, known)
        if (found.calls.length) {
          message.text = found.text
          message.toolCalls = found.calls.map((c) => unwrap(c, (n) => known.has(n)))
        }
      }
      return { message, finish }
    } catch (e) {
      if (!steered()) throw e
      if (message) message.toolCalls = undefined
      return { message: message ?? { id: 'steered', role: 'assistant', text: '', createdAt: Date.now() }, finish: 'steered' }
    } finally {
      enough.abort()
      release()
      counted({})
      thought()
      if (message && !transient) {
        // An aborted request can leave nothing behind; an empty assistant turn would confuse the model.
        const empty = !message.text && !message.reasoning && !message.toolCalls?.length
        if (empty && signal.aborted) { t.messages.splice(t.messages.indexOf(message)); this.emit({ type: 'truncated', threadId: t.id, length: t.messages.length }) }
        else this.emit({ type: 'message', threadId: t.id, message: { ...message } })
        this.save(t)
      }
    }
  }

  private async runTool(t: Thread, run: Run, call: ToolCall): Promise<ToolResult> {
    const signal = run.abort.signal
    const tool = [...this.allTools(t), ...this.toolsFor(t)].find((x) => x.name === call.name)
    if (!tool) return { isError: true, text: `There is no tool named "${call.name}". Available: ${this.toolsFor(t).map((x) => x.name).join(', ')}` }
    const problem = call.parseError ?? checkArgs(tool, call.args)
    if (problem) return { isError: true, text: `${problem} Correct the call and try again.${call.via ? `\n\n${describe(tool)}` : ''}` }

    this.status(t, 'tool', call.name)
    const ctx: ToolContext = {
      threadId: t.id,
      webOnly: t.webOnly,
      workspace: t.workspace,
      folders: [...this.folders(t), ...(this.deps.keptTexts ? t.messages.flatMap((m) => (m.kept ? [path.join(this.deps.keptTexts!, m.kept)] : [])) : [])],
      mode: this.modeOf(t),
      access: (abs) => (t.webOnly && !ownFile(t.workspace, abs) ? 'none' : undefined) ?? accessOf(this.fileRules(t), t.workspace, abs) ?? (this.grants(t).some((g) => g.kind === 'folder' && !g.write && (abs === g.value || abs.startsWith(g.value + path.sep))) ? 'read' : undefined),
      inside: this.modeOf(t) !== 'read-only' && !!this.containerOf(t),
      box: () => this.box(t, ctx.approve, run),
      signal,
      steered: run.steer.signal,
      approve: async (title, detail, remember) => {
        const top = this.topOf(t), given = () => { if (remember?.grant) (run.grants ??= []).push(remember.grant) }
        if (preApproved) return given()
        if (remember?.session && top.allowedOrigins.includes(remember.session.key)) return
        const { limit, risk } = this.settings.reviewer, judged = this.judging(t) && !remember?.always
        if (judged && remember?.looks && canReview(call.name, title, detail)) return given()
        if (judged && (run.refused ?? 0) < limit) {
          // The same app for the same purpose needs no second look, until the user says something new.
          const same = remember?.origin ? JSON.stringify([title, detail, top.messages.filter((m) => m.role === 'user').length]) : ''
          if (same && run.passed?.has(same)) return given()
          const verdict = await this.autoReview(t, run, call.name, title, detail, !!remember?.site)
          const fits = verdict.allow && (verdict.risk === 'low' || (verdict.risk === 'medium' && risk === 'medium'))
          if (!fits && verdict.judged && !run.warned && !remember?.unheard && !run.unattended) {
            run.warned = true
            ;(run.decisions ??= []).push({ what: title, about: detail.split('\n')[0]!.slice(0, 300), by: 'model', ok: false, why: verdict.reason })
            throw new ToolDenied(`Not approved: ${verdict.reason}. Find a safer way if there is one, or do without it. If this exact step is needed, make the same call again and the user is asked.`)
          }
          run.warned = false
          run.refused = fits ? 0 : (run.refused ?? 0) + 1
          if (fits) { if (same) (run.passed ??= new Set()).add(same); reviews.push(verdict.reason); if (remember?.site) this.patch(top, { judgedSites: [...new Set([...(top.judgedSites ?? []), new URL(detail).origin])] }); return given() }
          detail += `\n\nNot approved for you: ${verdict.reason}`
          run.doubt = verdict.reason
          if (run.unattended) throw new ToolDenied(`This was refused, and nobody is here to ask: ${verdict.reason}. Continue without it or find a safer way, and mention it in your summary.`)
        }
        if (await this.askApproval(t, run, call.name, title, detail, remember, remember?.always)) given()
      },
      remembered: (key) => this.asksAs(t) === 'full' || t.allowedOrigins.includes(key) || (/^(app|android) /.test(key) && this.settings.desktopAllowed.some((a) => a.toLowerCase() === key.slice(key.indexOf(' ') + 1).toLowerCase())),
      ask: (questions) => this.askUser(t, run, questions),
      rest: async (seconds) => {
        const until = Date.now() + seconds * 1000
        this.status(t, 'tool', `wait until ${new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`)
        while (Date.now() < until && !run.queue.length) { signal.throwIfAborted(); await new Promise((r) => setTimeout(r, Math.min(500, until - Date.now()))) }
        return run.queue.length ? 'A message arrived, so the rest ended early.' : `Waited ${seconds} seconds.`
      },
      presentPlan: (text) => {
        if (!t.planning) return 'Plan mode is off, so no approval is needed. Carry on with the work.'
        this.patch(t, { planDoc: { text, status: 'waiting' } })
        run.pause = run.planned = true
        return 'The plan is shown to the user. Wait for their response.'
      },
      readSkill: async (name, file) => {
        const skill = (await this.skills(t)).find((x) => x.name === name)
        if (!skill) throw new Error(`There is no skill "${name}".`)
        return readSkill(skill, file)
      },
      runSubagent: async (o) => {
        const again = o.continue ? [...this.threads.values()].find((x) => x.parentId === t.id && x.id.startsWith(o.continue!)) : undefined
        if (o.continue && (!again || o.continue.length < 6)) throw new Error(`There is no subagent "${o.continue}" in this thread.`)
        if (again && this.runs.has(again.id)) throw new Error('That subagent is still working.')
        const roles = await this.roles(t)
        const name = again?.role ?? o.role
        const role = roles.find((x) => x.name === name)
        if (!role) throw new Error(`There is no role "${name}". Use one of: ${roles.map((x) => x.name).join(', ')}.`)
        const { child, report } = await this.startChild(t, run, role, o.task, { name: o.name || o.task.replace(/\s+/g, ' ').slice(0, 60), callId: call.id, again })
        const id = child.id.slice(0, 8), steered = run.steer.signal
        const wrote = new Promise<undefined>((r) => { if (steered.aborted) r(undefined); else steered.addEventListener('abort', () => r(undefined), { once: true }) })
        const done = o.background ? undefined : await Promise.race([report, wrote])
        if (!done) {
          void report.then(({ text, stopped }) => {
            if (!this.threads.has(t.id) || t.archived) return
            // Somebody may still wait for what was to be made of that report.
            if (stopped) { if (!this.runs.has(t.id) && !this.stillWaits(t)) void this.answerThreads(t); return }
            this.submit(t, { role: 'user', synthetic: 'subagent', text: `[Report of the background subagent ${id}, "${child.title}":]\n\n${clip(text)}` }, { unattended: run.unattended })
          }).catch((e: Error) => this.emit({ type: 'error', threadId: t.id, message: e.message }))
          return { text: `${o.background ? '' : 'The user wrote something. '}Subagent ${id} is working in the background. Its report will arrive as a message, also after you have finished your turn. Do not wait or poll for it.` }
        }
        const { text, failed } = done
        signal.throwIfAborted()
        return { text: `${clip(text)}\n\n[Subagent ${id}]`, isError: failed }
      },
      workflow: (o) => this.runWorkflow(t, run, call.id, o, ctx.approve),
      board: (o) => this.useBoard(t, o),
      helpers: (o: HelperRequest) => manageHelpers(this, t, o, signal, () => run.queue.length > 0),
      threads: (o) => manageThreads(this, t, o, ctx, run.unattended),
      tasks: (o) => manageTasks(this, t, o, ctx),
      pastThreads: ({ query, id }) => {
        // Only this project: other projects can hold things that are none of its business.
        const mine = this.listThreads().filter((x) => !x.temporary && (x.project === t.project || t.lasting) && x.id !== t.id && !x.parentId)
        if (id) {
          const hit = id.length >= 6 && mine.find((x) => x.id.startsWith(id))
          if (!hit) throw new Error(`There is no earlier thread "${id}" in this project.`)
          return toMarkdown(this.getThread(hit.id), false)
        }
        const hits = query ? new Map(this.search(query).map((h) => [h.id, h.excerpt])) : undefined
        const rows = mine.filter((x) => !hits || hits.has(x.id)).slice(0, 20)
        return rows.map((x) => `- ${x.id.slice(0, 8)} ${new Date(x.updatedAt).toISOString().slice(0, 10)} ${t.lasting && !x.loose ? `[${path.basename(x.project)}] ` : ''}${x.title}${hits?.get(x.id) ? `: ...${hits.get(x.id)}...` : ''}`).join('\n') || 'Nothing found.'
      },
      reportFinding: (f: Omit<Finding, 'id'>) => {
        const parent = t.parentId ? this.threads.get(t.parentId) : undefined
        if (parent) this.patch(parent, { findings: [...(parent.findings ?? []), { id: randomUUID(), ...f }] })
      },
      isMcpAllowed: (name) => this.asksAs(t) === 'full' || this.settings.mcpAllowed.includes(name),
      mcp: {
        tools: async (server) => { if (!this.serverNames(t).includes(server)) throw new Error(`There is no server "${server}" here.`); await this.refreshPacks(t.project); return this.deps.mcp.tools(server, t.project) },
        call: async (server, name, input) => {
          if (!this.serverNames(t).includes(server)) throw new Error(`There is no server "${server}" here.`)
          await this.refreshPacks(t.project)
          return this.deps.mcp.call(server, name, input, signal, { project: t.project, ask: (question, options) => this.askField(t, run, question, options) })
        },
        resources: async (server, uri) => { if (!this.serverNames(t).includes(server)) throw new Error(`There is no server "${server}" here.`); await this.refreshPacks(t.project); return this.deps.mcp.resources(server, uri, t.project) },
        free: (server, name) => this.deps.mcp.free(server, name, t.project),
        instructions: (server) => this.deps.mcp.instructions(server, t.project),
        key: (server, name) => {
          const home = this.servers(t.project).find((x) => x.name === server)?.home
          return `${home ? `${home}:` : ''}${server}/${name}`
        },
      },
      terminals: this.deps.terminals,
      decideCommand: (command) => ruleOn(command, [...this.settings.rules, ...this.ownFile(t.project).rules], t.project),
      appBlocked: (name) => this.settings.desktopBlocked.some((a) => a.toLowerCase() === name.toLowerCase()),
      reachUrl: (url) => this.reachUrl(t, url),
      judgedSite: (url) => URL.canParse(url) && this.judgedSite(t, new URL(url).origin),
      siteAccess: (url, ownChrome, what = 'browse') => this.siteAccess(t, url, ownChrome, what),
      setPlan: (plan) => this.patch(t, { plan }),
      updateGoal: (status, evidence) => this.updateGoal(t, run, status, evidence),
    }
    let result: ToolResult
    let preApproved = false
    const reviews: string[] = [], since = Date.now()
    try {
      const before = await this.hook(t, 'before_tool', { tool: call.name, args: call.args }, signal)
      if (before.stop) run.ended = before.reason ?? ''
      if (before.stop || before.decision === 'deny') throw new ToolDenied(`A hook blocked this: ${before.reason || 'no reason given'}`)
      const args = before.args ?? call.args
      const bad = before.args && checkArgs(tool, args)
      if (bad) throw new Error(`A hook changed the arguments to something invalid. ${bad}`)
      if (before.decision === 'ask') await this.askApproval(t, run, call.name, before.reason || `Use ${call.name}`, clip(JSON.stringify(args, null, 2), 6000), undefined, true)
      preApproved = before.decision === 'allow'
      run.args = args
      const span = t.temporary ? undefined : this.deps.telemetry?.start(`tool ${call.name}`, { 'tool.name': call.name, ...(this.deps.telemetry.content && { 'tool.arguments': JSON.stringify(args).slice(0, 4000) }) }, run.span)
      const file = ['write_file', 'edit_file', 'make_document', 'generate_image'].includes(call.name) && typeof args.path === 'string' && !t.temporary ? path.resolve(t.workspace, args.path) : undefined
      if (file) await this.deps.onWrote?.(t.id, file)
      result = await unlessStuck(tool.run(args, ctx), signal).catch((e: Error) => { span?.end({}, e.message); throw e })
      span?.end({ 'tool.failed': !!result.isError, ...(this.deps.telemetry?.content && { 'tool.result': result.text.slice(0, 4000) }) })
      if (file && !result.isError) await this.deps.onWrote?.(t.id, file)
      const after = await this.hook(t, 'after_tool', { tool: call.name, args, result: result.text, isError: !!result.isError }, signal)
      if (after.stop) run.ended = after.reason ?? ''
      if (after.output !== undefined) result = { ...result, text: after.output }
      if (after.text) result = { ...result, text: `${result.text}\n\n[From a hook of the user:]\n${after.text}` }
    } catch (e) {
      signal.throwIfAborted()
      result = { isError: true, text: e instanceof ToolDenied ? e.message : `Error: ${(e as Error).message}` }
    }
    signal.throwIfAborted()
    // One long answer must not fill a small context.
    result = { ...result, text: clip(result.text, Math.floor((await this.contextWindow(t).catch(() => Infinity)) * .9)) }
    if (run.decisions) { result = { ...result, decisions: run.decisions }; run.decisions = undefined }
    if (reviews.length) result = { ...result, review: [...new Set(reviews)].join(' ') }

    if (this.settings.stopCircles) {
      const { tell, stop } = run.circles.call(call.name, call.args, result, Date.now() - since)
      if (stop) run.stuck = stop
      if (tell) result = { ...result, text: `${result.text}\n\n[${tell}]` }
    }
    return result
  }

  private async updateGoal(t: Thread, run: Run, status: 'met' | 'blocked', evidence: string): Promise<string> {
    if (t.goal?.status !== 'active') return 'There is no active goal.'
    if (status === 'blocked') {
      this.patch(t, { goal: { ...t.goal, status: 'paused', lastReason: evidence } })
      return 'Goal paused. Tell the user briefly what you need from them.'
    }
    // Models claim success early, so the first claim always triggers an audit in a later step.
    if (run.auditedAt === undefined || run.auditedAt === run.step) {
      run.auditedAt = run.step
      return goalAuditText(t.goal)
    }
    if (this.settings.goalJudge) {
      const { goal } = t
      this.status(t, 'tool', 'Checking the goal')
      const changes = (await repoRoot(t.workspace)) ? await diff(t.workspace, { scope: 'all' }).catch(() => '') : ''
      const verdict = await this.ask(t.id, JUDGE_SYSTEM, judgePrompt(goal, evidence, t.messages, changes), { signal: run.abort.signal, model: this.settings.subagentModel }).then(parseVerdict, (e: Error) => {
        run.abort.signal.throwIfAborted()
        return { met: false, reason: `the check failed: ${e.message}` }
      })
      // The user may have changed or ended the goal in the meantime.
      if (t.goal !== goal) return 'The goal has changed. Look at it again.'
      if (!verdict.met) {
        run.refusals = (run.refusals ?? 0) + 1
        if (run.refusals >= 3) {
          this.patch(t, { goal: { ...goal, status: 'paused', lastReason: `An independent check does not agree that it is met: ${verdict.reason}` } })
          return `An independent check has refused three times, last because: ${verdict.reason}. The goal is paused. Tell the user plainly what is done and what is in dispute.`
        }
        return `An independent check does not agree: ${verdict.reason}\nDo what is missing, make sure the proof appears in a tool result, and then call update_goal again.`
      }
    }
    this.patch(t, { goal: { ...t.goal, status: 'met', lastReason: evidence } })
    return 'Goal accepted as met. Finish with a short summary for the user.'
  }

  private viewCall(id: string, callId: string) {
    const t = this.getThread(id)
    const app = t.messages.find((m) => m.role === 'tool' && m.toolCallId === callId)?.app
    if (!app) throw new Error('This call has no view.')
    return { t, app }
  }
  async mcpAppPage(id: string, callId: string) {
    const { t, app } = this.viewCall(id, callId)
    await this.refreshPacks(t.project)
    return this.deps.mcp.view(app.server, app.uri, t.project)
  }
  /** Calls whose view waits for the user already; a page may not pile up questions. */
  private asking = new Set<string>()
  /** The view of a tool uses its own server. The same approvals apply as for the agent. */
  async mcpAppCall(id: string, callId: string, method: 'tools/call' | 'resources/read', params: Record<string, unknown>): Promise<unknown> {
    const { t, app } = this.viewCall(id, callId)
    if (method !== 'tools/call' && method !== 'resources/read') throw new Error('Not supported.')
    await this.refreshPacks(t.project)
    if (method === 'tools/call') {
      const name = String(params.name), args = (params.arguments ?? {}) as Record<string, unknown>
      if (!(await this.deps.mcp.tools(app.server, t.project, 'app')).some((x) => x.name === name)) throw new Error(`"${app.server}" has no tool "${name}" for views.`)
      const signal = new AbortController().signal
      const hook = await this.hook(t, 'before_tool', { tool: 'mcp_call', args: { server: app.server, tool: name, arguments: args } }, signal)
      if (hook.decision === 'deny') throw new Error(`A hook blocked this: ${hook.reason || 'no reason given'}`)
      const home = this.servers(t.project).find((x) => x.name === app.server)?.home, key = `${home ? `${home}:` : ''}${app.server}/${name}`
      if (hook.decision === 'ask' || (t.approvalMode !== 'full' && !this.settings.mcpAllowed.includes(key) && !(await this.deps.mcp.free(app.server, name, t.project)))) {
        if (this.asking.has(callId)) throw new Error('Another request of this view waits for the user.')
        this.asking.add(callId)
        const { decision } = await this.request(t, signal, { tool: 'mcp_call', title: `The ${app.tool} view wants to use ${name} from ${app.server}`, detail: clip(JSON.stringify(args, null, 2), 6000), mcpTool: key }).finally(() => this.asking.delete(callId))
        if (decision === 'deny') throw new Error('The user denied this.')
        if (decision === 'always') { this.settings.mcpAllowed = [...this.settings.mcpAllowed, key]; this.deps.onSettings?.() }
      }
    }
    return this.deps.mcp.fromView(app.server, method, params, t.project)
  }

  private judgedSite = (t: Thread, origin: string) => this.judging(t) && !!this.topOf(t).judgedSites?.includes(origin)
  siteAccess(t: Thread, url: string, ownChrome: boolean, what: SiteAction): SiteRule {
    const { origin } = new URL(url), rule = /^https?:/.test(url) ? siteRule(this.settings.siteRules, url, what) : 'ask'
    if (rule === 'block') return 'block'
    if (this.asksAs(t) === 'full' || (what === 'browse' && [t, this.topOf(t)].some((x) => x.allowedOrigins.includes(siteKey(origin, ownChrome))))) return 'allow'
    if (what === 'browse' && !ownChrome && this.judgedSite(t, origin)) return 'allow'
    // General rules are about the built-in browser. In the user's own Chrome the agent has their logins, so it always asks.
    return ownChrome ? 'ask' : rule
  }

  /** Lets a further folder of a project be its main one. Threads that have begun go on where they are. */
  setMainFolder(from: string, to: string) {
    const s = this.settings, own = s.projects[from]
    if (!own?.folders?.includes(to)) throw new Error('That folder does not belong to the project.')
    if (s.projects[to] || s.recentWorkspaces.includes(to)) throw new Error('That folder is a project of its own. Remove it from the list first.')
    const { [from]: _, ...others } = s.projects, now = (p: string) => (p === from ? to : p)
    // Whether to trust what lies in the other folder is a question of its own.
    s.projects = { ...others, [to]: { ...own, name: own.name ?? path.basename(from), trust: undefined, folders: [from, ...own.folders.filter((f) => f !== to)] } }
    s.recentWorkspaces = s.recentWorkspaces.map(now)
    s.rules = s.rules.map((r) => (r.project ? { ...r, project: now(r.project) } : r))
    s.tasks = s.tasks.map((t) => ({ ...t, project: now(t.project), ...(t.projects && { projects: t.projects.map(now) }) }))
    for (const t of this.threads.values()) {
      if (t.project !== from) continue
      const main = t.main ?? from
      this.patch(t, t.messages.length || t.worktree ? { project: to, main: main === to ? undefined : main } : { project: to, workspace: to, main: undefined })
    }
    this.deps.onSettings?.()
  }

  /** A yes-or-no question from another part of the app, such as the browser, on behalf of a thread. */
  async confirm(id: string, title: string, detail: string, right?: Remember['right']): Promise<boolean> {
    const t = this.getThread(id)
    const run = this.runs.get(id)
    if (run) return this.askApproval(t, run, 'browser', title, detail, right && { right }, true).then(() => true, () => false)
    return (await this.request(t, new AbortController().signal, { tool: 'browser', title, detail })).decision !== 'deny'
  }

  private async askUser(t: Thread, run: Run, questions: AgentQuestion[]): Promise<string> {
    if (run.unattended) return '(nobody is here to answer; decide yourself and mention it in your summary)'
    const first = questions[0]!, plain = questions.length === 1 && !first.multiple, minutes = this.settings.questionMinutes
    const { decision, note } = await this.request(t, run.abort.signal, { tool: 'ask_user', title: first.question, detail: '', options: first.options, ...(!plain && { questions }), ...(minutes > 0 && { until: Date.now() + minutes * 60_000 }) })
    if (decision === 'late') return '(no answer in time; decide yourself and mention it in your summary)'
    return decision === 'deny' ? '(the user skipped the question; use your own judgement)' : note?.trim() || '(no answer)'
  }

  /** Like askUser, but tells a skipped question apart, for forms of MCP servers. */
  private async askField(t: Thread, run: Run, question: string, options: string[]): Promise<string | undefined> {
    if (run.unattended) return undefined
    const { decision, note } = await this.request(t, run.abort.signal, { tool: 'ask_user', title: question, detail: '', options })
    return decision === 'deny' ? undefined : note?.trim() ?? ''
  }

  private async askApproval(t: Thread, run: Run, tool: string, title: string, detail: string, remember?: Remember, always = false): Promise<boolean> {
    if (this.asksAs(t) === 'full' && !always) return true
    // A lasting yes or no to a website would say where a private chat has been.
    if (this.topOf(t).temporary && remember) remember = { ...remember, site: undefined, right: undefined }
    const hook = await this.hook(t, 'approval', { tool, title, detail, args: run.args }, run.abort.signal)
    if (hook.decision === 'deny') throw new ToolDenied(`A hook blocked this: ${hook.reason || 'no reason given'}`)
    if (hook.decision === 'allow') return true
    if (this.asksAs(t) === 'never') throw new ToolDenied(`This goes beyond what this thread may do ("${title}"), and it never asks. Find a way within the sandbox, or say in your summary what is missing.`)
    if (run.unattended) throw new ToolDenied(`This needs the user's approval ("${title}"), and this run is unattended, so it was denied. Continue without it and mention it in your summary.`)
    const { decision, note } = await this.request(t, run.abort.signal, { tool, title, detail, origin: remember?.origin, site: remember?.site ?? remember?.app, right: remember?.right, rule: remember?.rule, mcpTool: remember?.mcpTool, session: remember?.session?.label, grant: remember?.grant })
    ;(run.decisions ??= []).push({ what: title, about: detail.split('\n')[0]!.slice(0, 300), by: 'user', ok: decision !== 'deny' && decision !== 'block', why: run.doubt })
    run.doubt = undefined
    if (remember?.site && (decision === 'site' || decision === 'block')) {
      const { siteRules } = this.settings, host = remember.site, was = siteRules.sites.find((s) => s.host === host)
      this.settings.siteRules = { ...siteRules, sites: [...siteRules.sites.filter((s) => s !== was), { ...was, host, browse: decision === 'site' ? 'allow' : 'block' }] }
      this.deps.onSettings?.()
    }
    if (remember?.right && decision === 'site') {
      const { siteRules } = this.settings, { host, what } = remember.right, was = siteRules.sites.find((s) => s.host === host)
      this.settings.siteRules = { ...siteRules, sites: [...siteRules.sites.filter((s) => s !== was), { ...was, host, [what]: 'allow' }] }
      this.deps.onSettings?.()
    }
    if (remember?.app && (decision === 'site' || decision === 'block')) {
      const key = decision === 'site' ? 'desktopAllowed' : 'desktopBlocked'
      this.settings[key] = [...new Set([...this.settings[key], remember.app])]
      this.deps.onSettings?.()
    }
    if (decision === 'deny' || decision === 'block') {
      throw new ToolDenied(note?.trim()
        ? `The user denied this action and said: ${note.trim()}`
        : 'The user denied this action. Do not attempt it another way; continue without it or ask what they want.')
    }
    const top = this.topOf(t)
    if (decision === 'session' && remember?.session) this.patch(top, { allowedOrigins: [...top.allowedOrigins, remember.session.key] })
    if (decision !== 'always') return true
    if (remember?.grant) { this.patch(top, { grants: [...(top.grants ?? []), remember.grant] }); return false }
    if (remember?.origin) this.patch(t, { allowedOrigins: [...t.allowedOrigins, remember.origin] })
    if (remember?.rule) this.settings.rules = [...this.settings.rules, { action: 'allow', prefix: remember.rule, project: t.project }]
    if (remember?.mcpTool) this.settings.mcpAllowed = [...this.settings.mcpAllowed, remember.mcpTool]
    if (remember?.rule || remember?.mcpTool) this.deps.onSettings?.()
    return true
  }

  /** What was decided in the last days. It is kept with the messages, so it goes when a thread is deleted. */
  judged(days = 30): Judged {
    const since = Date.now() - days * 86_400_000, all = [...this.threads.values()].flatMap((t) => t.messages.filter((m) => m.role === 'tool' && m.createdAt > since).map((m) => ({ t, m })))
    const made = all.flatMap(({ t, m }) => (m.decisions ?? []).map((d) => ({ ...d, at: m.createdAt, threadId: t.id, title: t.title })))
    return { approved: all.filter(({ m }) => m.review).length, refused: made.filter((d) => d.by === 'model').length, asked: made.filter((d) => d.by === 'user').sort((x, y) => y.at - x.at) }
  }

  /** Shows a request to the user and waits for the answer. */
  private request(t: Thread, signal: AbortSignal, about: Omit<ApprovalRequest, 'id' | 'threadId'>): Promise<{ decision: ApprovalDecision | 'late'; note?: string }> {
    if (signal.aborted) return Promise.reject(signal.reason as Error)
    const id = randomUUID()
    const running = this.runs.has(t.id)
    if (running) this.status(t, 'approval', about.title)
    const request: ApprovalRequest = { id, threadId: t.id, ...about }
    this.emit({ type: 'approval', request })
    return new Promise((resolve, reject) => {
      const timer = about.until ? setTimeout(() => finish(() => resolve({ decision: 'late' })), about.until - Date.now()) : undefined
      const finish = (fn: () => void) => {
        clearTimeout(timer)
        this.approvals.delete(id)
        signal.removeEventListener('abort', onAbort)
        this.emit({ type: 'approval-resolved', id })
        if (running) this.status(t, 'tool', about.tool)
        fn()
      }
      const onAbort = () => finish(() => reject(signal.reason))
      signal.addEventListener('abort', onAbort, { once: true })
      this.approvals.set(id, { request, resolve: (decision, note) => finish(() => resolve({ decision, note })) })
    })
  }

  private async compact(t: Thread, run: Run, force: boolean, focus?: string) {
    const live = modelMessages(t)
    const window = await this.contextWindow(t)
    // Real usage covers everything up to the last reply; only newer messages need estimating.
    const lastReply = t.messages.findLastIndex((m) => m.role === 'assistant')
    const used = t.usage && lastReply >= t.compactedUpTo
      ? t.usage.promptTokens + t.usage.outputTokens + estimateTokens(t.messages.slice(lastReply + 1))
      : estimateTokens(live) + (t.systemPrompt?.light ? 2500 : 8000)
    if (!force && used < window * Math.min(95, Math.max(20, this.settings.compactAt)) / 100) return
    const cut = compactionCut(t.messages, t.compactedUpTo, force ? 0 : window * 0.2)
    if (cut <= t.compactedUpTo) return
    await this.tell(t, 'before_compact', { tokens: Math.round(used) })
    const ask: Message = { id: 'compact', role: 'user', text: (this.settings.compactPrompt.trim() || COMPACT_PROMPT) + (focus ? `\nThe user wants this kept in particular: ${focus}` : ''), createdAt: 0, synthetic: 'summary' }
    const head = t.summary ? 1 : 0
    const { message } = await this.modelTurn(t, run, [...live.slice(0, head + cut - t.compactedUpTo), ask])
    if (!message.text.trim()) throw new Error('Compaction failed: the model returned no summary.')
    this.patch(t, { summary: message.text, compactedUpTo: cut, usage: undefined, systemPrompt: undefined })
    await this.tell(t, 'after_compact', { summary: message.text })
  }
}

const UPDATED = `[${NAME} was updated since the last message. Its tools may have changed: what was said here about tools that are missing or broken, and ways around them, may be outdated. Go by the descriptions of the tools as they are now, and try them again.]`

function failGoal(): never {
  throw new Error('There is no goal to resume. Set one with /goal <what should be true when done>.')
}

/** Every tool call must have a result, or servers reject the whole history. */
export function closeOpenCalls(messages: Message[], text: string): Message[] {
  const answered = new Set(messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId))
  const added: Message[] = []
  for (let i = messages.length - 1; i >= 0; i--) {
    const open = messages[i]!.toolCalls?.filter((c) => !answered.has(c.id)) ?? []
    if (!open.length) continue
    let at = i + 1
    while (messages[at]?.role === 'tool') at++
    const results = open.map((c): Message => ({
      id: randomUUID(), createdAt: Date.now(), role: 'tool', toolCallId: c.id, toolName: c.name, text, isError: true,
    }))
    messages.splice(at, 0, ...results)
    added.push(...results)
  }
  return added
}
