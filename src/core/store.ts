import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import { unknownSettings, withDefaults } from './defaults'
import type { LaterMerge, Memory, Settings, Statistics, Thread } from '../shared/types'
import { type Vault, sealed, unsealed } from './vault'

/** Plain JSON files, written atomically: settings.json and threads/<id>.json. */
export class Store {
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private pending = new Map<string, Thread>()
  private writes: Promise<unknown> = Promise.resolve()

  /** Something the user should hear about after the start. */
  problem?: string
  /** Settings in the file that mean nothing here. */
  unknown: string[] = []

  constructor(private dir: string, private vault?: Vault) {}

  private file(id: string) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Bad thread id')
    return path.join(this.dir, 'threads', `${id}.json`)
  }

  private write(file: string, value: unknown): Promise<void> {
    return this.queue(() => this.put(file, JSON.stringify(value)))
  }
  private queue<T>(work: () => Promise<T>): Promise<T> {
    const job = this.writes.then(work)
    this.writes = job.catch((e) => console.error('store write failed', e))
    return job
  }
  private async put(file: string, text: string) {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(`${file}.tmp`, text, { mode: 0o600 })
    await rename(`${file}.tmp`, file)
  }

  private get settingsFile() { return path.join(this.dir, 'settings.json') }
  /** The settings file as it was last read or written here. Anything else in it was written by the user. */
  private seen?: string
  /** What the user changed in the file since then, unless it cannot be read at the moment. */
  editedSettings(defaults: Settings): Promise<Partial<Settings> | undefined> {
    return this.queue(async () => {
      const text = await readFile(this.settingsFile, 'utf8').catch(() => undefined)
      if (text === undefined || this.seen === undefined || text === this.seen) return undefined
      try {
        const now = JSON.parse(text) as Record<string, unknown>, before = JSON.parse(this.seen) as Record<string, unknown>, all = this.parsed(text, defaults)
        this.seen = text
        const keys = [...new Set([...Object.keys(now), ...Object.keys(before)])].filter((k) => k in all && JSON.stringify(now[k]) !== JSON.stringify(before[k]))
        return Object.fromEntries(keys.map((k) => [k, all[k as keyof Settings]])) as Partial<Settings>
      } catch { return undefined }
    })
  }

  async loadSettings(defaults: Settings): Promise<Settings> {
    const text = await readFile(this.settingsFile, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e })
    this.seen = text ?? '{}'
    if (text === undefined) return defaults
    try { return this.parsed(text, defaults) } catch (e) {
      this.problem = `The settings could not be read (${(e as Error).message}), so the usual ones are used. The old file is kept as ${await this.aside()}.`
      return defaults
    }
  }
  /** Kept aside, because the next change would write over it. */
  private async aside() {
    const to = `${this.settingsFile}.broken-${Date.now()}`
    await rename(this.settingsFile, to)
    return to
  }
  private parsed(text: string, defaults: Settings): Settings {
    // `background` was off unless somebody found it, and every file has it. `keepRunning` starts anew.
    const { sites, background: _, maxContext, ...kept } = JSON.parse(text) as Partial<Settings> & { background?: boolean; maxContext?: number; sites?: { allow: string[]; block: string[] } }
    const settings = unsealed(withDefaults(kept, defaults), this.vault)
    this.unknown = unknownSettings(kept)
    // Until 0.0.3 every file had a limit of 131,072 tokens, whether somebody wanted one or not.
    if (maxContext && maxContext !== 131_072 && kept.contextLimit === undefined) settings.contextLimit = maxContext
    // Until December 2026 there was one list of allowed and one of blocked sites.
    if (sites && !kept.siteRules) settings.siteRules = { ...defaults.siteRules, sites: [...sites.block.map((host) => ({ host, browse: 'block' as const })), ...sites.allow.map((host) => ({ host, browse: 'allow' as const }))] }
    return settings
  }
  saveSettings(settings: Settings) {
    // In lines, since people read and change this file.
    const text = JSON.stringify(sealed(settings, this.vault), null, 2)
    return this.queue(async () => {
      const there = await readFile(this.settingsFile, 'utf8').catch(() => undefined)
      if (there !== undefined && there !== this.seen) try { JSON.parse(there) } catch { await this.aside() }
      await this.put(this.settingsFile, text)
      this.seen = text
    })
  }

  async loadStats(): Promise<Statistics> {
    try { return JSON.parse(await readFile(path.join(this.dir, 'statistics.json'), 'utf8')) } catch { return { days: {} } }
  }
  private statsTimer?: ReturnType<typeof setTimeout>
  private stats?: Statistics
  saveStats(stats: Statistics) {
    this.stats = stats
    this.statsTimer ??= setTimeout(() => this.flushStats(), 5000)
  }
  private flushStats() {
    clearTimeout(this.statsTimer)
    this.statsTimer = undefined
    if (this.stats) this.write(path.join(this.dir, 'statistics.json'), this.stats).catch(() => {})
    this.stats = undefined
  }

  async loadImported(): Promise<string[]> {
    try { return JSON.parse(await readFile(path.join(this.dir, 'imported.json'), 'utf8')) } catch { return [] }
  }
  saveImported = (ids: string[]) => void this.write(path.join(this.dir, 'imported.json'), ids).catch(() => {})
  async loadMerges(): Promise<LaterMerge[]> {
    try { return JSON.parse(await readFile(path.join(this.dir, 'merges.json'), 'utf8')) } catch { return [] }
  }
  saveMerges = (list: LaterMerge[]) => void this.write(path.join(this.dir, 'merges.json'), list).catch(() => {})
  async loadMemories(): Promise<Memory[]> {
    try { return JSON.parse(await readFile(path.join(this.dir, 'memories.json'), 'utf8')) } catch { return [] }
  }
  saveMemories = (list: Memory[]) => void this.write(path.join(this.dir, 'memories.json'), list).catch(() => {})

  async loadThreads(): Promise<Thread[]> {
    const names = await readdir(path.join(this.dir, 'threads')).catch((): string[] => [])
    // Both exist only when a write was cut short; the plain one is newer.
    const files = names.filter((n) => n.endsWith('.json') || (n.endsWith('.json.gz') && !names.includes(n.slice(0, -3))))
    const threads = await Promise.all(files.map(async (n) => {
      try {
        const raw = await readFile(path.join(this.dir, 'threads', n))
        return JSON.parse((n.endsWith('.gz') ? await promisify(gunzip)(raw) : raw).toString('utf8')) as Thread
      } catch (e) {
        console.error(`skipping unreadable thread ${n}`, e)
        return undefined
      }
    }))
    return threads.filter((t) => t !== undefined)
  }

  saveThread(thread: Thread): void {
    if (thread.temporary) return
    this.pending.set(thread.id, thread)
    if (this.timers.has(thread.id)) return
    this.timers.set(thread.id, setTimeout(() => this.flushOne(thread.id), 400))
  }
  private flushOne(id: string) {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    const thread = this.pending.get(id)
    this.pending.delete(id)
    if (thread) this.write(this.file(id), thread).then(() => rm(`${this.file(id)}.gz`, { force: true })).catch(() => {})
  }
  /** Packs the file of a thread that nobody has touched for long. The next change writes it plainly again. */
  async pack(id: string) {
    const file = this.file(id)
    const job = this.writes.then(async () => {
      const raw = await readFile(file).catch(() => undefined)
      if (!raw || this.pending.has(id)) return
      await writeFile(`${file}.gz.tmp`, await promisify(gzip)(raw), { mode: 0o600 })
      await rename(`${file}.gz.tmp`, `${file}.gz`)
      await rm(file)
    })
    this.writes = job.catch((e) => console.error('packing failed', e))
    await this.writes
  }
  async flush() {
    this.flushStats()
    for (const id of [...this.pending.keys()]) this.flushOne(id)
    await this.writes
  }

  async deleteThread(id: string) {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    this.pending.delete(id)
    await this.writes
    await Promise.all([rm(this.file(id), { force: true }), rm(`${this.file(id)}.gz`, { force: true })])
  }
}
