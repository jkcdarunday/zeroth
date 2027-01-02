import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { TextHit } from '../shared/api'
import type { ImageData } from '../shared/types'
import { git, repoRoot } from './git'
import { locate } from './tools/paths'
import { gitTool } from './windows'
import { exec } from './tools/sandbox'

export const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
}
/** What the interface can show as well, though models do not take it. */
export const SHOWN_TYPES: Record<string, string> = { ...IMAGE_TYPES, '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon' }

const cache = new Map<string, { at: number; files: Promise<string[]> }>()
function allFiles(workspace: string): Promise<string[]> {
  const hit = cache.get(workspace)
  if (hit && Date.now() - hit.at < 5000) return hit.files
  const files = (async () => {
    if (await repoRoot(workspace)) {
      return [...new Set((await git(workspace, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0').filter(Boolean))]
    }
    const r = await exec(['rg', ['--files', '--null']], { cwd: workspace, signal: AbortSignal.timeout(5000), timeoutMs: 5000, maxBytes: 4e6 })
    return r.output.split('\0').filter(Boolean)
  })()
  cache.set(workspace, { at: Date.now(), files })
  files.catch(() => cache.delete(workspace))
  return files
}

/** Best matches first: name starts with it, name contains it, path contains it, letters in order. */
const parents = (files: string[]) => [...new Set(files.flatMap((f) => { const parts = f.split('/').slice(0, -1); return parts.map((_, i) => `${parts.slice(0, i + 1).join('/')}/`) }))]
export async function findFiles(workspace: string, query: string, folders = false): Promise<string[]> {
  const q = query.toLowerCase()
  const inOrder = new RegExp([...q].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'))
  const rank = (f: string) => {
    const full = f.toLowerCase(), name = path.basename(full)
    return name.startsWith(q) ? 0 : name.includes(q) ? 1 : full.includes(q) ? 2 : inOrder.test(full) ? 3 : 9
  }
  const files = await allFiles(workspace)
  return (folders ? [...files, ...parents(files)] : files).map((f) => ({ f, r: rank(f) })).filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.f.length - b.f.length || a.f.localeCompare(b.f)).slice(0, 12).map((x) => x.f)
}

/** Files of the main folder by relative path, those of further folders by full path. */
export async function findInFolders(workspace: string, folders: string[], query: string, dirs = false): Promise<string[]> {
  const [own, ...others] = await Promise.all([findFiles(workspace, query, dirs), ...folders.map(async (dir) => (await findFiles(dir, query).catch(() => [])).map((f) => path.join(dir, f)))])
  return [...own!.slice(0, others.some((o) => o.length) ? 8 : 12), ...others.flat()].slice(0, 12)
}

/** Lines that contain a text, letter case aside. */
export async function findText(workspace: string, folders: string[], text: string): Promise<TextHit[]> {
  if (text.trim().length < 2) return []
  const look = async (dir: string, own: boolean): Promise<TextHit[]> => {
    const signal = AbortSignal.timeout(10_000), opts = { cwd: dir, signal, timeoutMs: 10_000, maxBytes: 400_000 }
    const r = await exec(['rg', ['--line-number', '--no-heading', '--with-filename', '--null', '--color=never', '--max-columns=300', '--max-count=5', '--fixed-strings', '--ignore-case', '-e', text, '--', '.']], opts)
      .catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; return exec([gitTool('grep'), ['-rnIFiHZ', '-m', '5', '--exclude-dir=.git', '--exclude-dir=node_modules', '-e', text, '--', '.']], opts) })
    return r.output.split('\n').flatMap((l) => {
      const m = /^([^\0]+)\0(\d+):(.*)$/.exec(l)
      return m ? [{ file: own ? m[1]!.replace(/^\.\//, '') : path.join(dir, m[1]!), line: Number(m[2]), text: m[3]!.trim().slice(0, 200) }] : []
    })
  }
  return (await Promise.all([look(workspace, true), ...folders.map((d) => look(d, false).catch(() => []))])).flat().slice(0, 60)
}

async function ownFile(workspace: string, folders: string[], file: string) {
  const { abs, inside, git: internal } = await locate(workspace, file, folders)
  if (!inside || internal) throw new Error('That file cannot be changed from here.')
  return abs
}
const CHANGED = 'The file changed in the meantime. Nothing was saved.'

export async function saveFile(workspace: string, folders: string[], file: string, before: string, text: string) {
  const abs = await ownFile(workspace, folders, file)
  if (await readFile(abs, 'utf8') !== before) throw new Error(CHANGED)
  await writeFile(abs, text)
}
/** Replaces one line, which may become several. Line endings stay as they are. */
export async function editLine(workspace: string, folders: string[], file: string, line: number, before: string, text: string) {
  const abs = await ownFile(workspace, folders, file)
  const lines = (await readFile(abs, 'utf8')).split('\n')
  const old = lines[line - 1]
  if (old === undefined || old.replace(/\r$/, '') !== before.replace(/\r$/, '')) throw new Error(CHANGED)
  lines[line - 1] = old.endsWith('\r') ? `${text.replace(/\r?\n/g, '\r\n')}\r` : text
  await writeFile(abs, lines.join('\n'))
}

/** Splits an editor command into its parts and fills in the place. No shell is involved. */
export function editorCommand(template: string, file: string, line: number): string[] {
  const parts = [...template.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!)
  if (!template.includes('{file}')) parts.push('{file}')
  return parts.map((p) => p.replaceAll('{line}', String(line)).replaceAll('{file}', () => file))
}

export interface FileView { text?: string; image?: ImageData; data?: string; /** Sound or video. */ media?: ImageData; note?: string }
const MEDIA: Record<string, string> = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.mov': 'video/mp4' }
export async function viewFile(workspace: string, file: string, folders: string[] = []): Promise<FileView> {
  const { abs, inside } = await locate(workspace, file, folders)
  if (!inside) return { note: 'This file is outside the workspace.' }
  const info = await stat(abs)
  if (info.isDirectory()) return { note: 'This is a folder.' }
  const shown = /\.(docx|xlsx|pptx|pdf)$/i.test(abs), media = MEDIA[path.extname(abs).toLowerCase()]
  if (info.size > (shown || media ? 60e6 : 5e6)) return { note: `This file is too large to show (${Math.round(info.size / 1e6)} MB).` }
  const data = await readFile(abs)
  const mime = IMAGE_TYPES[path.extname(abs).toLowerCase()]
  if (mime) return { image: { mime, base64: data.toString('base64') } }
  if (media) return { media: { mime: media, base64: data.toString('base64') } }
  if (shown) return { data: data.toString('base64') }
  if (data.subarray(0, 8000).includes(0)) return { note: `Binary file, ${info.size} bytes.` }
  const text = data.toString('utf8')
  return /\.svg$/i.test(abs) ? { text, image: { mime: 'image/svg+xml', base64: data.toString('base64') } } : { text }
}

/** A file as it is, whatever it holds, for another device. */
export async function takeFile(workspace: string, file: string, folders: string[] = []): Promise<string> {
  const { abs, inside } = await locate(workspace, file, folders)
  if (!inside) throw new Error('This file is outside the workspace.')
  const info = await stat(abs)
  if (!info.isFile()) throw new Error('Only files can be saved.')
  if (info.size > 100e6) throw new Error(`This file is too large to save from here (${Math.round(info.size / 1e6)} MB, at most 100).`)
  return (await readFile(abs)).toString('base64')
}

export async function listDir(workspace: string, dir: string): Promise<{ name: string; dir: boolean }[]> {
  const { abs, inside } = await locate(workspace, dir || '.')
  if (!inside) throw new Error('That folder is outside the workspace.')
  return (await readdir(abs, { withFileTypes: true })).filter((e) => e.name !== '.git')
    .map((e) => ({ name: e.name, dir: e.isDirectory() })).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
}

/** For files that came with a message. The folder tells git to leave it alone. */
export async function keepFile(workspace: string, name: string, data: Buffer): Promise<string> {
  const dir = path.join(workspace, '.zeroth', 'files')
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(workspace, '.zeroth', '.gitignore'), '*\n', { flag: 'wx' }).catch(() => {})
  const clean = path.basename(name.replace(/[\\:*?"<>|\0]/g, '_')).replace(/^\.+/, '') || 'file', { name: stem, ext } = path.parse(clean)
  for (let n = 1; ; n++) {
    const file = n > 1 ? `${stem}-${n}${ext}` : clean
    try { await writeFile(path.join(dir, file), data, { flag: 'wx' }); return `.zeroth/files/${file}` } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      if ((await readFile(path.join(dir, file))).equals(data)) return `.zeroth/files/${file}`
    }
  }
}
