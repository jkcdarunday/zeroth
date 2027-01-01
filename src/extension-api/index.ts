/**
 * The public contract for provider extensions. Built-in and external extensions use exactly this,
 * and get their helpers through `host` rather than by importing Zeroth code.
 */
import type { ImageData, Message, ModelInfo, PlanStep, ReasoningEffort, Sampling, ToolCall } from '../shared/types'

export type { Message, ModelInfo, ReasoningEffort, Sampling, ToolCall }

/** Raised only when existing extensions would stop working. */
export const API_VERSION = 1

export interface ToolSpec {
  name: string
  description: string
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
}

export interface ChatRequest {
  model: string
  system: string
  messages: Message[]
  tools?: ToolSpec[]
  effort: ReasoningEffort
  /** Tokens for prompt and output together. */
  contextWindow: number
  maxOutputTokens?: number
  /** Only what the user has set for this model. */
  sampling?: Sampling
  /** JSON Schema that the answer has to follow. Never set together with tools. */
  schema?: object
}

export type StreamEvent =
  | { type: 'text' | 'reasoning'; delta: string }
  | { type: 'tool_call'; call: ToolCall }
  /** A call that is still being written, which can take minutes for a long file. `call` counts them, `delta` is a piece of its arguments. The whole one follows as `tool_call`. */
  | { type: 'writing'; call: number; tool: string; delta: string }
  /** `cachedTokens` is the part of the prompt that the server still knew. */
  | { type: 'usage'; promptTokens: number; outputTokens: number; cachedTokens?: number; outputPerSecond?: number }
  /** How much of the prompt has been read, while nothing is written yet. Without the part that was cached. */
  | { type: 'progress'; done: number; total: number; /** Set while the model itself is still being fetched, or read into memory. */ what?: 'download' | 'loading' }
  | { type: 'finish'; reason: string }

export interface ModelProvider {
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>
  chat(req: ChatRequest, signal: AbortSignal): AsyncIterable<StreamEvent>
  /** Requests sharing a key run one at a time. Defaults to one queue per configured server. */
  queueKey?: string
  /** How many requests may run at once under that key. Defaults to 1. */
  concurrency?: number
  /** Called when the configuration changes or the app quits; free loaded models here. */
  dispose?(): void | Promise<void>
  /** For a program that is an agent itself: it does the whole turn with its own tools, and `chat` is not used for threads. */
  agent?(turn: AgentTurn, hear: (e: AgentEvent) => void, signal: AbortSignal): Promise<{ session: string; reason: string }>
  /** For servers whose models can be looked after from Zeroth. */
  manage?: ModelManager
}

export interface AgentTurn {
  cwd: string; model: string
  /** As `agent` returned it the last time. */ session?: string
  /** What is new since then, and everything so far for an agent that has to begin again. */ text: string; whole: string
  images: ImageData[]
  /** Asks the user before a step. `always` is offered as well when given, in those words. */
  ask(step: { tool: string; title: string; kind?: string; args: Record<string, unknown>; files: string[]; always?: string }): Promise<boolean | 'always'>
}
export type AgentEvent =
  | { type: 'text' | 'reasoning'; delta: string }
  /** A step, and again with the same id when more is known about it. */
  | { type: 'call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'result'; id: string; text: string; isError: boolean }
  | { type: 'plan'; steps: PlanStep[] }
  | { type: 'usage'; used: number; size: number }

export interface StoredModel {
  id: string; name?: string
  /** On disk. */ bytes?: number
  state: 'stored' | 'loading' | 'loaded' | 'sleeping'
  /** Taken while loaded, and how much of that is on the graphics card. */ memory?: number; graphics?: number
  context?: number; vision?: boolean; note?: string; /** What it is good for, in a few words. */ about?: string
  removable?: boolean
}
/** One size of a model that can be fetched. */
export interface OfferedModel { id: string; name: string; bytes: number; vision?: boolean; note?: string }
export interface OfferedFamily {
  id: string; name: string; note?: string; /** What it is good for, in a few words. */ about?: string
  /** Kinds to choose from above the list. */ tags?: string[]; /** Comes first when it fits. */ suggested?: boolean
  downloads?: number; context?: number; /** Left out when they have to be asked for. */ sizes?: OfferedModel[]
}
export type Step = (done: number, total: number) => void
export interface ModelManager {
  list(signal?: AbortSignal): Promise<StoredModel[]>
  load?(id: string, opts: { context?: number; signal?: AbortSignal }): Promise<void>
  unload?(id: string): Promise<void>
  /** Deletes it from the disk. */
  remove?(id: string): Promise<void | Partial<Options>>
  /** Where they come from, such as "Hugging Face". */
  source?: string
  /** Without words: good ones to begin with. */
  find?(words: string, signal?: AbortSignal): Promise<OfferedFamily[]>
  sizes?(family: string, signal?: AbortSignal): Promise<OfferedModel[]>
  /** May answer with options of the server that change with it. */
  download?(id: string, step: Step, signal: AbortSignal): Promise<void | Partial<Options>>
  /** How other programs reach a server that Zeroth started; starts it if need be. */
  access?(): Promise<{ url: string; key: string }>
  /** What a program that Zeroth started has said lately. */
  log?(): string
}

export type OptionValue = string | number | boolean
export type Options = Record<string, OptionValue | undefined>

/** One field in Settings. The UI is generated from these. */
export interface OptionField {
  key: string
  label: string
  /** `choice` allows only what is in `choices`. */
  type: 'text' | 'url' | 'secret' | 'number' | 'boolean' | 'choice'
  default?: OptionValue
  placeholder?: string
  /** Offered while typing; anything else can be written as well. */
  choices?: { value: string; label: string }[]
  /** Shown only while another option has this value. */
  when?: { key: string; is: OptionValue }
  note?: string
}

export interface OpenAIChatOptions { baseUrl: string; apiKey?: string; /** Asks for llama-server's reports while it reads the prompt. */ progress?: boolean }

export interface ProviderHost {
  /** Give up after this long without data. */
  timeoutMs: number
  /** Streams response lines (SSE or NDJSON) with the idle timeout applied. */
  streamLines(url: string, init: RequestInit, signal: AbortSignal): AsyncGenerator<string>
  getJson<T>(url: string, init?: RequestInit, timeoutMs?: number): Promise<T>
  /** Where an address is reached from here, for requests that a provider makes by itself. It differs when the server is on another computer. */
  reach?(url: string): Promise<string>
  /** A complete Chat Completions client, for any runtime that serves that API. */
  openaiChat(options: OpenAIChatOptions, req: ChatRequest, signal: AbortSignal): AsyncIterable<StreamEvent>
  /** Lenient tool-argument parsing: accepts an object or a JSON string. */
  parseArgs(raw: unknown): Pick<ToolCall, 'args' | 'parseError'>
  newCallId(): string
  /** Separates inline <think> tags from streamed text. */
  /** Folder for model files that belong to Zeroth. */
  models: string
  /** What the user set as context, by model. */
  contexts(): Record<string, number>
  /** What the user chose for guessing ahead, by model: another model of the same server, or 'text' for what was said before. */
  drafts?(): Record<string, string>
  /** Finds a program on the path, or among those that Zeroth fetched. */
  which(program: string): string | undefined
  /** Starts a program that ends together with Zeroth, also after a crash. With `onLine` it can be spoken to, and gives what it prints line by line; its log is then only what it complains about. */
  run(file: string, args: string[], env?: Record<string, string>, onLine?: (line: string) => void): Program
  /** Fetches a file, going on where an earlier try stopped, and checks it. */
  fetchFile(url: string, to: string, opts: { bytes?: number; sha256?: string; step?: Step; signal?: AbortSignal }): Promise<void>
  /** Models in the GGUF format on Hugging Face. */
  hub: { find(words: string, signal?: AbortSignal): Promise<OfferedFamily[]>; sizes(family: string, signal?: AbortSignal): Promise<(OfferedModel & { files: HubFile[] })[]> }
  thinkSplitter(): { push(delta: string): StreamEvent[]; flush(): StreamEvent[] }
}

export interface HubFile { path: string; url: string; bytes: number; sha256?: string }
export interface Program { readonly running: boolean; log(): string; /** Writes a line to it. */ write?(line: string): void; stop(): Promise<void>; /** Settles when it ends. */ ended: Promise<void> }

export interface ProviderExtension {
  apiVersion: number
  id: string
  name: string
  description?: string
  options: OptionField[]
  create(options: Options, host: ProviderHost): ModelProvider
  /** Says whether a server of this kind answers at an address on this computer, such as http://127.0.0.1:8080. The option `baseUrl` is set to it then. */
  recognize?(address: string, ask: AskServer): Promise<Recognized | undefined>
}
/** Fetches a path without changing anything. Undefined without an answer; `json` only when the answer was some. */
export type AskServer = (path: string) => Promise<{ status: number; server: string; json?: unknown } | undefined>
export interface Recognized { name?: string; /** How many it offers. */ models?: number; needsKey?: boolean; /** It fits many kinds of server, so a closer match goes first. */ general?: boolean }
