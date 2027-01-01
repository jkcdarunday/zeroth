import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Reply = string | { tool: string; args: object }[] | ((body: any) => string | { tool: string; args: object }[] | Promise<string | { tool: string; args: object }[]>)

/** A llama-server lookalike that plays back a script. */
export class FakeModel {
  script: Reply[] = []
  requests: any[] = []
  /** Shares of the prompt to report as read before the next answer, as llama-server does. */
  reading: number[] = []
  /** Writes its calls in pieces, as real servers do. */
  slowly = false
  /** What it says when it decides for the user, in "Approve for me". */
  verdict = ''
  url = ''
  name = 'fake-model'
  /** Its chat template, which tells how much it can think. */
  template = ''
  private server?: Server
  private n = 0

  async start() {
    this.server = createServer(async (req, res) => {
      let raw = ''
      for await (const c of req) raw += c
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: this.name }] }))
      if (req.url === '/props') return res.end(JSON.stringify({ default_generation_settings: { n_ctx: 64_000 }, modalities: { vision: true }, chat_template: this.template }))
      if (req.method !== 'POST') { res.statusCode = 404; return res.end() }
      const body = JSON.parse(raw)
      this.requests.push(body)
      const guards = !!this.verdict && JSON.stringify(body.messages[0]).includes("You guard a user's computer")
      let r = guards ? this.verdict : this.script.shift() ?? 'Done.'
      if (typeof r === 'function') r = await r(body)
      const send = (o: object) => res.write(`data: ${JSON.stringify(o)}\n\n`)
      for (const share of this.reading.splice(0)) { send({ choices: [{ delta: {} }], prompt_progress: { total: 1000, cache: 0, processed: share * 1000 } }); await new Promise((x) => setTimeout(x, 700)) }
      if (typeof r === 'string') for (const w of r.split(/(?<= )/)) { send({ choices: [{ delta: { content: w } }] }); await new Promise((x) => setTimeout(x, 5)) }
      else if (this.slowly) for (const [index, c] of r.entries()) for (const [i, part] of (JSON.stringify(c.args).match(/[^]{1,12}/g) ?? ['']).entries()) { send({ choices: [{ delta: { tool_calls: [{ index, ...(i ? {} : { id: `c${this.n++}` }), function: { ...(i ? {} : { name: c.tool }), arguments: part } }] } }] }); await new Promise((x) => setTimeout(x, 150)) }
      else r.forEach((c, index) => send({ choices: [{ delta: { tool_calls: [{ index, id: `c${this.n++}`, function: { name: c.tool, arguments: JSON.stringify(c.args) } }] } }] }))
      send({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: raw.length >> 2, completion_tokens: 10 } })
      res.end('data: [DONE]\n\n')
    })
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r))
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }
  stop() { this.server?.close(); this.server?.closeAllConnections() }
  /** Asks the person rather than the model, whose script has no answer for that. */
  settings = () => ({ defaultApprovalMode: 'auto', providers: [{ id: 'fake', name: 'fake', kind: 'llama-server', options: { baseUrl: this.url } }], defaultModel: { providerId: 'fake', model: this.name } })
  lastUser = () => {
    const m = this.requests.at(-1).messages.findLast((x: any) => x.role === 'user')
    return typeof m.content === 'string' ? m.content : m.content[0].text
  }
}
