import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { MadeThing, Thread } from '../shared/types'

/** Files to look at rather than to compare. */
const DOCUMENT = /\.(html?|md|pdf|docx|xlsx|pptx|csv|tsv|ipynb|tex|svg|png|jpe?g|webp|gif|mp3|wav|mp4|webm)$/i
const PLAIN = /(^|\/)(README|AGENTS|CHANGELOG|SKILL)\.md$/i
const KEEP = 60

/** What the agents of all threads wrote, the latest first. Files that are gone are left out. */
export async function library(threads: Thread[]): Promise<MadeThing[]> {
  const all = new Map<string, MadeThing>()
  for (const t of threads) {
    const good = new Set(t.messages.filter((m) => m.role === 'tool' && !m.isError).map((m) => m.toolCallId))
    for (const m of t.messages) for (const c of m.toolCalls ?? []) {
      const file = c.args.path
      if (!['write_file', 'edit_file', 'make_document', 'generate_image'].includes(c.name) || typeof file !== 'string' || !good.has(c.id) || !DOCUMENT.test(file) || PLAIN.test(file)) continue
      const abs = path.resolve(t.workspace, file), was = all.get(abs)
      // Changing a file that was there before does not make it a work of the agent.
      if (!was && c.name === 'edit_file') continue
      if (!was || was.at < m.createdAt) all.set(abs, { threadId: t.id, title: t.title, project: t.loose ? '' : t.project, path: file, at: m.createdAt })
    }
  }
  const there = await Promise.all([...all].map(async ([abs, x]) => ((await stat(abs).catch(() => undefined))?.isFile() ? x : undefined)))
  return there.filter((x) => !!x).sort((a, b) => b.at - a.at).slice(0, 2000)
}

/** Earlier states of documents that agents wrote, whether or not the folder is under git. */
export class Versions {
  constructor(private root: string) {}
  private dir = (threadId: string, abs: string) => path.join(this.root, threadId.replace(/[^\w-]/g, ''), createHash('sha256').update(abs).digest('hex').slice(0, 20))

  async keep(threadId: string, abs: string) {
    if (!DOCUMENT.test(abs)) return
    const info = await stat(abs).catch(() => undefined)
    if (!info?.isFile() || info.size > 5e6) return
    const dir = this.dir(threadId, abs), now = await readFile(abs), have = await this.list(threadId, abs), last = have.at(-1)
    if (last && (await readFile(path.join(dir, String(last)))).equals(now)) return
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeFile(path.join(dir, String(Date.now())), now)
    for (const old of have.slice(0, Math.max(0, have.length + 1 - KEEP))) await rm(path.join(dir, String(old)), { force: true })
  }
  /** When each was made, the oldest first. */
  list = async (threadId: string, abs: string): Promise<number[]> => (await readdir(this.dir(threadId, abs)).catch(() => [])).map(Number).filter((n) => n > 0).sort((a, b) => a - b)
  read = (threadId: string, abs: string, at: number) => readFile(path.join(this.dir(threadId, abs), String(Math.trunc(at))))
  drop = (threadId: string) => rm(path.join(this.root, threadId.replace(/[^\w-]/g, '') || 'none'), { recursive: true, force: true })
}
