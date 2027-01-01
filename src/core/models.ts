import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ModelManager } from '../extension-api'
import { type Download, type LlamaVariant, type ModelServer, type ModelsState, type Trial, trialKey } from '../shared/models'
import type { EngineEvent, ModelRef, Settings } from '../shared/types'
import type { Engine } from './engine'
import { backLlama, getLlama, llamaInfo, removeLlama } from './llamaCpp'
import { memoryInfo } from './memory'
import type { ProviderRegistry } from './providers/registry'
import { tryModel } from './trial'

interface Deps { registry: ProviderRegistry; settings(): Settings; save(s: Settings): Promise<void>; emit(e: EngineEvent): void; folder: string; /** The context a model would be used with. */ context(providerId: string, model: string): Promise<number | undefined> }

/** Looks after the models of all servers that allow it. */
/** Undefined for this computer. */
export function hostOf(address: unknown): string | undefined {
  try { const h = new URL(String(address)).hostname; return /^(localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0)$/.test(h) ? undefined : h } catch { return undefined }
}

export class Models {
  private trials?: Record<string, Trial>
  private trying?: AbortController
  private trialFile = () => path.join(this.d.folder, 'trials.json')
  private async tried() { return (this.trials ??= await readFile(this.trialFile(), 'utf8').then((t) => JSON.parse(t) as Record<string, Trial>, (): Record<string, Trial> => ({}))) }
  async try(ref: ModelRef, engine: Pick<Engine, 'turn' | 'modelInfo' | 'settings'>): Promise<Trial> {
    if (this.trying) throw new Error('Another model is being tried out.')
    const stop = (this.trying = new AbortController())
    try {
      const info = await engine.modelInfo(ref).catch(() => undefined), all = await this.tried()
      const trial = await tryModel(engine.turn.bind(engine), ref, { vision: info?.vision, space: engine.settings.modelSettings[`${ref.providerId}/${ref.model}`]?.points ?? engine.settings.coordinateSpace }, (t) => this.d.emit({ type: 'trial', trial: t }), stop.signal)
      if (!trial.error) { all[trialKey(ref)] = trial; await writeFile(this.trialFile(), JSON.stringify(all)) }
      return trial
    } finally { this.trying = undefined; this.changed() }
  }
  stopTrial() { this.trying?.abort() }

  private downloads = new Map<string, Download & { stop: AbortController }>()
  constructor(private d: Deps) {}

  private manager(id: string): ModelManager {
    const config = this.d.settings().providers.find((p) => p.id === id)
    if (!config) throw new Error('This server is not in the settings any more.')
    const m = this.d.registry.get(config, this.d.settings().requestTimeoutSec * 1000).manage
    if (!m) throw new Error(`The models of ${config.name} cannot be looked after from here.`)
    return m
  }
  private needs<K extends keyof ModelManager>(id: string, what: K): NonNullable<ModelManager[K]> {
    const m = this.manager(id), f = m[what]
    if (!f) throw new Error('This server does not allow that.')
    return (f as (...a: unknown[]) => unknown).bind(m) as NonNullable<ModelManager[K]>
  }

  async state(): Promise<ModelsState> {
    const servers = this.d.settings().providers.map(async (p): Promise<ModelServer | undefined> => {
      const of = { id: p.id, name: p.name, kind: p.kind, own: p.kind === 'llama-server' && p.options.run === 'start', elsewhere: p.options.run === 'start' ? undefined : hostOf(p.options.baseUrl) }
      try {
        const m = this.d.registry.get(p, this.d.settings().requestTimeoutSec * 1000).manage
        if (!m) return undefined
        const can = { load: !!m.load, unload: !!m.unload, remove: !!m.remove, find: !!m.find && !!m.download, log: !!m.log, access: !!m.access }
        try { return { ...of, source: m.source, can, models: (await m.list(AbortSignal.timeout(30_000))).toSorted((a, b) => Number(b.state !== 'stored') - Number(a.state !== 'stored') || (a.name ?? a.id).localeCompare(b.name ?? b.id)) } } catch (e) { return { ...of, source: m.source, can, models: [], error: (e as Error).message } }
      } catch (e) { return { ...of, can: { load: false, unload: false, remove: false, find: false, log: false }, models: [], error: (e as Error).message } }
    })
    return { servers: (await Promise.all(servers)).filter((s) => !!s), trials: await this.tried(), memory: await memoryInfo(this.d.folder), downloads: this.list(), llama: await llamaInfo() }
  }
  private list = (): Download[] => [...this.downloads.values()].map(({ stop: _, ...d }) => d)
  private changed() { this.d.emit({ type: 'models' }) }

  async act(id: string, what: 'load' | 'unload' | 'remove', model: string) {
    if (what === 'load') await this.needs(id, 'load')(model, { context: await this.d.context(id, model) })
    else if (what === 'unload') await this.needs(id, 'unload')(model)
    else await this.options(id, await this.needs(id, 'remove')(model))
    this.changed()
  }
  /** Gives back all the memory that models hold, where a server allows it. */
  async free(): Promise<number> {
    const all = await Promise.all(this.d.settings().providers.map(async (p) => {
      try {
        const m = this.d.registry.get(p, this.d.settings().requestTimeoutSec * 1000).manage
        if (!m?.unload) return 0
        const held = (await m.list(AbortSignal.timeout(10_000))).filter((x) => x.state !== 'stored')
        for (const x of held) await m.unload(x.id)
        return held.length
      } catch { return 0 }
    }))
    this.changed()
    return all.reduce((a, b) => a + b, 0)
  }
  find = (id: string, words: string) => this.needs(id, 'find')(words.trim().slice(0, 100))
  sizes = (id: string, family: string) => this.needs(id, 'sizes')(family)
  access = (id: string) => { const m = this.manager(id); if (!m.access) throw new Error('This server is not started by Zeroth.'); return m.access() }
  log = (id: string) => this.manager(id).log?.() ?? ''

  /** Some servers keep the list of their models in their options. */
  private async options(id: string, change: void | object) {
    if (!change) return
    const s = this.d.settings()
    await this.d.save({ ...s, providers: s.providers.map((p) => (p.id === id ? { ...p, options: { ...p.options, ...change } } : p)) })
  }
  private begin(key: string, of: Pick<Download, 'providerId' | 'id' | 'name'>, job: (step: (done: number, total: number) => void, signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.downloads.get(key)?.state === 'running') return Promise.resolve()
    const d: Download & { stop: AbortController } = { key, ...of, done: 0, total: 0, state: 'running', stop: new AbortController() }
    this.downloads.delete(key)
    this.downloads.set(key, d)
    let told = 0
    const tell = () => { told = Date.now(); this.d.emit({ type: 'downloads', downloads: this.list() }) }
    tell()
    const run = job((done, total) => { d.done = done; d.total = total; if (Date.now() - told > 400) tell() }, d.stop.signal)
    void run.then(() => { d.state = 'done' }, (e: Error) => { if (d.stop.signal.aborted) this.downloads.delete(key); else { d.state = 'failed'; d.error = e.message } })
      .then(() => { tell(); this.changed() })
    return run
  }
  /** Listed among the downloads, so that it can be followed and stopped anywhere. */
  extension = (id: string, name: string, job: (signal: AbortSignal) => Promise<void>) => this.begin(`extension:${id}`, { id, name }, (_, signal) => job(signal))
  get(id: string, model: string, name: string) {
    const fetch = this.needs(id, 'download')
    void this.begin(`${id} ${model}`, { providerId: id, id: model, name: name.slice(0, 200) }, async (step, signal) => this.options(id, await fetch(model, step, signal)))
  }
  /** Stops it, or takes a finished one off the list. */
  stop(key: string) {
    const d = this.downloads.get(key)
    if (d?.state === 'running') return d.stop.abort()
    this.downloads.delete(key)
    this.d.emit({ type: 'downloads', downloads: this.list() })
  }
  async llama(what: 'back' | 'remove' | LlamaVariant) {
    if (what !== 'back' && what !== 'remove') return void this.begin('llama.cpp', { id: 'llama.cpp', name: 'llama.cpp' }, async (step, signal) => { await getLlama(what, step, signal, this.restart) })
    // A program cannot be moved while it runs, at least on Windows.
    await this.restart()
    await (what === 'back' ? backLlama() : removeLlama())
    this.changed()
  }
  private restart = () => this.d.registry.retain(this.d.settings().providers.filter((p) => !(p.kind === 'llama-server' && p.options.run === 'start')).map((p) => p.id))
  close() { this.stopTrial(); for (const d of this.downloads.values()) d.stop.abort() }
}
