import path from 'node:path'
import type { AgentEvent, AgentTurn, ModelInfo, ProviderExtension, ProviderHost } from '../../extension-api'
import { type Call, Link, type Option, type Update, splitCommand, textOf } from './link'

/** What an agent told about itself, by its command: kept over changes of the settings. */
const KNOWN = new Map<string, { models: ModelInfo[]; size?: number }>()
const REST = 30 * 60_000

/** Agents of others, such as OpenCode or Gemini CLI, over the Agent Client Protocol (agentclientprotocol.com, version 1). */
class Agent {
  private link?: Promise<Link>
  private live = new Map<string, Option[]>()
  private working = 0
  private rest?: NodeJS.Timeout
  constructor(private command: string, private host: ProviderHost) {}

  get known() { return KNOWN.get(this.command) ?? { models: [] } }
  models(): ModelInfo[] {
    const { models, size } = this.known
    return [{ id: 'default', contextWindow: size, tools: true }, ...models.map((m) => ({ ...m, contextWindow: size, tools: true }))]
  }
  private start(): Promise<Link> {
    clearTimeout(this.rest)
    if (!splitCommand(this.command).length) throw new Error('Give the command that starts the agent, such as "opencode acp".')
    return (this.link ??= (async () => {
      const link = new Link(this.command, this.host), forget = () => { this.link = undefined; this.live.clear() }
      void link.ended.then(forget)
      await link.hello().catch((e) => { forget(); link.stop(); throw e })
      return link
    })())
  }
  private learn(options: Option[] | null | undefined): Option[] {
    const list = options ?? [], model = list.find((o) => o.category === 'model' && o.type === 'select')
    if (model) KNOWN.set(this.command, { ...this.known, models: (model.options ?? []).flatMap((o) => (o.options ? o.options : [o])).map((o) => ({ id: String(o.value), name: o.name })) })
    return list
  }
  /** Goes on with a session where the agent can, or begins one. */
  private async session(link: Link, turn: AgentTurn): Promise<{ id: string; fresh: boolean }> {
    const at = { cwd: turn.cwd, mcpServers: [] }, { session } = turn
    if (session && this.live.has(session)) return { id: session, fresh: false }
    const how = link.can?.sessionCapabilities?.resume ? 'session/resume' : link.can?.loadSession ? 'session/load' : undefined
    if (session && how) try {
      // What it repeats while loading is in the thread already, and nobody listens yet.
      const r = await link.ask<{ configOptions?: Option[] } | null>(how, { sessionId: session, ...at })
      this.live.set(session, this.learn(r?.configOptions))
      return { id: session, fresh: false }
    } catch { /* It does not know it any more. */ }
    const r = await link.ask<{ sessionId: string; configOptions?: Option[] }>('session/new', at)
    this.live.set(r.sessionId, this.learn(r.configOptions))
    return { id: r.sessionId, fresh: true }
  }

  async turn(turn: AgentTurn, hear: (e: AgentEvent) => void, signal: AbortSignal): Promise<{ session: string; reason: string }> {
    this.working++
    try {
      const link = await this.start()
      signal.throwIfAborted()
      const { id, fresh } = await this.session(link, turn)
      const model = this.live.get(id)?.find((o) => o.category === 'model')
      if (model && turn.model !== 'default' && model.currentValue !== turn.model) this.live.set(id, this.learn((await link.ask<{ configOptions: Option[] }>('session/set_config_option', { sessionId: id, configId: model.id, value: turn.model })).configOptions))
      const calls = new Map<string, Call & { ours: string; over?: boolean }>()
      const change = (u: Partial<Call> & { toolCallId: string }) => {
        const c = calls.get(u.toolCallId) ?? { ours: this.host.newCallId(), toolCallId: u.toolCallId, title: 'Worked' }
        for (const [k, v] of Object.entries(u)) if (v !== undefined && v !== null) (c as unknown as Record<string, unknown>)[k] = v
        calls.set(u.toolCallId, c)
        if (c.over) return c
        hear({ type: 'call', id: c.ours, ...shown(c, turn.cwd) })
        if (c.status === 'completed' || c.status === 'failed') { c.over = true; hear({ type: 'result', id: c.ours, text: textOf(c), isError: c.status === 'failed' }) }
        return c
      }
      const off = link.listen(id, (u: Update) => {
        if (u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk') { const delta = u.content?.type === 'text' ? u.content.text ?? '' : ''; if (delta) hear({ type: u.sessionUpdate === 'agent_message_chunk' ? 'text' : 'reasoning', delta }) }
        else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') change(u as unknown as Call)
        else if (u.sessionUpdate === 'plan') hear({ type: 'plan', steps: (u.entries ?? []).map((e) => ({ step: e.content, status: e.status })) })
        else if (u.sessionUpdate === 'config_option_update') this.live.set(id, this.learn(u.configOptions))
        else if (u.sessionUpdate === 'usage_update' && u.size) { KNOWN.set(this.command, { ...this.known, size: u.size }); hear({ type: 'usage', used: u.used ?? 0, size: u.size }) }
      }, async ({ toolCall, options }) => {
        const c = change(toolCall), { name, args } = shown(c, turn.cwd), lasting = options.find((o) => o.kind === 'allow_always')
        const answer = await turn.ask({ tool: name, title: c.title, kind: c.kind, args, files: (c.locations ?? []).map((l) => l.path), always: lasting?.name })
        const pick = answer === 'always' ? lasting : answer ? options.find((o) => o.kind === 'allow_once') ?? lasting : options.find((o) => o.kind === 'reject_once') ?? options.find((o) => o.kind === 'reject_always')
        return pick?.optionId
      })
      const prompt = [{ type: 'text', text: fresh ? turn.whole : turn.text }, ...(link.can?.promptCapabilities?.image ? turn.images.filter((i) => i.mime.startsWith('image/')).map((i) => ({ type: 'image', mimeType: i.mime, data: i.base64 })) : [])]
      const stop = () => link.tell('session/cancel', { sessionId: id })
      signal.addEventListener('abort', stop, { once: true })
      try {
        if (signal.aborted) stop()
        const answer = link.ask<{ stopReason: string }>('session/prompt', { sessionId: id, prompt })
        // One that does not stop when asked is not waited for, and its session is given up.
        const stuck = new Promise<never>((_, no) => signal.addEventListener('abort', () => setTimeout(() => { this.live.delete(id); no(signal.reason) }, 10_000).unref(), { once: true }))
        return { session: id, reason: (await Promise.race([answer, stuck])).stopReason }
      } finally { signal.removeEventListener('abort', stop); off() }
    } finally {
      this.working--
      if (!this.working) this.rest = setTimeout(() => void this.end(), REST).unref()
    }
  }
  async end() { const l = this.link; this.link = undefined; clearTimeout(this.rest); await l?.then((x) => x.stop(), () => {}) }
}

/** A step of the agent in the words of Zeroth's own tools where one is alike, so that it looks the same and another model can follow it later. */
function shown(c: Call, cwd: string): { name: string; args: Record<string, unknown> } {
  const raw = (c.rawInput && typeof c.rawInput === 'object' ? c.rawInput : {}) as Record<string, unknown>, near = (p: string) => { const r = path.relative(cwd, p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p }
  const diff = c.content?.find((x) => x.type === 'diff'), file = diff?.path ?? c.locations?.[0]?.path
  if (diff?.path) return diff.oldText ? { name: 'edit_file', args: { path: near(diff.path), old_text: diff.oldText, new_text: diff.newText ?? '' } } : { name: 'write_file', args: { path: near(diff.path), content: diff.newText ?? '' } }
  const command = Array.isArray(raw.command) ? raw.command.join(' ') : raw.command
  if (c.kind === 'execute' && typeof command === 'string') return { name: 'shell', args: { command } }
  if (c.kind === 'read' && file) return { name: 'read_file', args: { path: near(file) } }
  return { name: 'agent_step', args: { title: c.title, ...(file && { path: near(file) }), ...(Object.keys(raw).length && { input: raw }) } }
}

const extension: ProviderExtension = {
  apiVersion: 1,
  id: 'agent',
  name: 'Another agent',
  description: 'OpenCode, Gemini CLI, Qwen Code, Goose and others that speak the Agent Client Protocol',
  options: [
    {
      key: 'command', label: 'Command', type: 'text', placeholder: 'opencode acp',
      note: 'It has to be installed and signed in. It works with its own tools, settings and rights: what Zeroth asks for, hides or keeps in a sandbox holds only as far as the agent asks.',
      choices: [
        { value: 'opencode acp', label: 'OpenCode' }, { value: 'qwen --acp', label: 'Qwen Code' }, { value: 'goose acp', label: 'Goose' }, { value: 'gemini --acp', label: 'Gemini CLI' },
        { value: 'npx -y @agentclientprotocol/codex-acp', label: 'Codex' }, { value: 'npx -y @agentclientprotocol/claude-agent-acp', label: 'Claude Code' },
      ],
    },
  ],
  create(options, host) {
    const agent = new Agent(String(options.command ?? '').trim(), host)
    return {
      listModels: async () => agent.models(),
      // eslint-disable-next-line require-yield
      async* chat() { throw new Error('An agent of others only works on threads. Choose a model for this.') },
      agent: (turn, hear, signal) => agent.turn(turn, hear, signal),
      dispose: () => agent.end(),
    }
  },
}
export default extension
