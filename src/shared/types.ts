import type { AndroidHand, AndroidSettings, AndroidState } from './android'
import type { Download, Trial } from './models'
import type { LineCount } from './lines'
import type { Dot } from './dots'
import type { PageMeta } from './pages'
// Types shared by the core engine, main process and renderer. No runtime dependencies.

import type { OptionField, Options } from '../extension-api'
import type { HostInfo } from './api'

/** One model server or runtime the user has set up. */
export interface ProviderConfig {
  id: string
  name: string
  /** Id of the provider extension that handles it. */
  kind: string
  options: Options
  /** The computer it runs on, by its name for ssh. Its address holds there. */
  via?: string
  /** Goes along with every request, whichever extension handles it. */
  request?: { headers?: Record<string, string>; /** Prints the key; asked again every five minutes. */ keyCommand?: string; /** Added to the body of chat requests. */ body?: Record<string, unknown> }
}

export interface ExtensionInfo {
  id: string
  name: string
  description?: string
  version?: string
  options: OptionField[]
  source: 'builtin' | 'external'
  enabled: boolean
  path?: string
  error?: string
}

/** An extension that comes with Zeroth and gets its packages when the user wants it. */
export interface ShippedExtension { id: string; name: string; description?: string; size?: string; /** There is a build for this computer. */ runs: boolean }

/** How a model expresses points in an image: real pixels, or a 0-1000 grid. */
/** How a model says where in a picture something is. In a square of 1000 by 1000 both ways are the same. */
export type CoordinateSpace = 'pixel' | 'norm1000' | 'square'
/** `default` leaves it to the server, `none` asks for no thinking at all. Which ones a model knows differs. */
export type ReasoningEffort = 'default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface ModelInfo {
  id: string
  /** For people, where the id is hard to read. */
  name?: string
  /** Usable context for prompt + output. */
  contextWindow?: number
  vision?: boolean
  /** Takes sound or films as they are. */
  audio?: boolean
  video?: boolean
  tools?: boolean
  /** The amounts of thinking it knows, when the server tells. */
  efforts?: ReasoningEffort[]
  /** The server answers with this one, whatever model is asked for. */
  only?: boolean
  /** What to use until the user says otherwise, where the whole window would be too much for most computers. */
  usualContext?: number
  /** What the server uses when a request does not say. */
  sampling?: Sampling
}
/** How the next word is picked. What is not set is left to the server. */
export interface Sampling { temperature?: number; topP?: number; topK?: number; minP?: number; repeatPenalty?: number }
export interface ModelSettings extends Sampling { contextWindow?: number; /** Which tools are described in every request. */ tools?: 'light' | 'full'; /** How it points in pictures. */ points?: CoordinateSpace; /** The largest pictures it gets to point into. */ pictureWidth?: number; pictureHeight?: number; /** The amounts of thinking to offer for it. */ efforts?: ReasoningEffort[]; /** Guesses ahead with this model of the same server, or from the 'text' so far. */ draft?: string }

export interface ModelRef { providerId: string; model: string }

/** A picture, or a recording or film for models that take those. */
export interface ImageData { mime: string; base64: string; name?: string; /** What it shows, from the top left, when the rest is only there to make it a square for the model. */ part?: { width: number; height: number; side: number } }
export interface ToolCall { id: string; name: string; args: Record<string, unknown>; parseError?: string; /** Came through use_tool, see tools/light.ts. */ via?: true }

export type Role = 'user' | 'assistant' | 'tool'
/** A step that the model or the user decided about. */
export interface Decision { what: string; /** The command, address or file. */ about: string; by: 'model' | 'user'; ok: boolean; /** Why the model did not decide for it. */ why?: string }
export type Answer = Pick<Message, 'text' | 'reasoning' | 'thought' | 'createdAt'>
/** Instructions and sampling under one name. */
export interface Preset extends Sampling { name: string; instructions?: string }
export interface Message {
  id: string
  role: Role
  text: string
  createdAt: number
  reasoning?: string
  /** Milliseconds of thinking. */
  thought?: number
  /** Every answer to the same message, when it was asked for again, and which one stands here. */
  answers?: Answer[]
  answer?: number
  images?: ImageData[]
  toolCalls?: ToolCall[]
  toolCallId?: string
  toolName?: string
  isError?: boolean
  /** Written by the harness rather than typed by the user. */
  synthetic?: 'goal' | 'image' | 'summary' | 'repair' | 'plan' | 'hook' | 'moved' | 'subagent' | 'command' | 'wake' | 'thread'
  /** The thread whose agent wrote this. Such words are never the user's, and allow nothing. */
  from?: Sender
  /** Extra text for the model that belongs to this message, such as the instructions of a skill. */
  context?: string
  /** Where files that were too long for the message lie. */
  kept?: string
  /** Names of text files sent along; their contents are in `context`. */
  attached?: string[]
  /** How the files were before the work on this message, as a git tree. */
  tree?: string
  /** Why this action went ahead without asking the user. */
  review?: string
  /** What was not simply let through on the way. Not shown to the model. */
  decisions?: Decision[]
  /** The MCP tool comes with a view of its own. Not shown to the model. */
  app?: McpAppView
  /** What a written file gained and lost. Not shown to the model. */
  lines?: LineCount
}
/** What "Approve for me" did lately, over all threads. */
export interface Judged { approved: number; refused: number; asked: (Decision & { at: number; threadId: string; title: string })[] }
export interface McpAppView { server: string; tool: string; uri: string; result: Record<string, unknown> }
/** Hosts that a view may reach, as its server declares them. */
export interface PageHosts { connect: string[]; resource: string[]; frame: string[] }

/**
 * read-only: nothing is modified.  ask: every write or command asks.
 * auto: workspace edits and sandboxed commands run; anything beyond asks.  full: never asks.
 * review: like auto, but the model first judges what would be asked, and only doubtful actions reach the user.
 */
/** `never` works like auto and refuses whatever would ask. */
export type ApprovalMode = 'read-only' | 'ask' | 'auto' | 'review' | 'never' | 'full'

/** What the agent may do in a place: a path, or a name anywhere in the project. */
export interface FileRule { path: string; access: 'write' | 'read' | 'none' }
/** What commands in the sandbox reach: nothing, listed hosts, others after a question, or everything. */
export type NetMode = 'none' | 'listed' | 'ask' | 'all'
/** Permissions under a name of the user's. */
export interface Profile { id: string; name: string; mode: ApprovalMode; files: FileRule[]; net: NetMode; hosts: string[] }
/** Something beyond the project that the user allowed a thread. */
export interface Grant { kind: 'folder' | 'site'; value: string; write?: boolean }

export interface PlanStep { step: string; status: 'pending' | 'in_progress' | 'completed' }

export type GoalStatus = 'active' | 'paused' | 'met' | 'exhausted'
export interface Goal {
  condition: string
  status: GoalStatus
  /** Continuations used so far, against maxTurns. */
  turns: number
  maxTurns: number
  /** Tokens the model wrote and time it worked since the goal was set, with their limits. */
  tokens?: number
  maxTokens?: number
  ms?: number
  maxMinutes?: number
  lastReason?: string
  /** Since when it is active, and for how many milliseconds it was before that. Unlike `ms`, this counts everything, also waiting. */
  since?: number
  active?: number
}

/** Proposed in plan mode and approved, commented on or replaced by the user. */
export interface PlanDoc { text: string; status: 'waiting' | 'approved' }

/** A problem reported by /review, shown at its line in the review pane. */
export interface Finding { id: string; file: string; line: number; severity: 'high' | 'medium' | 'low'; text: string }

export interface RecipeField { key: string; label?: string; default?: string; options?: string[] }
export interface SkillInfo { name: string; description: string; source: 'builtin' | 'personal' | 'project'; /** A workflow: started by the user only. */ workflow?: boolean; /** What a recipe asks for before it starts: the words like $TOPIC in its text. */ fields?: RecipeField[]; title?: string; /** A first message to try. */ prompt?: string; /** Files it is meant for. */ paths?: string; /** MCP servers it needs. */ needs?: { name: string; url?: string; command?: string; note?: string }[]; /** The plugin it belongs to. */ plugin?: string }
/** A prompt that an MCP server offers. */
export interface ServerPrompt { server: string; name: string; description: string; args: { name: string; description?: string; required?: boolean }[] }

/** What the user looks at in an editor. Paths are whole. */
export interface EditorContext { file?: string; open: string[]; selection?: { from: number; to: number; text: string } }
/** An editor with the Zeroth extension, on this computer. */
export interface EditorInfo { id: string; name: string; folders: string[]; context?: EditorContext }

export type DeepLink = { type: 'settings'; page?: string } | { type: 'place'; place: 'scheduled' | 'pulls' | 'help' } | { type: 'connect'; host: string } | { type: 'thread'; id: string } | { type: 'new'; project?: string; prompt?: string }

export interface McpServer {
  name: string
  enabled: boolean
  type: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  /** Tools the agent does not get. */
  disabledTools?: string[]
  /** When set, only these. */
  enabledTools?: string[]
  /** Folder a command starts in. */
  cwd?: string
  /** Variables of this computer that a command gets besides the harmless usual ones. */
  passEnv?: string[]
  /** Headers whose value is in a variable: name of the header, name of the variable. */
  envHeaders?: Record<string, string>
  /** Seconds. */
  startupTimeout?: number
  toolTimeout?: number
  /** Characters of a result that the model gets. */
  outputLimit?: number
  /** `read`: tools that say they only read run without asking. Never taken from a repository or plugin. */
  approval?: 'ask' | 'read' | 'always'
  toolApproval?: Record<string, 'ask' | 'always'>
  /** For servers that do not register programs by themselves. */
  oauth?: { clientId?: string; clientSecret?: string; scopes?: string; port?: number }
  /** Set for servers from a repository or plugin: the folder they belong to and run in. */
  home?: string
}
export interface McpStatus { name: string; tools: string[]; /** Those that say they only read. */ reading?: string[]; error?: string; signIn?: boolean; signedIn?: boolean; /** Milliseconds to connect, and tokens its tool list takes. */ startup?: number; tokens?: number }

export type HookEvent = 'thread_start' | 'user_message' | 'before_tool' | 'after_tool' | 'approval' | 'before_compact' | 'after_compact' | 'subagent_start' | 'subagent_end' | 'run_end' | 'thread_end' | 'before_model' | 'after_model' | 'interrupt'
/** A program of the user's that runs at certain moments. It gets JSON on stdin and may print JSON. */
export interface Hook { event: HookEvent; enabled: boolean; command: string; /** Used instead of it on Windows. */ windows?: string; /** Asks a tool of an MCP server instead of running a command. */ mcp?: { server: string; tool: string; input?: Record<string, unknown> }; /** Nobody waits for it, and what it prints counts for nothing. */ async?: boolean; /** Regular expression over tool names; for the start of a thread in the format of others, over how it starts. */ tools?: string; /** Regular expression over the arguments of the tool, or over the text. */ matches?: string; /** Seconds. */ timeout?: number; /** The event as Claude Code and Codex name it, for hooks that speak their JSON. */ foreign?: string; /** Set for hooks from a repository or plugin. */ home?: string }

/** What a repository or plugin would run, shown before the user trusts it. */
export interface PackInfo { hash: string; trusted: boolean; servers: string[]; hooks: string[]; /** Kept running while it is on. */ processes?: string[]; error?: string }
export interface ProcessInfo { name: string; running: boolean; code?: number; log: string }
export interface PluginInfo { author?: string; about?: string; category?: string; home?: string; /** First messages to try. */ prompts?: string[]; /** Pictures as data addresses. */ icon?: string; pictures?: string[]; details?: { name: string; description: string }[]; /** Where it came from. */ source?: string; list?: string; processes?: ProcessInfo[]; id: string; name: string; description?: string; version?: string; skills: string[]; agents: string[]; contents?: PackInfo; hash: string; enabled: boolean; /** Enabled once, but its programs are different now. */ changed: boolean; error?: string; /** Something in it that is not used. */ note?: string }
export interface CatalogueEntry { /** A single skill instead of a plugin. */ skill?: boolean; name: string; title: string; description?: string; category?: string; /** Why it cannot be installed. */ problem?: string }
export interface Catalogue { source: string; name: string; plugins: CatalogueEntry[] }

/** Another version was put in the place of the one that runs. */
export interface InstalledInfo { version?: string; /** Restarts by itself once all is done. */ waiting: boolean; threads: number; /** What they are called. */ names?: string[]; programs: number }
export interface UpdateInfo { current: string; /** A newer one. */ version?: string; notes?: string; size?: number; /** There is a package for this computer. */ available: boolean }
export interface ProjectEnvironment extends ContainerChoice { name: string; setup?: string; vars?: Record<string, string> }
export interface ContainerChoice {
  /** Name of an image; commands of the agent run in a container of it. */
  container?: string
  /** One container for all commands and terminals, which keeps what is installed in it, instead of a new one each time. */
  containerKeeps?: boolean
  containerOffline?: boolean
  /** Runs once in a new lasting container. */
  containerSetup?: string
}
/** A model server on this computer that is not in the settings yet. */
export interface FoundServer { kind: string; name: string; address: string; models?: number; needsKey?: boolean; via?: string }
/** The lasting container of a folder. */
export interface ContainerInfo { /** What makes containers here, if anything does. */ program?: 'podman' | 'docker'; state: 'none' | 'making' | 'running' | 'stopped'; image?: string; /** What is going on, or what went wrong. */ note?: string; /** That something listens on there. */ ports?: number[] }
/** The SearXNG server that Zeroth runs. */
export type SearchServer = Pick<ContainerInfo, 'program' | 'state' | 'note'>
export interface ProjectSettings extends ContainerChoice { /** Not used in this project, though they are on. */ pluginsOff?: string[]; skillsOff?: string[]; /** Whether skills, agents, instructions and settings that come with the project are used. */ trust?: 'yes' | 'no'; /** Shown instead of the folder's name. */ name?: string; pinned?: boolean; /** Its cookies and sign-ins in the built-in browser are apart from those of the others. */ ownBrowser?: boolean; /** More folders the agent may work in, besides the project itself. */ folders?: string[]; /** Runs once in every new separate copy. */ setup?: string; /** Command that opens files, instead of the general one. */ editor?: string; /** Commands of the agent get these variables. */ vars?: Record<string, string>; /** Other sets of setup, variables and container, and which one is used. */ environments?: ProjectEnvironment[]; environment?: string; actions: ProjectAction[]; /** For new threads there, instead of the general ones. */ approvalMode?: ApprovalMode; /** One of the user's profiles instead of a mode. */ profile?: string; model?: ModelRef; effort?: ReasoningEffort; verbosity?: Settings['verbosity'] }
/** Per day, as YYYY-MM-DD. */
export interface Statistics { days: Record<string, { read: number; written: number; runs: number; ms: number }>; longest?: { title: string; ms: number; at: number } }

export interface CodeServer { name: string; languages: string; installed: boolean }
export interface ProjectAction { name: string; command: string; icon?: string }

export interface ScheduledTask {
  id: string
  name: string
  prompt: string
  /** Five cron fields, or a calendar rule (RRULE). */
  cron: string
  enabled: boolean
  project: string
  /** More projects; each gets a thread of its own. */
  projects?: string[]
  /** Continue this thread; otherwise every run gets a new one. */
  threadId?: string
  worktree?: boolean
  approvalMode: ApprovalMode
  model?: ModelRef
  lastRun?: number
  lastThread?: string
  /** All threads of the last run, when there were several projects. */
  lastThreads?: string[]
  effort?: ReasoningEffort
  /** Starts when something happens, looked for at the times of `cron`: a new issue with a label, a comment with a word, or a changed file. */
  event?: { kind: 'issue' | 'comment' | 'file'; of: string }
  /** How far events were looked at. */
  seen?: { at: number; ids: string[] }
  runs?: { threadId: string; at: number }[]
}

export interface TerminalInfo { id: string; threadId: string; name: string; command?: string; agent: boolean; sandboxed: boolean; /** In the container of the project. */ inside?: boolean; exitCode?: number }

export type ReviewScope = 'all' | 'unstaged' | 'staged' | 'branch' | 'turn'

export interface Worktree {
  /** Checkout folder of this thread. */
  root: string
  /** The user's own checkout. */
  repo: string
  /** The setup script of the project belongs to it, so it runs again when the copy comes back. */
  setup?: boolean
  /** Commit it started from. */
  base: string
  /** Its files at the start, when uncommitted changes were copied along. */
  start?: string
  /** Commit holding the contents while the folder is removed (archived threads). */
  saved?: string
}

/** Lets matching commands run outside the sandbox without asking, or blocks them. */
export interface CommandRule { action: 'allow' | 'ask' | 'deny'; /** Words at the start; push|pull stands for either. */ prefix: string[]; project?: string; /** Told to the agent, or shown with the question. */ reason?: string }

/** Something learned in an earlier thread. Without a project it holds everywhere. */
/** `image` is a data URL. A sheet has a row for each of resting, working, asking, done and failed, and `frames` pictures in each. */
export interface OwnPet { id: string; name: string; image: string; rows: number; frames: number }
export interface Memory { id: string; text: string; project?: string; threadId?: string; at: number; /** Last given to a thread. */ used?: number }
/** A window that was in front of the user. */
export interface HistoryEntry { id: number; app: string; title: string; from: number; to: number; picture?: boolean }
export type ForgetHistory = { id: number } | { day: string } | { last: number } | { app: string } | 'all'
/** What the agent last saw of the desktop. */
export interface DesktopView { image?: ImageData; note: string; /** Where it clicked last, in parts of the picture. */ at?: { x: number; y: number }; held: boolean }
export type ImportSource = 'Claude Code' | 'Codex' | 'Cursor' | 'Claude Cowork' | 'Gemini CLI' | 'Antigravity'
/** Something of another agent that could be used here. */
export interface ImportItem { id: string; source: ImportSource; kind: 'instructions' | 'skill' | 'command' | 'agent' | 'mcp' | 'hook' | 'project' | 'memory' | 'thread' | 'plugin' | 'setting'; name: string; detail?: string; /** Taken over before. */ taken?: boolean }
/** A message the user may want to send, offered as a button. */
export interface Suggestion { label: string; text: string; /** Opens this thread instead. */ threadId?: string }

/** `task` began this thread; the sender of an `ask` gets what is said at the end of the turn; a `note` wakes nobody. */
export interface Sender { id: string; title: string; kind: 'task' | 'ask' | 'note' | 'answer'; /** Names the question, when it gets what is said at the end of the turn. */ wants?: string }
export interface TextFile { name: string; text: string; /** It stands for this thread, to which the agent may then write. */ thread?: string; /** The name is a file of the project, perhaps with lines. */ source?: boolean }
export interface QueuedMessage { id: string; text: string; images?: ImageData[]; files?: TextFile[]; /** Not the user's words. */ wake?: boolean }

export interface Thread {
  id: string
  title: string
  /** Folder the user picked; threads are grouped by it. */
  project: string
  /** Folder the agent works in: the project itself, or the thread's worktree. */
  workspace: string
  /** The main folder of the project when the thread began, if that is another one now. It goes on working there. */
  main?: string
  /** A chat without a project; it has an empty folder of its own. */
  loose?: boolean
  worktree?: Worktree
  pinned?: boolean
  archived?: boolean
  unread?: boolean
  /** Files as they were when the last user message was sent. */
  turnTree?: string
  /** The same for the further folders of the project that are repositories of their own. */
  turnTrees?: Record<string, string>
  /** Notes from earlier threads are neither used nor made here. */
  /** Neither, or only one of using and making notes. */
  memories?: 'off' | 'use' | 'make'
  /** When notes were last made from this thread. */
  remembered?: number
  /** Messages to send once the current run ends. */
  queued: QueuedMessage[]
  /** Messages the run under way reads after its current step. */
  coming?: QueuedMessage[]
  createdAt: number
  updatedAt: number
  model?: ModelRef
  approvalMode: ApprovalMode
  effort: ReasoningEffort
  messages: Message[]
  /** Messages before this index are replaced by `summary` in model context, but stay visible. */
  compactedUpTo: number
  summary?: string
  plan: PlanStep[]
  planning?: boolean
  planDoc?: PlanDoc
  findings?: Finding[]
  goal?: Goal
  /** Set on subagents: the thread and tool call that started them. */
  parentId?: string
  /** A conversation beside the main one, which it does not interrupt. Belongs to `parentId`. */
  side?: boolean
  /** How to begin once the first message is sent. */
  start?: ThreadStart
  /** Whether agents of other threads may write here. Without it they may, since sending is asked about already. */
  inbox?: 'ask' | 'never'
  /** Threads that wait for what is said at the end of this turn, and those this one waits for. */
  owes?: { to: string; question: string; /** Nobody watched the one that asked. */ unattended?: boolean }[]
  waitsFor?: string[]
  /** Words of other threads that came during a run and are not in the messages yet. */
  arrived?: Message[]
  /** Messages between threads that led here since the user last wrote. */
  chatter?: number
  /** The thread whose agent began this one. What the user said there counts when actions are judged here. */
  startedBy?: string
  /** A private chat: never written to disk, and gone when Zeroth ends. Always `webOnly` as well. */
  temporary?: boolean
  /** Has the web and a folder of its own, and nothing else of this computer. Holds from the start to the end. */
  webOnly?: boolean
  /** Not even the web: the model only talks. Always `webOnly` as well, so that all its limits hold here too. */
  noTools?: boolean
  /** The conversation of an assistant that stays. */
  lasting?: boolean
  /** Holds only a review of another thread. */
  apart?: boolean
  parentCall?: string
  role?: string
  /** Part of a workflow that this subagent belongs to. */
  phase?: string
  /** What the main agent and its subagents told each other. */
  board?: BoardPost[]
  allowedOrigins: string[]
  /** Sites that the model allowed for this thread. They count only while it decides. */
  judgedSites?: string[]
  /** Id of a profile, on top of the approval mode. */
  profile?: string
  grants?: Grant[]
  /** The git branch at the last run. */
  branch?: string
  /** The name of a preset from the settings. */
  preset?: string
  /** Goes on by itself until nothing is left to do; as in the settings when empty. */
  persistent?: boolean
  /** The pull request that it works on. */
  pull?: number
  /** Failed checks and new comments there are passed on to the agent: what it knows of already, and how often in a row it was told. */
  follow?: { told: string[]; rounds: number; at?: number }
  /** The session of an agent of others that works here, and the last message it knows. */
  agent?: { provider: string; session: string; at: string }
  usage?: { promptTokens: number; outputTokens: number; /** How much fits, as told by an agent of others. */ window?: number; /** Part of the prompt that the server still knew. */ cached?: number; /** Tokens written per second. */ speed?: number }
  /** Milliseconds of the last run. */
  took?: number
  /** Where things stand, written once it was quiet. Holds while the message `after` is the last one. */
  recap?: { text: string; after: string; at: number }
  /** The version of the app that last worked on it. */
  version?: string
  /** Kept byte-identical while valid so the server's prompt cache is reused. */
  systemPrompt?: { key: string; text: string; /** Instruction files that went into it. */ files?: string[]; /** Goes with the short list of tools. */ light?: boolean; sizes?: PromptSizes }
}
/** Characters of the system prompt that describe skills, agents and servers, and that are the user's own instructions. */
export interface PromptSizes { offers: number; yours: number }
export type ContextKind = 'own' | 'tools' | 'offers' | 'yours' | 'summary' | 'messages' | 'answers' | 'thinking' | 'notes' | 'files' | 'commands' | 'web' | 'pictures' | 'other'
/** What the context of a thread holds. The total comes from the server once it has answered (`counted`); the parts are estimates that add up to it. */
export interface ContextUse { total: number; counted: boolean; parts: { kind: ContextKind; tokens: number }[]; /** The largest messages. */ largest: { id: string; tokens: number }[] }
export interface BoardPost { n: number; from: string; to?: string; text: string; at: number }
/** A separate copy to work in, and what it starts from. */
export interface ThreadStart { worktree?: boolean; base?: string; withChanges?: boolean }
export type ThreadMeta = Pick<Thread, 'pull' | 'branch' | 'id' | 'title' | 'project' | 'createdAt' | 'updatedAt' | 'side' | 'temporary' | 'webOnly' | 'noTools' | 'inbox' | 'waitsFor' | 'lasting' | 'pinned' | 'archived' | 'unread' | 'parentId' | 'parentCall' | 'loose' | 'role' | 'phase'> & { worktree: boolean; following?: boolean; /** Nothing was said yet. */ empty?: boolean }

/** What would be gone with the folder of a project. */
export interface FolderLoss {
  /** Why it must not be deleted. */
  refused?: string
  files: number; bytes: number; /** Counting took too long, so there is more. */ more?: boolean
  /** Git repositories below it. */
  repos: number
  /** Work that may be saved nowhere else, `unknown` when git could not tell. `commits` are those on no remote. */
  git?: { changes: number; commits: number; stashes: number; remote: boolean } | 'unknown'
}

export type FontStyle = 'medium' | 'bold' | 'italic'
export interface Colours { accent?: string; background?: string; text?: string; contrast?: number }

export type StatusItem = 'project' | 'branch' | 'changes' | 'model' | 'effort' | 'mode' | 'context' | 'tokens' | 'speed' | 'cache' | 'time' | 'goal' | 'plan'
/** What the status line shows of a project, and what the user's own command wrote. */
export interface StatusInfo { branch?: string; files?: number; plus?: number; minus?: number; text?: string }

export type SidebarEntry = 'plugins' | 'scheduled' | 'pulls' | 'library' | 'dots' | 'space' | 'sites' | 'security' | 'models'
/** A file that an agent made. */
export interface MadeThing { threadId: string; title: string; project: string; path: string; at: number }
export interface Settings {
  providers: ProviderConfig[]
  rules: CommandRule[]
  /** External extensions the user trusts. Takes effect at the next start. */
  enabledExtensions: string[]
  defaultModel?: ModelRef
  defaultApprovalMode: ApprovalMode
  defaultEffort: ReasoningEffort
  coordinateSpace: CoordinateSpace
  /** The most a thread may hold, below what the server offers. 0 leaves it to the server. */
  contextLimit: number
  /** By server and model, as in "p1/qwen4". */
  modelSettings: Record<string, ModelSettings>
  /** `light`: whether only the basic tools are described at first. `off`: groups of tools that no agent gets. */
  tools: { light: 'auto' | 'always' | 'never'; off: string[] }
  requestTimeoutSec: number
  goalMaxTurns: number
  recentWorkspaces: string[]
  /** What the sidebar shows. Entries that are hidden stay under "More". */
  sidebar: { /** Groups of threads that the user made. */ sections: { id: string; name: string; threads: string[] }[]; /** With projects shown, the list below also has their threads. */ recents: 'all' | 'chats'; hide: SidebarEntry[]; order: SidebarEntry[]; /** Threads under their projects, or all in one list. */ group: 'project' | 'none'; sort: 'updated' | 'created' | 'name' }
  /** The user's own instructions, added to every thread. */
  instructions: string
  /** Further names of instruction files, used where there is no AGENTS.md, and how many characters all of them may have. */
  instructionNames: string[]
  instructionLimit: number
  /** Condensing of earlier messages: at how much of the context in percent, and with which prompt; the usual one when empty. */
  compactAt: number
  compactPrompt: string
  mcpServers: McpServer[]
  /** "server/tool" names that run without asking. */
  mcpAllowed: string[]
  hooks: Hook[]
  presets: Preset[]
  /** Language servers that the agent and the editor ask about code; `off` names those not to use. */
  codeServers: { on: boolean; off: string[] }
  projects: Record<string, ProjectSettings>
  /** Project folder to the hash of the MCP servers and hooks the user trusted there. */
  trusted: Record<string, string>
  /** Plugin folder name to the hash of what the user enabled. */
  plugins: Record<string, string>
  tasks: ScheduledTask[]
  /** Folders and repositories with lists of plugins. */
  catalogues: string[]
  /** Names of skills and workflows that are switched off. */
  skillsOff: string[]
  /** Model for subagents and reviews; the thread's own model when unset. */
  subagentModel?: ModelRef
  theme: 'dark' | 'light' | 'system'
  /** Own colour, fonts and text size; the defaults when empty. */
  appearance: {
    accent?: string; background?: string; text?: string; /** 0 to 100; 50 when empty. */ contrast?: number
    font?: string; codeFont?: string; size?: number; width?: 'wide' | 'full'
    /** Font of conversations and documents; that of the interface when empty. */ contentFont?: string
    fontStyle?: FontStyle; contentStyle?: FontStyle; codeStyle?: FontStyle
    /** Pixels, for menus and controls, and for code. */ uiSize?: number; codeSize?: number
    /** Fonts of their own for the light and the dark mode, while those are separate. */ fonts?: Partial<Record<'light' | 'dark', { font?: string; contentFont?: string; codeFont?: string }>>
    /** High contrast; as the system has it when empty. */ high?: 'on' | 'off'
    /** Less movement; as the system has it when empty. */ motion?: 'on' | 'off'
    /** Colours of their own for the light and the dark mode, instead of the ones above. */ separate?: boolean; light?: Colours; dark?: Colours
    /** Curly quotes and long dashes while typing. */ smart?: boolean
    /** Hides keys, passwords, addresses and phone numbers that show up in threads. */ streamer?: boolean
    /** How changed lines are marked: by colour, or with + and - as well. */ markers?: 'signs'
    /** A hand over everything that can be clicked. */ pointers?: boolean
    /** Underlines misspelled words in the message box. The word lists come from Google. */ spell?: boolean
    /** How much of the agent's steps is shown without a click; folded when empty. */
    detail?: 'open' | 'full'
    /** What is shown of the model's thinking; folded when empty. */
    thinking?: 'open' | 'none'
    /** Has screen readers read out whole answers, not only that there is one. */
    announce?: boolean
  }
  /** The key that sends a message, and what a message does while the agent works. */
  sendWith: 'enter' | 'lines' | 'mod'
  followUp: 'steer' | 'queue'
  /** Volume from 1 to 100; 0 is off. */
  sounds: number
  /** Notes from earlier threads: whether new threads get them, and whether they are made. */
  memories: { use: boolean; create: boolean; /** Minutes of quiet before a thread is looked at. */ idle: number; /** Older threads are left alone. */ days: number; /** Months after which a note that was never given is deleted; 0 for never. */ forget: number; /** Merges notes that say the same, once a week. */ tidy: boolean; /** Writes the notes, instead of the model of the thread. */ model?: ModelRef; /** Also from threads in which outside tools or the web were used. */ tools: boolean }
  /** Suggested messages for an empty thread, and after each run, which takes the model a moment. */
  suggestions: { start: boolean; followUp: boolean }
  /** Sums up a thread after some quiet minutes, for the user who comes back to it. */
  recap: { on: boolean; minutes: number }
  git: {
    /** For reviews: the user's own rules, and another model. */ reviewRules: string; reviewModel?: ModelRef
    branchPrefix: string; commitRules: string; pullRules: string; forcePush: boolean
    mergeMethod: 'merge' | 'squash' | 'rebase'
    /** New pull requests start as drafts. */ draft: boolean; /** Threads are archived once theirs is merged. */ archiveMerged: boolean
    /** A review goes into the thread, or into one of its own. */ review: 'here' | 'apart'
  }
  /** Separate copies: their folder (inside the data folder when empty), whether the remote is asked for newer commits first,
      whether old ones are put away by themselves, and whether deleting one asks. */
  copies: { folder: string; fetch: boolean; tidy: boolean; confirm: boolean }
  /** What the window shows at the start. */
  startScreen: 'last' | 'new'
  /** The first steps were taken or skipped. */
  welcomed: boolean
  /** Where terminals open. */
  terminals: 'side' | 'bottom'
  /** Opens the side panel over the whole width. */
  fullView: boolean
  /** Folder for the files of chats without a project; inside the data folder when empty. */
  chatsFolder: string
  /** Where projects are made that begin with only a name; a usual place when empty. */
  projectsFolder: string
  /** Where a click on a file in a thread leads. */
  openFiles: 'here' | 'editor' | 'system'
  /** Days without anything new after which a thread goes to the archive; 0 is never. */
  archiveAfter: number
  /** Packs the files of threads that have been quiet for a month. */
  compressHistory: boolean
  /** Reasoning efforts offered at the message box. */
  efforts: ReasoningEffort[]
  /** Goes on by itself while the plan has open steps. */
  persistent: boolean
  /** Agents can write to other threads of their project. */
  threadMessages: boolean
  /** Tells a model that repeats itself, and ends the run when that does not help. */
  stopCircles: boolean
  /** How often a request is sent again when the model server does not answer. */
  retries: number
  /** Minutes until the agent stops waiting for an answer to its question; 0 waits for ever. */
  questionMinutes: number
  /** Shows documents made in a run by themselves. */
  openMade: boolean
  profiles: Profile[]
  /** The one that new threads start with, instead of `defaultApprovalMode`. */
  defaultProfile?: string
  fileRules: FileRule[]
  /** What commands in the sandbox reach on the network. Hosts are in commandHosts, where a leading ! closes one. */
  commandNet: NetMode
  /** Further ports besides 80 and 443. */
  commandPorts: number[]
  /** On Windows: limits where commands write, instead of asking about each. */
  windowsSandbox: boolean
  commandEnv: { pass: 'safe' | 'all' | 'none'; keep: string[]; drop: string[]; set: Record<string, string> }
  /** Permissions that are not offered. */
  modesOff: ApprovalMode[]
  /** For "approve for me": own rules, the most risk it may allow, and after how many refusals the user is asked directly. */
  reviewer: { policy: string; risk: 'low' | 'medium'; limit: number }
  /** Only reading the project: no commands that write, no network, no browser, no servers, no desktop, no phones. */
  lockdown: boolean
  /** New folders are used without the question whether they can be trusted. */
  trustNew: boolean
  /** Where new versions are published; nothing is looked for while it is empty. */
  updates: { url: string }
  /** Sends what runs took to a collector (OTLP over http) of the user's own. */
  telemetry: { url: string; content: boolean }
  /** File with further certificates, and a proxy for model servers and other requests of the app. */
  certificates: string
  proxy: string
  /** Offers the permission "Full access" in threads. */
  fullAccess: boolean
  /** One switch for all plugins. */
  pluginsOn: boolean
  /** Commands find the Node.js and Python that Zeroth fetched. */
  helpers: boolean
  showContext: boolean
  /** The line under the message box: what it shows, in this order, or a command that gets the facts as JSON and prints the line. */
  statusLine: { on: boolean; items: StatusItem[]; command: string }
  /** Colours code and Markdown in the message box. */
  formatted: boolean
  confetti: boolean
  notifyAbout: { approvals: boolean; questions: boolean }
  /** Which set of tones, see sounds.ts. */
  sound: string
  voice: {
    /** Device ID; the one of the system when empty. */ microphone: string
    /** Starts a spoken conversation from any program. */ hotkey: string
    /** Shows the words while they are spoken. */ live: boolean
    /** Turns other programs down while recording. */ lower: boolean
    /** Names and terms that the speech server should know. */ words: string[]
    /** Keeps the last 20 recordings. */ keep: boolean
    /** Speaking over a reply ends it. */ interrupt: boolean
    /** "Yes" and "no" answer questions about permissions. */ approve: boolean
    /** Shows the words of a conversation. */ captions: boolean
    /** Of the voice; 1 is usual. */ speed: number
  }
  /** How long answers are. */
  verbosity: '' | 'low' | 'high'
  /** How the agent talks; empty is the model's own way. */
  style: { tone: string; warmth: '' | 'more' | 'less'; enthusiasm: '' | 'more' | 'less'; emoji: '' | 'more' | 'less'; lists: '' | 'more' | 'less'; /** A description of the user's own way of writing. */ writing: string; useWriting: boolean }
  /** Reads replies out in a spoken conversation. Without an address the system's own voices are used. */
  voiceServer: { url: string; model?: string; voice?: string }
  /** Shows an icon in the tray, and keeps running when the window is closed. */
  keepRunning: boolean
  /** The user was told where the window went. */
  trayTold: boolean
  /** Everything, or without what is only for work on code. */
  layout: 'full' | 'simple'
  /** Notes of which windows the user had in front. Off unless switched on. */
  history: { on: boolean; days: number; exclude: string[]; /** Small pictures of the windows. */ pictures: boolean; /** The model sums up each day once it is over. */ sumUp: boolean }
  /** Language of the interface; empty is that of the system. */
  language: string
  /** Takes over new skills, commands, roles, notes and threads of these at every start. */
  importFrom: ImportSource[]
  /** Kinds that do not come over by themselves, by program. */
  importNot: Partial<Record<ImportSource, ImportItem['kind'][]>>
  /** Shortcuts that work in every program; empty is none. */
  quickKey: string
  /** Takes the text selected in any program into the quick chat. */
  selectKey: string
  appshotKey: string
  /** A companion on the desktop. */
  pet: '' | 'kestrel' | 'cat' | 'ghost' | 'fox' | 'frog' | 'robot' | `own:${string}`
  /** Companions of the user's own. */
  pets: OwnPet[]
  /** Photos of the user for pictures that show them, as data URLs. They go to the picture server and nowhere else. */
  photos: { name: string; image: string }[]
  petSize: number
  /** Where the quick chat was left. */
  quickAt?: { x: number; y: number }
  /** For the card with statistics. */
  profile: { name: string; about: string; picture: string }
  /** Program for new terminals; the system's own when empty. */
  terminalShell: string
  /** Lines of a command's output shown without a click. */
  outputLines: number
  /** Programs on the desktop that the agent may use without asking. */
  desktopAllowed: string[]
  /** Programs no agent may use. */
  desktopBlocked: string[]
  /** What the agent may do in the browser: in general, and on some sites. */
  siteRules: { defaults: Record<SiteAction, SiteRule>; sites: SiteRules[] }
  browser: BrowserSettings
  /** Hosts that sandboxed commands may reach. */
  commandHosts: string[]
  /** Separate copies kept on disk at once. */
  maxCopies: number
  /** Command that opens a file, with {file} and {line}. */
  editor: string
  /** Changed keyboard shortcuts, by action. */
  shortcuts: Record<string, string>
  /** A server that makes pictures. Without an address the agent has no such tool. */
  imageServer: { url: string; api: 'openai' | 'a1111'; model?: string }
  /** Lets the agent see the desktop and use programs on it. */
  computerUse: boolean
  android: AndroidSettings
  /** Bring programs to the front even where they could be used behind others. */
  computerInFront: boolean
  /** Turns speech into text. Without an address there is no microphone button. */
  speechServer: { url: string; api: 'openai' | 'whisper.cpp'; model?: string; language?: string }
  /** Address for controlling the user's own Chrome. */
  chromeAddress: string
  recordBrowser: boolean
  /** Lets a separate request decide whether a goal is met. */
  goalJudge: boolean
  /** Used in plan mode instead of the thread's model. */
  planModel?: ModelRef
  /** Address of a SearXNG server for web searches. */
  searchUrl: string
  /** Zeroth runs a SearXNG server itself, which goes before the address. */
  searchHere: boolean
  /** Names of files that need approval to read, such as .env. */
  privateFiles: string[]
  /** Computers reached over SSH. Projects there are written ssh://name/folder. */
  sshHosts: string[]
  remoteControl: { on: boolean; /** The Android app finds this computer by its key, through most routers. */ anywhere: boolean; /** Key of a relay for networks where no direct way opens, see `0th relay`. */ relay?: string; address: string; port: number; https: boolean; /** Files of a certificate from elsewhere. */ cert: string; key: string; /** What devices may do beyond talking to the agent. */ may: DeviceRight[] }
  /** Ways to reach the user away from the computer, and for them to answer. */
  channels: Channel[]
  /** Paired for remote control. */
  devices: Device[]
  notify: 'never' | 'unfocused' | 'always'
  preventSleep: boolean
}

/** `hash` is that of its secret, which only the device has. */
export interface Device { id: string; name: string; hash: string; added: number; /** The key of a phone that comes from anywhere: then it counts only together with that. */ peer?: string }

/** Bytes on this computer. `kinds` add up to `total`. */
/** Something the user said, kept for a while. */
export interface VoiceTake { id: string; at: number; text?: string; error?: string }
export interface StorageInfo {
  total: number
  kinds: { chats: number; copies: number; browser: number; recordings: number; plugins: number; /** Fetched for running models, the phone and so on. */ programs: number; other: number }
  /** Of the chats: what was said, and the files of chats without a project. */
  said: number; files: number
  folders: { name: string; path: string; size: number }[]
  /** Separate copies whose folder is there now. */
  copies: { threadId: string; title: string; project: string; path: string; size: number; usedAt: number; busy: boolean }[]
  /** Threads by what they take, biggest first. */
  threads: { id: string; size: number }[]
}
/** A program that agents often need, and what is here of it. */
export interface HelperTool { name: string; version?: string; path?: string; /** Comes with Zeroth. */ own?: boolean }

export type DeviceRight = 'files' | 'terminals' | 'browser' | 'schedules' | 'git'
export interface Channel {
  id: string; kind: 'telegram' | 'slack' | 'mail' | 'push'; on: boolean
  /** Addresses, keys, and who was connected. */
  options: Record<string, string>
  about: ('questions' | 'approvals' | 'finished')[]
  /** Whether messages from there reach agents. */
  listen: boolean
  /** Where threads from there begin; empty for a chat. */
  project: string
}
export interface ApprovalRequest {
  id: string
  threadId: string
  /** The computer it is about, when not this one. */
  host?: string
  tool: string
  title: string
  detail: string
  /** When set, "always" remembers this origin for the thread. */
  origin?: string
  /** The site that "site" allows for good, and "block" blocks. */
  site?: string
  /** What "site" would allow on a site for good, other than using it. */
  right?: { host: string; what: SiteAction }
  /** Command prefix that "always" would allow in this project. */
  rule?: string[]
  /** "server/tool" that "always" would allow. */
  mcpTool?: string
  /** What "session" would allow in this thread. */
  session?: string
  grant?: Grant
  /** Set for questions from the agent: suggested answers. The answer comes back as the note. */
  options?: string[]
  /** Several questions, or one with more than one answer. */
  questions?: AgentQuestion[]
  /** When the agent stops waiting. */
  until?: number
}
export interface AgentQuestion { question: string; options: string[]; multiple: boolean }
export type ApprovalDecision = 'once' | 'session' | 'always' | 'deny' | 'site' | 'block'

export type RunStatus = 'idle' | 'queued' | 'thinking' | 'writing' | 'tool' | 'approval' | 'compacting' | 'setup' | 'download' | 'loading'

/** Everything the UI learns about a run arrives as one of these. */
export type EngineEvent =
  | { type: 'thread-patch'; threadId: string; patch: Partial<Omit<Thread, 'messages'>> }
  | { type: 'settings'; settings: Settings }
  | { type: 'threads'; threads: ThreadMeta[] }
  | { type: 'message'; threadId: string; message: Message }
  | { type: 'delta'; threadId: string; messageId: string; kind: 'text' | 'reasoning'; delta: string }
  | { type: 'truncated'; threadId: string; length: number }
  | { type: 'status'; threadId: string; status: RunStatus; detail?: string }
  | { type: 'approval'; request: ApprovalRequest }
  | { type: 'approval-resolved'; id: string }
  | { type: 'error'; threadId: string; message: string }
  /** The server runs another model than these threads name, so they name that one now. */
  | { type: 'model-changed'; threads: string[]; model: string }
  | { type: 'browser'; threadId: string; state: BrowserState }
  | { type: 'browser-activity'; threadId: string }
  | { type: 'ssh-ask'; id: string; host: string; prompt: string }
  | { type: 'desktop'; threadId: string; view: DesktopView }
  /** Text that the user marked in a page, to quote or to comment on. */
  | { type: 'browser-selection'; threadId: string; action: 'quote' | 'comment'; text: string; url: string }
  | { type: 'language'; done: number; all: number }
  /** The agent took its thread to another computer, where it has another name. */
  | { type: 'thread-moved'; threadId: string; to: string }
  | { type: 'installed' } | { type: 'update'; info: UpdateInfo } | { type: 'update-progress'; done: number }
  | { type: 'quick-shown' }
  | { type: 'talk' }
  /** A thread that a command of another one started. */
  | { type: 'opened'; threadId: string; from: string }
  | { type: 'security'; project: string }
  | { type: 'dots'; dots: Dot[] }
  | { type: 'pages'; pages: PageMeta[] }
  | { type: 'sites' }
  | { type: 'confetti'; threadId: string }
  | { type: 'new-thread' }
  /** A picture of another program's window, for the open thread or the quick chat. */
  | { type: 'appshot' | 'quick-picture'; image: ImageData; title: string }
  /** A shortcut pressed while the page had the keyboard. */
  | { type: 'browser-key'; threadId: string; key: string }
  /** Events were missed; load everything again. */
  | { type: 'resync' }
  /** Models came, went, or moved in or out of memory. */
  | { type: 'models' }
  | { type: 'downloads'; downloads: Download[] }
  | { type: 'trial'; trial: Trial }
  | { type: 'android'; state: AndroidState }
  /** The agent of a thread begins to work on the phone. */
  | { type: 'android-activity'; threadId: string }
  | { type: 'android-hand'; threadId: string; hand: AndroidHand }
  | { type: 'hosts'; hosts: HostInfo[] }
  | { type: 'editors'; editors: EditorInfo[] }
  /** Text to put with the next message, from an editor. */
  | { type: 'attach'; name: string; text: string }
  | { type: 'open-thread'; threadId: string }
  | { type: 'link'; link: DeepLink }
  | { type: 'walk'; by: number } | { type: 'do'; /** One of the shortcuts. */ action: string }
  | ({ type: 'container'; folder: string } & ContainerInfo)
  | { type: 'search-server'; server: SearchServer }
  | { type: 'terminals'; threadId: string; terminals: TerminalInfo[] }
  | { type: 'terminal-data'; threadId: string; id: string; data: string; end: number }

/** What a page may use. The first two are asked for with a question of their own each time Zeroth starts. */
export type SiteRight = 'camera' | 'microphone' | 'location' | 'notifications' | 'clipboard' | 'popups' | 'scripts' | 'sound'
export interface Bookmark { url: string; title: string; at: number }
/** What can be put into forms for the user. */
export interface Contact { id: string; name: string; email?: string; phone?: string; company?: string; street?: string; city?: string; postcode?: string; region?: string; country?: string }
/** How a page is shown for trying things out. */
export interface PageView { width?: number; height?: number; mobile?: boolean; dark?: boolean; network?: 'slow' | 'medium' | 'offline' }
export interface BrowserExtension { path: string; name: string; version: string; on: boolean; id?: string; options?: string; /** The page behind its button. */ popup?: string; problem?: string }
/** A password manager of others, used through its command. */
export interface PasswordTool { id: 'op' | 'bw' | 'pass'; name: string; found: boolean; locked: boolean; problem?: string }
export interface PageDialog { type: string; message: string; value: string }
export interface BrowserTab {
  /** Why the page could not be shown. `trust` is set when only its certificate is at fault. */
  error?: { text: string; url: string; trust?: boolean }
  muted?: boolean; audible?: boolean; view?: PageView
  id: number; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; /** In the user's own Chrome. */ external: boolean; /** How many tools the page offers. */ tools: number }
/** `held`: the user has taken over, and the agent waits. */
export interface BrowserState {
  /** Number of steps recorded so far, while the user shows something. */
  taught?: number
  tabs: BrowserTab[]; active: number; held: boolean
  /** Shown in a window of its own. */ apart?: boolean
  /** The tab in which the agent works, which can be another one than the user looks at. */
  acting?: number
  /** A page of the active tab waits for an answer. */
  dialog?: PageDialog
  /** Address of a pop-up that was not let through. */
  popup?: string
  /** Whether a closed tab can be brought back. */
  closed?: boolean
  /** The agent waits for the user to sign in to this host. */
  signIn?: string
  /** The user just signed in with a password that is not saved yet. */
  save?: { origin: string; username: string }
  /** What searching in the page found. */
  found?: { at: number; of: number }
}
export type SiteAction = 'browse' | 'download' | 'upload' | 'tools'
export type SiteRule = 'ask' | 'allow' | 'block'
export interface SiteRules extends Partial<Record<SiteAction, SiteRule>> { host: string }
export interface BrowserSettings {
  /** Where links in threads open. */
  links: 'inside' | 'outside'
  /** Address of the search engine, with %s for the words. */
  search: string
  /** Folder for what the user downloads; the system's own when empty. */
  downloads: string
  askDownloads: boolean
  passwords: boolean
  /** In a narrow panel, pages are shown smaller and not as on a phone. */
  desktopWidth: boolean
  /** Comments on a page carry a picture of what they are about. */
  commentPictures: boolean
  /** Lets the agent use tools that a page offers (WebMCP). */
  siteTools: boolean
  /** Lets the agent use the whole DevTools protocol, after asking for each site. */
  developer: boolean
  /** Whether the agent has the browser at all. */
  agent: boolean
  /** Shows path and query in the address bar, not only the site. */
  fullUrl: boolean
  /** Asks sites not to sell or share data (Global Privacy Control). */
  privacy: boolean
  /** Where links to this computer open. */
  localLinks: 'inside' | 'outside'
  /** Whether the agent may search the pages the user visited. */
  historyAccess: SiteRule
  camera: 'ask' | 'block'
  microphone: 'ask' | 'block'
  /** "Ask" means for pop-ups: only after a click. */
  rights: Record<Exclude<SiteRight, 'camera' | 'microphone'>, SiteRule>
  siteRights: ({ host: string } & Partial<Record<SiteRight, SiteRule>>)[]
  /** Latitude and longitude that pages get when they may know the location. */
  place: string
  /** The agent opens pages in a tab of its own. */
  ownTab: boolean
  /** Before what the agent asks: orders and payments, or also before it sends any form. */
  confirm: 'pay' | 'send' | 'never'
  /** The agent may read public pages without opening them. */
  fetch: boolean
  extensions: { path: string; on: boolean }[]
  passwordTools: PasswordTool['id'][]
}
export interface BrowserVisit { url: string; title: string; at: number }
export interface BrowserDownload { id: string; name: string; url: string; size: number; at: number; state: 'running' | 'done' | 'failed'; path?: string; gone?: boolean }
export interface SavedLogin { id: string; origin: string; username: string; at: number }
/** `since` is how far back in milliseconds; 0 is everything. */
export interface ClearBrowserData { since: number; history: boolean; cookies: boolean; cache: boolean; downloads: boolean }
export interface SiteTool { name: string; description: string; frameId: string; session?: string; schema: Record<string, unknown> }
export interface PageInfo {
  host: string; secure: boolean; certificate?: { subject: string; issuer: string; until: number }
  cookies: number; logins: SavedLogin[]; tools: Pick<SiteTool, 'name' | 'description'>[]; zoom: number
}
export type PageAction = 'zoomIn' | 'zoomOut' | 'zoomReset' | 'hardReload' | 'copyUrl' | 'outside' | { find: string; back?: boolean } | { fill: string } | { login: 'save' | 'never' | 'later' }
  | 'mute' | 'trust' | 'popup' | 'print' | { dialog: boolean; text?: string } | { view: PageView } | { contact: string }

export interface Rect { x: number; y: number; width: number; height: number }

export interface ChromeTab { id: string; url: string; title: string }
/** Milliseconds since the start for each picture; the last one is the end. */
export interface Recording { id: string; at: number; times: number[] }
export type PullFilter = 'review' | 'mine' | 'assigned' | 'all'
export interface PullCheck { name: string; state: 'passed' | 'failed' | 'running'; job?: string }
export interface PullSummary { number: number; title: string; author: string; branch: string; base: string; updatedAt: number; draft: boolean; decision?: string; checks: PullCheck[]; url: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; conflicts: boolean; /** The newest commit. */ head: string; /** Set when several projects are listed. */ project?: string }
/** A comment on a line; those with the same id belong together. */
export interface LineTalk { id: string; file: string; line: number; author: string; text: string; at: number; done?: boolean; /** A change that was suggested for the lines up to this one. */ change?: { before: string; after: string } }
/** A pull request that is merged once its checks have passed. */
export interface LaterMerge { project: string; number: number; method: Settings['git']['mergeMethod']; head: string; /** Why it did not work the last time. */ trouble?: string }
export interface PullDetail extends PullSummary { later?: LaterMerge; body: string; talk: { author: string; text: string; at: number; state?: string }[]; diff: string; lines: LineTalk[] }
export interface PullReview { event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'; body: string; comments: { file: string; line: number; side: 'LEFT' | 'RIGHT'; text: string }[] }
