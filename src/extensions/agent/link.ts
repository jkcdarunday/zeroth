import type { Program, ProviderHost } from '../../extension-api'

export interface Option { id: string; name: string; category?: string; type: string; currentValue: string | boolean; options?: { value?: string; name: string; options?: { value: string; name: string }[] }[] }
interface Content { type: string; text?: string; content?: { type: string; text?: string }; path?: string; oldText?: string | null; newText?: string }
export interface Call { toolCallId: string; title: string; kind?: string; status?: string; content?: Content[]; locations?: { path: string }[]; rawInput?: unknown; rawOutput?: unknown }
export interface Update { sessionUpdate: string; content?: { type: string; text?: string }; entries?: { content: string; status: 'pending' | 'in_progress' | 'completed' }[]; configOptions?: Option[]; used?: number; size?: number }
interface Permission { sessionId: string; toolCall: Call; options: { optionId: string; name: string; kind: string }[] }
interface Capabilities { loadSession?: boolean; promptCapabilities?: { image?: boolean }; sessionCapabilities?: { resume?: object } }
interface Line { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string; data?: unknown } }

/** Words of a command, with quotes around those that have spaces. */
export const splitCommand = (s: string) => [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!)
const clip = (s: string) => (s.length > 20_000 ? `${s.slice(0, 10_000)}\n[…]\n${s.slice(-10_000)}` : s)
export function textOf(c: Call): string {
  const said = (c.content ?? []).map((x) => (x.type === 'diff' ? `Changed ${x.path}` : x.content?.text ?? '')).filter(Boolean).join('\n')
  const raw = c.rawOutput as { output?: unknown } | string | undefined, more = typeof raw === 'string' ? raw : typeof raw?.output === 'string' ? raw.output : raw === undefined ? '' : JSON.stringify(raw)
  return clip(said || more || '(no output)')
}

/** The program of an agent, spoken to in lines of JSON-RPC. */
export class Link {
  private program: Program
  private waiting = new Map<number, { ok(v: unknown): void; no(e: Error): void; what: string }>()
  private hearing = new Map<string, { hear(u: Update): void; permit(p: Permission): Promise<string | undefined> }>()
  private next = 0
  title = ''
  can?: Capabilities
  ended: Promise<void>
  constructor(private command: string, host: ProviderHost) {
    const [file, ...args] = splitCommand(command)
    this.program = host.run(host.which(file!) ?? file!, args, undefined, (line) => this.read(line))
    this.ended = this.program.ended.then(() => { for (const w of this.waiting.values()) w.no(new Error(this.why())); this.waiting.clear() })
  }
  private why() {
    const log = this.program.log().trim()
    return /ENOENT|not recognized as an internal/.test(log) ? `"${splitCommand(this.command)[0]}" was not found. Install that agent first, or give the full path in Settings, Model providers.` : `The agent (${this.command}) ended.${log ? ` It said: ${log.slice(-600)}` : ''}`
  }
  private send(m: object) { this.program.write?.(JSON.stringify({ jsonrpc: '2.0', ...m })) }
  private read(line: string) {
    let m: Line
    // Some print other things as well.
    try { m = JSON.parse(line) as Line } catch { return }
    if (!m || typeof m !== 'object') return
    if (m.method && m.id !== undefined) return void this.answer(m)
    if (m.method === 'session/update') { const p = m.params as { sessionId: string; update: Update }; this.hearing.get(p.sessionId)?.hear(p.update); return }
    const w = this.waiting.get(Number(m.id))
    if (!w) return
    this.waiting.delete(Number(m.id))
    if (!m.error) return w.ok(m.result)
    const more = typeof m.error.data === 'string' ? m.error.data : (m.error.data as { message?: string; details?: string } | undefined)?.message ?? (m.error.data as { details?: string } | undefined)?.details
    w.no(new Error(m.error.code === -32000 ? `${this.title || 'The agent'} wants you to sign in first. Start "${splitCommand(this.command)[0]}" in a terminal and sign in there.` : `${this.title || 'The agent'}: ${[m.error.message, more].filter(Boolean).join(': ')}`))
  }
  private async answer(m: Line) {
    if (m.method !== 'session/request_permission') return this.send({ id: m.id, error: { code: -32601, message: 'Method not found' } })
    const p = m.params as Permission, optionId = await this.hearing.get(p.sessionId)?.permit(p).catch(() => undefined)
    this.send({ id: m.id, result: { outcome: optionId === undefined ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } } })
  }
  listen(session: string, hear: (u: Update) => void, permit: (p: Permission) => Promise<string | undefined>) { this.hearing.set(session, { hear, permit }); return () => { this.hearing.delete(session) } }
  tell(method: string, params: object) { this.send({ method, params }) }
  ask<T>(method: string, params: object, ms = 0): Promise<T> {
    if (!this.program.running) return Promise.reject(new Error(this.why()))
    const id = this.next++
    return new Promise<T>((ok, no) => {
      const timer = ms ? setTimeout(() => { this.waiting.delete(id); no(new Error(`The agent (${this.command}) did not answer.`)) }, ms) : undefined
      this.waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v as T) }, no: (e) => { clearTimeout(timer); no(e) }, what: method })
      this.send({ id, method, params })
    })
  }
  async hello() {
    // The first start can fetch the agent.
    const r = await this.ask<{ protocolVersion: number; agentCapabilities?: Capabilities; agentInfo?: { name: string; title?: string } | null }>('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'zeroth', title: 'Zeroth', version: '1' } }, 180_000)
    if (r.protocolVersion !== 1) throw new Error(`The agent speaks version ${r.protocolVersion} of its protocol, which Zeroth does not know.`)
    this.can = r.agentCapabilities
    this.title = r.agentInfo?.title || r.agentInfo?.name || ''
  }
  stop() { return this.program.stop() }
}
