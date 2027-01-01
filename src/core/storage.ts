import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { StorageInfo, Thread } from '../shared/types'

/** Bytes in a folder or file. Links are not followed, and what cannot be read counts as nothing. */
export async function sizeOf(at: string): Promise<number> {
  const info = await lstat(at).catch(() => undefined)
  if (!info) return 0
  if (!info.isDirectory()) return info.size
  let sum = 0
  for (const name of await readdir(at).catch(() => [])) sum += await sizeOf(path.join(at, name))
  return sum
}

const KINDS: Record<string, keyof StorageInfo['kinds']> = { threads: 'chats', chats: 'chats', worktrees: 'copies', recordings: 'recordings', downloads: 'recordings', voice: 'recordings', plugins: 'plugins', catalogues: 'plugins', skills: 'plugins', extensions: 'plugins', browser: 'browser', Partitions: 'browser' }

/** What Zeroth keeps on this computer. `folders` are places outside of its own folder. */
export async function measure(data: string, folders: { name: string; path: string; kind: keyof StorageInfo['kinds'] }[], threads: Thread[], busy: (id: string) => boolean): Promise<StorageInfo> {
  const kinds: StorageInfo['kinds'] = { chats: 0, copies: 0, browser: 0, recordings: 0, plugins: 0, programs: 0, other: 0 }
  let own = 0, said = 0
  for (const name of await readdir(data).catch(() => [])) {
    const size = await sizeOf(path.join(data, name))
    kinds[KINDS[name] ?? 'other'] += size
    own += size
    if (name === 'threads') said = size
  }
  const outside = await Promise.all(folders.filter((f) => path.relative(data, f.path).startsWith('..')).map(async (f) => ({ ...f, size: await sizeOf(f.path) })))
  for (const f of outside) kinds[f.kind] += f.size
  const copies = await Promise.all(threads.filter((t) => t.worktree && !t.worktree.saved).map(async (t) => (
    { threadId: t.id, title: t.title, project: t.project, path: t.worktree!.root, size: await sizeOf(t.worktree!.root), usedAt: t.updatedAt, busy: busy(t.id) })))
  const files = await Promise.all(threads.map(async (t) => ({ id: t.id, size: (await sizeOf(path.join(data, 'threads', `${t.id}.json`))) + (await sizeOf(path.join(data, 'threads', `${t.id}.json.gz`))) + (await sizeOf(path.join(data, 'recordings', t.id))) })))
  return {
    total: Object.values(kinds).reduce((a, b) => a + b, 0), kinds, said, files: kinds.chats - said,
    folders: [{ name: 'Data of Zeroth', path: data, size: own }, ...outside.filter((f) => f.size).map(({ kind: _, ...f }) => f)],
    copies: copies.sort((a, b) => b.usedAt - a.usedAt), threads: files.sort((a, b) => b.size - a.size),
  }
}
