import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Recording } from '../shared/types'

const MAX_FRAMES = 1500, MIN_GAP = 200, KEEP = 5

/** Films what the agent does in the browser: pictures with their times, in a folder per run. */
export class Recorder {
  private times: number[] = []
  private last = 0
  private writing: Promise<unknown> = Promise.resolve()
  private constructor(private dir: string) {}

  static async start(root: string): Promise<Recorder> {
    const dir = path.join(root, String(Date.now()))
    await mkdir(dir, { recursive: true })
    return new Recorder(dir)
  }
  frame(jpeg: string) {
    const now = Date.now()
    if (now - this.last < MIN_GAP || this.times.length >= MAX_FRAMES) return
    this.last = now
    const n = this.times.push(now) - 1
    this.writing = this.writing.then(() => writeFile(path.join(this.dir, `${n}.jpg`), Buffer.from(jpeg, 'base64'))).catch(() => {})
  }
  async stop() {
    this.times.push(Date.now())
    await this.writing
    // A single picture is no film.
    if (this.times.length < 3) return rm(this.dir, { recursive: true, force: true })
    await writeFile(path.join(this.dir, 'index.json'), JSON.stringify(this.times.map((t) => t - this.times[0]!)))
    const root = path.dirname(this.dir)
    for (const old of (await names(root)).slice(KEEP)) await rm(path.join(root, old), { recursive: true, force: true })
  }
}

const names = async (root: string) => (await readdir(root).catch(() => [])).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(b) - Number(a))
const checked = (id: string) => { if (!/^\d+$/.test(id)) throw new Error('No such recording'); return id }

export async function listRecordings(root: string): Promise<Recording[]> {
  const all = await Promise.all((await names(root)).map(async (id) => {
    const times = await readFile(path.join(root, id, 'index.json'), 'utf8').then((s) => JSON.parse(s) as number[], () => undefined)
    // The last time is the end, not a picture.
    return times && { id, at: Number(id), times }
  }))
  return all.filter((r) => !!r)
}
export const recordingFrame = async (root: string, id: string, n: number) => (await readFile(path.join(root, checked(id), `${Math.trunc(n)}.jpg`))).toString('base64')
