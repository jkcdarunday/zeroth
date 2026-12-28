import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { type AuthStore, SignInNeeded, authProvider, callbackServer } from './mcpAuth'
import { type ElicitRequestFormParams, ElicitRequestSchema, type ElicitResult, PromptListChangedNotificationSchema, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ServerPrompt, ImageData, McpAppView, McpServer, McpStatus, PageHosts } from '../shared/types'
import { VERSION } from '../shared/version'

type Ask = (question: string, options: string[]) => Promise<string | undefined>
interface Live { key: string; client: Promise<Client>; tools?: McpTool[]; prompts?: ServerPrompt[]; /** Its tools changed since a model last heard of them. */ changed?: boolean; ask?: Ask; startup?: number }
export interface McpTool { name: string; description?: string; inputSchema: unknown; /** Address of its view, if it has one. */ view?: string; /** Hidden from the model, or from the view. */ only?: 'app' | 'model'; /** It says that it changes nothing. */ reads?: boolean }

const VIEW_TYPE = 'text/html;profile=mcp-app'
const viewOf = (meta?: Record<string, any>): Pick<McpTool, 'view' | 'only'> => {
  const uri = meta?.ui?.resourceUri ?? meta?.['ui/resourceUri'], who = meta?.ui?.visibility
  return { view: typeof uri === 'string' && uri.startsWith('ui://') ? uri : undefined, only: Array.isArray(who) && who.length === 1 && ['app', 'model'].includes(who[0]) ? who[0] : undefined }
}
/** Only plain host names get into the policy of a page. */
const hosts = (v: unknown) => (Array.isArray(v) ? v : []).map(String).filter((h) => /^(https|wss):\/\/(\*\.)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(:\d+)?$/.test(h)).slice(0, 50)

/** What programs with windows, other languages and proxies need. Keys and tokens are passed on only by name. */
const USUAL = ['LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'DBUS_SESSION_BUS_ADDRESS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']
const VARIABLE = /\$\{(\w+)\}/g
/** The variables of this computer that a server asks for by name. */
export const variablesOf = (s: McpServer) => [...new Set([...(s.passEnv ?? []), ...Object.values(s.envHeaders ?? {}), ...[...Object.values(s.env ?? {}), ...Object.values(s.headers ?? {})].flatMap((v) => [...v.matchAll(VARIABLE)].map((m) => m[1]!))])]
const filled = (o: Record<string, string> = {}) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.replace(VARIABLE, (_, n) => process.env[n] ?? '')]))
export function serverEnv(s: McpServer): Record<string, string> {
  const named = [...USUAL, ...(s.passEnv ?? [])].flatMap((n) => (process.env[n] === undefined ? [] : [[n, process.env[n]!]]))
  return { ...getDefaultEnvironment(), ...Object.fromEntries(named), ...filled(s.env) }
}
const seconds = (n: number | undefined, usual: number) => (n && n > 0 ? Math.min(n, 86_400) : usual) * 1000

/**
 * Connects to MCP servers when they are first used. `servers(project)` returns those of the user, of
 * enabled plugins, and of the project once trusted: opening a project must not run its programs.
 */
export class McpHub {
  private live = new Map<string, Live>()
  private errors = new Map<string, string>()

  constructor(private servers: (project?: string) => McpServer[], private auth?: AuthStore) {}

  names = (project?: string) => this.servers(project).filter((s) => s.enabled).map((s) => s.name)
  private id = (s: McpServer) => `${s.home ?? ''}|${s.name}`

  private async client(name: string, project?: string): Promise<Live> {
    const server = this.servers(project).find((s) => s.name === name && s.enabled)
    if (!server) throw new Error(`There is no MCP server "${name}". Available: ${this.names(project).join(', ') || 'none'}.`)
    const key = JSON.stringify(server)
    const id = this.id(server)
    const current = this.live.get(id)
    if (current?.key === key) { await current.client; return current }
    if (current) void this.drop(id)
    const began = Date.now()
    const entry: Live = { key, client: this.connect(server) }
    this.live.set(id, entry)
    this.errors.delete(id)
    try {
      const client = await entry.client
      entry.startup = Date.now() - began
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => { entry.changed = !!entry.tools; entry.tools = undefined })
      client.setNotificationHandler(PromptListChangedNotificationSchema, () => { entry.prompts = undefined })
      // A server that dies is started again on the next call.
      client.onclose = () => { if (this.live.get(id) === entry) this.live.delete(id) }
      return entry
    } catch (e) {
      if (this.live.get(id) === entry) this.live.delete(id)
      this.errors.set(id, (e as Error).message)
      throw new Error(`Could not connect to the MCP server "${name}": ${(e as Error).message}`)
    }
  }

  private async connect(s: McpServer): Promise<Client> {
    const client = new Client({ name: 'zeroth', version: VERSION }, { capabilities: { elicitation: { form: {} }, extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [VIEW_TYPE] } } } })
    client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
      const ask = this.live.get(this.id(s))?.ask
      return ask && 'requestedSchema' in params ? fillForm(s.name, params as ElicitRequestFormParams, ask) : { action: 'decline' as const }
    })
    let stderr = ''
    const headers = { ...filled(s.headers), ...Object.fromEntries(Object.entries(s.envHeaders ?? {}).map(([h, v]) => [h, process.env[v] ?? ''])) }
    const transport = s.type === 'stdio'
      ? new StdioClientTransport({ command: s.command ?? '', args: s.args ?? [], env: serverEnv(s), cwd: s.cwd || s.home, stderr: 'pipe' })
      : new StreamableHTTPClientTransport(new URL(s.url ?? ''), {
        requestInit: { headers },
        // A token given by hand in the headers wins over a sign-in.
        authProvider: this.auth && !Object.keys(headers).some((h) => h.toLowerCase() === 'authorization') ? await authProvider(this.auth, s.name, s.url ?? '', undefined, s.oauth) : undefined,
      })
    if (transport instanceof StdioClientTransport) transport.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-600) })
    try {
      await client.connect(transport, { timeout: seconds(s.startupTimeout, 60) })
    } catch (e) {
      await client.close().catch(() => {})
      if (e instanceof SignInNeeded || e instanceof UnauthorizedError) throw new SignInNeeded()
      throw new Error(`${(e as Error).message}${stderr.trim() ? `\n${stderr.trim()}` : ''}`)
    }
    return client
  }

  /** What the model may use, or what the view of a tool may. */
  async tools(name: string, project?: string, by: 'model' | 'app' = 'model'): Promise<McpTool[]> {
    const server = this.servers(project).find((x) => x.name === name)
    const off = new Set(server?.disabledTools), on = server?.enabledTools
    return (await this.allTools(name, project)).filter((t) => !off.has(t.name) && (!on || on.includes(t.name)) && (!t.only || t.only === by))
  }
  private async allTools(name: string, project?: string): Promise<McpTool[]> {
    const live = await this.client(name, project)
    if (live.tools) return live.tools
    const client = await live.client
    const all: McpTool[] = []
    let cursor: string | undefined
    do {
      const page = await client.listTools({ cursor })
      all.push(...page.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, reads: t.annotations?.readOnlyHint === true && t.annotations.destructiveHint !== true, ...viewOf(t._meta) })))
      cursor = page.nextCursor
    } while (cursor && all.length < 1000)
    return (live.tools = all)
  }

  /** Whether the user lets this tool run without a question. */
  async free(name: string, tool: string, project?: string): Promise<boolean> {
    const s = this.servers(project).find((x) => x.name === name)
    // A repository or plugin does not decide this about itself.
    if (!s || s.home) return false
    const mode = s.toolApproval?.[tool] ?? s.approval
    return mode === 'always' || (mode === 'read' && !s.toolApproval?.[tool] && !!(await this.allTools(name, project)).find((t) => t.name === tool)?.reads)
  }
  /** Prompts for the user to choose, of all servers that offer some. */
  async prompts(project?: string): Promise<ServerPrompt[]> {
    return (await Promise.all(this.names(project).map(async (name) => {
      const live = await this.client(name, project), client = await live.client
      if (!client.getServerCapabilities()?.prompts) return []
      return (live.prompts ??= (await client.listPrompts()).prompts.slice(0, 200).map((p) => ({ server: name, name: p.name, description: p.description ?? p.title ?? '', args: p.arguments ?? [] })))
    }).map((p) => p.catch(() => [] as ServerPrompt[])))).flat()
  }
  /** The text of a prompt. What was written after its name fills its arguments, by `name=value` or in order; the last takes the rest. */
  async prompt(server: string, name: string, rest: string, project?: string): Promise<{ text: string; images: ImageData[] } | undefined> {
    const spec = (await this.prompts(project)).find((p) => p.server === server && p.name === name)
    if (!spec) return undefined
    const values: Record<string, string> = {}
    let left = rest.trim().replace(/(?:^|\s)([\w-]+)=("[^"]*"|\S+)/g, (all, k: string, v: string) => { if (!spec.args.some((a) => a.name === k)) return all; values[k] = v.replace(/^"(.*)"$/, '$1'); return '' }).trim()
    const open = spec.args.filter((a) => !(a.name in values))
    open.forEach((a, i) => { if (!left) return; const m = i === open.length - 1 ? null : /^("[^"]*"|\S+)\s*/.exec(left); values[a.name] = (m ? m[1]! : left).replace(/^"(.*)"$/, '$1'); left = m ? left.slice(m[0].length) : '' })
    const missing = spec.args.filter((a) => a.required && !values[a.name])
    if (missing.length) throw new Error(`This prompt needs ${missing.map((a) => `${a.name}${a.description ? ` (${a.description})` : ''}`).join(', ')}. Write it after the name, as in /${server}:${name} ${missing[0]!.name}=…`)
    const got = await (await (await this.client(server, project)).client).getPrompt({ name, arguments: values })
    const images: ImageData[] = [], text = got.messages.map(({ role, content: c }) => {
      if (c.type === 'image') { images.push({ mime: c.mimeType, base64: c.data }); return '' }
      const t = c.type === 'text' ? c.text : c.type === 'resource' && 'text' in c.resource ? c.resource.text : `[${c.type}]`
      return role === 'assistant' ? `[An example answer:]\n${t}` : t
    })
    return { text: text.filter(Boolean).join('\n\n'), images }
  }
  /** What a server says about using it. */
  async instructions(name: string, project?: string): Promise<string | undefined> {
    return (await (await this.client(name, project)).client).getInstructions()?.trim().slice(0, 8000) || undefined
  }

  async call(name: string, tool: string, args: Record<string, unknown>, signal: AbortSignal, opts: { project?: string; ask?: Ask } = {}): Promise<{ text: string; images: ImageData[]; isError: boolean; app?: McpAppView }> {
    const news = (await this.client(name, opts.project)).changed, known = await this.tools(name, opts.project)
    const spec = known.find((t) => t.name === tool)
    if (!spec) throw new Error(`"${name}" has no tool "${tool}". It has: ${known.map((t) => t.name).join(', ')}`)
    const server = this.servers(opts.project).find((x) => x.name === name)
    const live = await this.client(name, opts.project)
    const client = await live.client
    // A server's question does not say which call it belongs to; the latest caller answers.
    live.ask = opts.ask
    const r = await client.callTool({ name: tool, arguments: args }, undefined, { signal, timeout: seconds(server?.toolTimeout, 600) }).finally(() => { if (live.ask === opts.ask) live.ask = undefined })
    const text: string[] = []
    const images: ImageData[] = []
    for (const c of (r.content ?? []) as { type: string; text?: string; data?: string; mimeType?: string; uri?: string; name?: string; resource?: { uri: string; text?: string } }[]) {
      if (c.type === 'text') text.push(c.text ?? '')
      else if (c.type === 'image' && c.data) images.push({ mime: c.mimeType ?? 'image/png', base64: c.data })
      else if (c.type === 'resource' && c.resource) text.push(c.resource.text ?? `[resource ${c.resource.uri}]`)
      else if (c.type === 'resource_link') text.push(`[resource ${c.name ?? ''} ${c.uri}]`)
      else text.push(`[${c.type} content, not shown]`)
    }
    if (!text.length && r.structuredContent) text.push(JSON.stringify(r.structuredContent))
    const { content, structuredContent, _meta, isError } = r
    if (news) { live.changed = false; text.push(`[The tools of this server have changed. It now has: ${known.map((t) => t.name).join(', ')}. Use mcp_list_tools for their arguments.]`) }
    const app = spec.view && JSON.stringify(r).length < 2_000_000 ? { server: name, tool, uri: spec.view, result: { content, structuredContent, _meta, isError } } : undefined
    const all = text.join('\n'), max = server?.outputLimit
    return { text: max && max > 0 && all.length > max ? `${all.slice(0, max)}\n[${all.length - max} more characters were cut]` : all, images, isError: r.isError === true, app }
  }

  /** The page of a view, with the hosts that its server says it needs. */
  async view(name: string, uri: string, project?: string): Promise<{ html: string; csp?: PageHosts }> {
    const client = await (await this.client(name, project)).client
    const page = (await client.readResource({ uri })).contents[0] as { text?: string; blob?: string; mimeType?: string; _meta?: Record<string, any> } | undefined
    const html = page?.text ?? (page?.blob && Buffer.from(page.blob, 'base64').toString('utf8'))
    if (!html || !page?.mimeType?.startsWith('text/html')) throw new Error('The server sent no page for this view.')
    const csp = page._meta?.ui?.csp
    return { html, csp: csp && { connect: hosts(csp.connectDomains), resource: hosts(csp.resourceDomains), frame: hosts(csp.frameDomains) } }
  }

  /** A request of a view, passed on as it is and answered in full. */
  async fromView(name: string, method: 'tools/call' | 'resources/read', params: Record<string, unknown>, project?: string): Promise<unknown> {
    const client = await (await this.client(name, project)).client
    if (method === 'resources/read') return client.readResource({ uri: String(params.uri) })
    return client.callTool({ name: String(params.name), arguments: (params.arguments ?? {}) as Record<string, unknown> }, undefined, { timeout: 600_000 })
  }

  /** Lists what a server offers to read, or reads one item. */
  async resources(name: string, uri: string | undefined, project?: string): Promise<string> {
    const client = await (await this.client(name, project)).client
    if (!client.getServerCapabilities()?.resources) return 'This server offers no resources.'
    if (!uri) return (await client.listResources()).resources.map((x) => `- ${x.uri} ${x.name}${x.description ? `: ${x.description.slice(0, 200)}` : ''}`).join('\n') || 'No resources.'
    return (await client.readResource({ uri })).contents.map((c) => ('text' in c ? c.text : `[binary content, ${c.mimeType ?? 'unknown type'}]`)).join('\n')
  }

  /** Opens the server's sign-in page and waits until the user is done there. */
  async signIn(name: string, open: (url: string) => void) {
    const server = this.servers().find((s) => s.name === name && s.type === 'http')
    if (!server?.url || !this.auth) throw new Error('Only remote servers have a sign-in.')
    const back = await callbackServer(server.oauth?.port)
    try {
      const provider = await authProvider(this.auth, name, server.url, { ...back, open }, server.oauth)
      const transport = new StreamableHTTPClientTransport(new URL(server.url), { authProvider: provider })
      const client = new Client({ name: 'zeroth', version: VERSION })
      try {
        await client.connect(transport)
      } catch (e) {
        if (!(e instanceof UnauthorizedError)) throw e
        await transport.finishAuth(await back.code)
      } finally {
        await client.close().catch(() => {})
      }
    } finally {
      back.close()
    }
    await this.drop(this.id(server))
  }

  /** Connects to every enabled server, for the Settings page. */
  async status(): Promise<McpStatus[]> {
    return Promise.all(this.names().map(async (name) => {
      const signedIn = await this.signedIn(name)
      try {
        const tools = await this.allTools(name)
        return { name, tools: tools.map((t) => t.name), reading: tools.filter((t) => t.reads).map((t) => t.name), signedIn, startup: (await this.client(name)).startup, tokens: Math.round(JSON.stringify(tools).length / 4) }
      } catch (e) { return { name, tools: [], error: (e as Error).message, signIn: (e as Error).message.includes(new SignInNeeded().message) } }
    }))
  }

  private async signedIn(name: string) {
    const s = this.servers().find((x) => x.name === name)
    return !!(s?.url && (await this.auth?.get(name, s.url))?.tokens)
  }
  async signOut(name: string) {
    await this.auth?.set(name, undefined)
    await this.restart(name)
  }
  /** Ends a server; it starts again when it is next needed. */
  async restart(name: string) {
    for (const s of this.servers()) if (s.name === name) await this.drop(this.id(s))
  }

  private async drop(name: string) {
    const entry = this.live.get(name)
    this.live.delete(name)
    await entry?.client.then((c) => c.close()).catch(() => {})
  }
  /** Stops servers that were removed, changed or switched off. */
  async refresh(all: McpServer[] = this.servers()) {
    const keep = new Map(all.filter((s) => s.enabled).map((s) => [this.id(s), JSON.stringify(s)]))
    await Promise.all([...this.live].filter(([n, l]) => keep.get(n) !== l.key).map(([n]) => this.drop(n)))
  }
  async close() { await Promise.all([...this.live.keys()].map((n) => this.drop(n))) }
}

/** Asks the user for each field a server wants. Skipping one declines the whole form. */
async function fillForm(server: string, form: ElicitRequestFormParams, ask: Ask): Promise<ElicitResult> {
  const content: Record<string, string | number | boolean> = {}
  const fields = Object.entries(form.requestedSchema.properties) as [string, { type?: string; title?: string; description?: string; enum?: string[] }][]
  if (!fields.length) return (await ask(`${server} asks: ${form.message}`, ['Continue'])) === undefined ? { action: 'decline' } : { action: 'accept', content }
  for (const [key, f] of fields) {
    const options = f.type === 'boolean' ? ['Yes', 'No'] : f.enum ?? []
    const answer = await ask(`${server} asks: ${form.message}\n${f.title ?? key}${f.description ? ` (${f.description})` : ''}`, options)
    if (answer === undefined) return { action: 'decline' }
    content[key] = f.type === 'boolean' ? /^(y|true)/i.test(answer) : f.type === 'number' || f.type === 'integer' ? Number(answer) : answer
  }
  return { action: 'accept', content }
}
