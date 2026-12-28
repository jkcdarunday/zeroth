import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { VoiceTake } from '../shared/types'

const KEPT = 20

/** What the user said lately, so that a failed or misheard message is not lost. */
export class Takes {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private dir: string) {}

  private at = (id: string) => { if (!/^[\w-]+$/.test(id)) throw new Error('There is no such recording.'); return path.join(this.dir, `${id}.wav`) }
  private index = () => path.join(this.dir, 'index.json')
  async list(): Promise<VoiceTake[]> {
    return JSON.parse(await readFile(this.index(), 'utf8').catch(() => '[]')) as VoiceTake[]
  }
  private change(fn: (list: VoiceTake[]) => VoiceTake[]): Promise<void> {
    const job = this.queue.then(async () => {
      const before = await this.list(), after = fn(before).slice(0, KEPT)
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      await writeFile(this.index(), JSON.stringify(after), { mode: 0o600 })
      for (const t of before) if (!after.some((x) => x.id === t.id)) await rm(this.at(t.id), { force: true })
    })
    this.queue = job.catch(() => {})
    return job
  }

  /** Keeps the sound before it is turned into text, so that it survives a failure. */
  async run(wav: Buffer, keep: boolean, read: (wav: Buffer) => Promise<string>): Promise<string> {
    if (!keep) return read(wav)
    const id = randomUUID()
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writeFile(this.at(id), wav, { mode: 0o600 })
    await this.change((l) => [{ id, at: Date.now() }, ...l])
    return this.read(id, wav, read)
  }
  async again(id: string, read: (wav: Buffer) => Promise<string>): Promise<string> {
    return this.read(id, await this.sound(id), read)
  }
  private async read(id: string, wav: Buffer, read: (wav: Buffer) => Promise<string>): Promise<string> {
    const note = (p: Partial<VoiceTake>) => this.change((l) => l.map((t) => (t.id === id ? { id, at: t.at, ...p } : t)))
    try {
      const text = await read(wav)
      await note(text ? { text } : { error: 'No words were heard.' })
      return text
    } catch (e) { await note({ error: (e as Error).message }); throw e }
  }
  async sound(id: string): Promise<Buffer> {
    return readFile(this.at(id)).catch(() => { throw new Error('This recording is gone.') })
  }
  forget(id: string): Promise<void> {
    return this.change((l) => (id === 'all' ? [] : l.filter((t) => t.id !== id)))
  }
}
