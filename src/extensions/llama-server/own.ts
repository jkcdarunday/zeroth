import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ModelManager, Options, Program, ProviderHost } from '../../extension-api'
import { freePort, nap, tail, words } from '../../extension-api/programs'

export interface RouterModel {
  id: string; context_length?: number; can_remove?: boolean; architecture?: { input_modalities?: string[] }
  status?: { value: string; args?: string[] }
}
interface Device { kind: string; model: number; context: number; compute: number }
interface Live { progress?: number; memory?: Device[] }
type Bringing = { type: 'progress'; done: number; total: number; what?: 'loading' }

/** A llama-server that Zeroth starts, in the mode where it has several models and reads them in when they are asked for. */
export class OwnServer {
  private going?: Promise<{ base: string; headers: Record<string, string>; program: Program }>
  private live = new Map<string, Live>()
  private written = ''
  private shut = false
  private last?: Program
  /** Where the models lie, as the server said last. */
  private files = new Map<string, string>()
  readonly folder: string
  constructor(private options: Options, private host: ProviderHost) { this.folder = String(options.folder ?? '').trim() || host.models }

  private settings() {
    const usual = Number(this.options.context) || 32_768, slots = Math.max(1, Number(this.options.parallel) || 1)
    const own = Object.entries(this.host.contexts()).filter(([id, n]) => n > 0 && !/[\]\n]/.test(id))
    const sections = new Map(own.map(([id, n]) => [id, [`c = ${n * slots}`]]))
    for (const [id, draft] of Object.entries(this.host.drafts?.() ?? {})) {
      const file = this.files.get(draft), lines = draft === 'text' ? ['spec-type = ngram-mod'] : file && draft !== id && !/\n/.test(file) ? ['spec-type = draft-simple', `spec-draft-model = ${file}`] : []
      if (lines.length && !/[\]\n]/.test(id)) sections.set(id, [...(sections.get(id) ?? []), ...lines])
    }
    return ['version = 1', '[*]', `c = ${usual * slots}`, ...[...sections].flatMap(([id, lines]) => [`[${id}]`, ...lines]), ''].join('\n')
  }
  private get file() { return path.join(this.host.models, 'settings.ini') }

  async ready() {
    if (this.shut) throw new Error('This server was closed.')
    const now = await (this.going ??= this.start())
    if (now.program.running) return now
    this.going = undefined
    return (this.going = this.start())
  }
  private start() {
    const job = (async () => {
      const program = String(this.options.program ?? '').trim() || this.host.which('llama-server')
      if (!program || (path.isAbsolute(program) && !existsSync(program))) throw Object.assign(new Error(program ? `${program} does not exist.` : 'llama.cpp is not installed. Fetch it on the page Models, or name the program in the settings of this server.'), { code: 'NO_PROGRAM' })
      await mkdir(this.folder, { recursive: true }); await mkdir(this.host.models, { recursive: true })
      await writeFile(this.file, (this.written = this.settings()))
      const port = Number(this.options.port) || await freePort(), key = String(this.options.key ?? '').trim() || randomBytes(24).toString('hex'), idle = Math.round(Number(this.options.idle ?? 15) * 60)
      const run = this.host.run(program, [
        '--host', '127.0.0.1', '--port', String(port), '--models-dir', this.folder, '--models-preset', this.file, '--models-max', '1',
        '--parallel', String(Math.max(1, Number(this.options.parallel) || 1)), ...(idle > 0 ? ['--sleep-idle-seconds', String(idle)] : []), ...words(String(this.options.args ?? '')),
      ], { LLAMA_API_KEY: key })
      this.last = run
      const base = `http://127.0.0.1:${port}`, headers = { authorization: `Bearer ${key}` }
      for (const until = Date.now() + 30_000; ;) {
        if (!run.running) throw new Error(`llama-server did not start. ${tail(run.log())}`)
        if (await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)) break
        if (Date.now() > until) { await run.stop(); throw new Error(`llama-server does not answer. ${tail(run.log())}`) }
        await nap(100)
      }
      void this.watch(base, headers, run)
      return { base, headers, program: run }
    })()
    job.catch(() => { this.going = undefined })
    return job
  }
  /** Hears how far a model is read in, and how much memory it took. */
  private async watch(base: string, headers: Record<string, string>, run: Program) {
    const gone = new AbortController()
    void run.ended.then(() => gone.abort())
    while (run.running) {
      try {
        for await (const line of this.host.streamLines(`${base}/models/sse`, { headers }, gone.signal)) {
          if (!line.startsWith('data:')) continue
          const { model, data } = JSON.parse(line.slice(5)) as { model: string; data?: { status?: string; progress?: { value?: number; current?: string; stages?: string[] }; memory?: { devices?: Device[] } } }
          const p = data?.progress, at = p ? Math.max(0, p.stages?.indexOf(p.current ?? '') ?? 0) : 0
          if (data?.status === 'loading') this.live.set(model, { progress: p ? (at + (p.value ?? 0)) / Math.max(1, p.stages?.length ?? 1) : 0 })
          else if (data?.status === 'loaded') this.live.set(model, { memory: data.memory?.devices ?? this.live.get(model)?.memory })
          else if (data?.status === 'unloaded') this.live.delete(model)
        }
      } catch { /* asked again below */ }
      if (run.running) await nap(1000)
    }
    this.live.clear()
  }

  async models(signal?: AbortSignal): Promise<RouterModel[]> {
    const { base, headers } = await this.ready()
    // A setting keeps the name of a model in the list even when its file is gone.
    const get = async (query = '') => (await this.host.getJson<{ data: RouterModel[] }>(`${base}/models${query}`, { headers, signal })).data.filter((m) => m.can_remove || m.status?.args?.some((a) => a.startsWith('--hf-')) || existsSync(fileOf(m) ?? ''))
    const now = await get()
    for (const m of now) { const f = fileOf(m); if (f) this.files.set(m.id, f) }
    const wanted = this.settings()
    if (wanted === this.written) return now
    await writeFile(this.file, (this.written = wanted))
    // It lets go of models whose settings changed.
    return get('?reload=1')
  }
  async reload() { const { base, headers } = await this.ready(); await this.host.getJson(`${base}/models?reload=1`, { headers }) }
  private async post(what: 'load' | 'unload', model: string, signal?: AbortSignal) {
    const { base, headers } = await this.ready()
    const res = await fetch(`${base}/models/${what}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ model }), signal })
    if (!res.ok) throw new Error(((await res.json().catch(() => undefined)) as { error?: { message?: string } } | undefined)?.error?.message ?? `llama-server answered ${res.status}.`)
  }
  async unload(id: string) {
    if ((await this.stateOf(id)) === 'unloaded') return
    await this.post('unload', id)
    for (let i = 0; i < 50 && (await this.stateOf(id)) !== 'unloaded'; i++) await nap(100)
  }
  private stateOf = async (id: string, signal?: AbortSignal) => { const { base, headers } = await this.ready(); return (await this.host.getJson<{ data: RouterModel[] }>(`${base}/models`, { headers, signal })).data.find((m) => m.id === id)?.status?.value }

  /** Reads a model in, and says how far it is. Large ones take a while, in which the server would say nothing. */
  async *bring(id: string, signal?: AbortSignal): AsyncGenerator<Bringing> {
    const { program } = await this.ready()
    let state = await this.stateOf(id, signal)
    if (state === undefined) throw new Error(`${id} is not there any more.`)
    if (state === 'loaded' || state === 'sleeping') return
    if (state !== 'loading') await this.post('load', id, signal)
    for (;;) {
      signal?.throwIfAborted()
      if (!program.running) throw new Error(`llama-server ended. ${tail(program.log())}`)
      state = await this.stateOf(id, signal)
      if (state === 'loaded' || state === 'sleeping') return yield { type: 'progress', done: 0, total: 0 }
      if (state !== 'loading') throw new Error(`The model could not be loaded. ${tail(program.log())}`)
      yield { type: 'progress', what: 'loading', done: Math.round((this.live.get(id)?.progress ?? 0) * 1000), total: 1000 }
      await nap(250)
    }
  }

  manage: ModelManager = {
    source: 'Hugging Face',
    list: async (signal) => Promise.all((await this.models(signal)).map(async (m) => {
      const args = m.status?.args ?? [], of = (k: string) => args[args.indexOf(k) + 1], main = args.includes('--model') ? of('--model')! : undefined, eye = args.includes('--mmproj') ? of('--mmproj')! : undefined
      const memory = this.live.get(m.id)?.memory, sum = (list: Device[]) => list.reduce((n, d) => n + d.model + d.context + d.compute, 0)
      const state = m.status?.value
      return {
        id: m.id, bytes: main ? (await sizeOf(main)) + (eye ? await sizeOf(eye) : 0) || undefined : undefined,
        state: state === 'loaded' || state === 'loading' || state === 'sleeping' ? state : 'stored' as const,
        memory: memory && sum(memory), graphics: memory && sum(memory.filter((d) => d.kind !== 'host' && d.kind !== 'buffer_type')),
        context: m.context_length, vision: m.architecture?.input_modalities?.includes('image'),
        removable: !!m.can_remove || (!!main && inside(this.folder, main)),
      }
    })),
    load: async (id, { signal }) => { for await (const _ of this.bring(id, signal)); },
    unload: (id) => this.unload(id),
    remove: async (id) => {
      const m = (await this.models()).find((x) => x.id === id), args = m?.status?.args ?? [], main = args[args.indexOf('--model') + 1]
      if (!m) return
      if (m.status?.value !== 'unloaded') await this.unload(id)
      if (m.can_remove) {
        const { base, headers } = await this.ready(), res = await fetch(`${base}/models?model=${encodeURIComponent(id)}`, { method: 'DELETE', headers })
        if (!res.ok) throw new Error(`llama-server could not delete it (${res.status}).`)
        return
      }
      if (!args.includes('--model') || !main || !inside(this.folder, main)) throw new Error('Its file is not in the models folder, so Zeroth leaves it alone.')
      for (const f of await parts(main)) await rm(f, { force: true })
      const dir = path.dirname(path.resolve(main))
      // The part that sees pictures lies next to it and is of no use alone.
      if (dir !== path.resolve(this.folder)) {
        const rest = await readdir(dir)
        if (rest.every((f) => /mmproj.*\.gguf$/i.test(f))) await rm(dir, { recursive: true, force: true })
      }
      await this.reload()
    },
    find: (q, signal) => this.host.hub.find(q, signal),
    sizes: (family, signal) => this.host.hub.sizes(family, signal),
    download: async (id, step, signal) => {
      const at = id.indexOf(':'), one = (await this.host.hub.sizes(id.slice(0, at), signal)).find((x) => x.id === id)
      if (!one) throw new Error('This size is not there any more.')
      const name = path.basename(id.slice(at + 1)), temp = path.join(this.folder, '.downloads', name), place = path.join(this.folder, name)
      if (existsSync(place)) throw new Error('It is there already.')
      let before = 0
      for (const f of one.files) {
        const to = path.join(temp, path.basename(f.path))
        if ((await stat(to).catch(() => undefined))?.size !== f.bytes) await this.host.fetchFile(f.url, to, { bytes: f.bytes, sha256: f.sha256, signal, step: (done) => step(before + done, one.bytes) })
        before += f.bytes
      }
      await rename(temp, place)
      await this.reload()
    },
    access: async () => { const { base, headers } = await this.ready(); return { url: `${base}/v1`, key: headers.authorization!.slice(7) } },
    log: () => this.last?.log() ?? '',
  }

  async stop() { this.shut = true; await this.going?.then((x) => x.program.stop(), () => {}) }
}

const fileOf = (m: RouterModel) => { const args = m.status?.args ?? [], at = args.indexOf('--model'); return at < 0 ? undefined : args[at + 1] }
const inside = (dir: string, file: string) => { const r = path.relative(path.resolve(dir), path.resolve(file)); return !!r && !r.startsWith('..') && !path.isAbsolute(r) }
/** All parts of a model that is split over several files. */
async function parts(file: string) {
  const m = /^(.*-)\d{5}(-of-\d{5}\.gguf)$/i.exec(path.basename(file))
  if (!m) return [file]
  return (await readdir(path.dirname(file)).catch(() => [])).filter((f) => f.startsWith(m[1]!) && f.endsWith(m[2]!)).map((f) => path.join(path.dirname(file), f))
}
const sizeOf = async (file: string) => (await Promise.all((await parts(file)).map((f) => stat(f).then((s) => s.size, () => 0)))).reduce((a, b) => a + b, 0)
