import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { readZip } from '../shared/zip'
import { git } from './git'
import { resolveReal } from './tools/paths'

/** Where a plugin, a skill or a list of them comes from. */
export type Source = { kind: 'folder'; at: string } | { kind: 'zip'; at: string } | { kind: 'git'; url: string; ref?: string; path?: string } | { kind: 'npm'; name: string; version?: string }

const isRef = (ref: string) => /^[\w][\w./-]*$/.test(ref) && !ref.includes('..')
const isWithin = (p: string) => !path.isAbsolute(p) && !p.split(/[\\/]/).includes('..')
const HELP = 'Give a folder, a zip file, an https or ssh address of a git repository, owner/name for GitHub, or npm:name. A branch and a folder can follow, as in https://example.com/x.git#main:plugins/one.'

/** Understands what a person types. */
export function parseSource(text: string): Source {
  const s = text.trim().replace(/\/+$/, ''), bad = () => new Error(HELP)
  if (path.isAbsolute(s)) return (/\.zip$/i.test(s) ? { kind: 'zip', at: s } : { kind: 'folder', at: s })
  const npm = /^npm:((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@([\w.+-]+))?$/i.exec(s)
  if (npm) return { kind: 'npm', name: npm[1]!, version: npm[2] }
  // The address of a folder as the site of GitHub shows it.
  const shown = /^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+)\/(?:tree|blob)\/([\w.-]+)(?:\/(.+))?$/.exec(s)
  const short = /^([\w.-]+\/[\w.-]+?)((?:\/[\w.-]+)*)(?:@([\w./-]+))?$/.exec(s)
  const full = /^((?:https:\/\/|ssh:\/\/(?!-)|[\w][\w.-]*@[\w][\w.-]*:)[^\s#]+)(?:#([^\s:]*)(?::(\S+))?)?$/.exec(s)
  const found = shown ? { url: `${shown[1]}.git`, ref: shown[2], path: shown[3]?.replace(/\/SKILL\.md$/, '') } : full ? { url: full[1]!, ref: full[2] || undefined, path: full[3] } : short ? { url: `https://github.com/${short[1]}.git`, ref: short[3], path: short[2]!.slice(1) || undefined } : undefined
  if (!found || (found.ref && !isRef(found.ref)) || (found.path && !isWithin(found.path))) throw bad()
  return { kind: 'git', ...found }
}
export const nameOf = (s: Source) => (s.kind === 'git' ? path.posix.basename(s.path ?? s.url.replace(/^.*:(?!\/)/, '')).replace(/\.git$/, '') : s.kind === 'npm' ? s.name.replace(/^.*\//, '') : path.basename(s.at).replace(/\.zip$/i, ''))

/** Clones into `to`, which must not exist. A commit id cannot be cloned directly. */
async function clone(url: string, to: string, ref?: string) {
  // Nobody is there to answer a question of ssh.
  const opts = { env: { GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes' }, timeout: 300_000 }
  if (ref && /^[0-9a-f]{40}$/.test(ref)) {
    await mkdir(to)
    await git(to, ['init', '-q'])
    await git(to, ['fetch', '-q', '--depth', '1', '--', url, ref], opts)
    await git(to, ['checkout', '-q', '--detach', 'FETCH_HEAD'])
  } else await git(path.dirname(to), ['clone', '-q', '--depth', '1', '--no-recurse-submodules', ...(ref ? ['--branch', ref] : []), '--', url, to], opts)
}

const put = async (root: string, name: string, data: Uint8Array) => {
  if (!name || name.endsWith('/') || !isWithin(name)) return
  await mkdir(path.dirname(path.join(root, name)), { recursive: true })
  await writeFile(path.join(root, name), data)
}
/** Plain files of a tar archive, without its first folder. Links are left out. */
async function untar(data: Buffer, to: string) {
  let long: string | undefined
  for (let at = 0, n = 0; at + 512 <= data.length && n < 20_000; n++) {
    const head = data.subarray(at, at + 512), text = (from: number, len: number) => { const s = head.subarray(from, from + len), end = s.indexOf(0); return s.subarray(0, end < 0 ? len : end).toString() }
    if (!head[0]) break
    const size = parseInt(text(124, 12).trim() || '0', 8), type = text(156, 1), body = data.subarray(at + 512, at + 512 + size)
    if (type === 'x') long = /\d+ path=([^\n]+)\n/.exec(body.toString())?.[1]
    else {
      const name = long ?? [text(345, 155), text(0, 100)].filter(Boolean).join('/')
      long = undefined
      if (type === '0' || type === '') await put(to, name.split('/').slice(1).join('/'), body)
    }
    at += 512 + Math.ceil(size / 512) * 512
  }
}
/** Only fetched and unpacked: no install script of the package runs. */
async function npm(name: string, version: string | undefined, to: string) {
  const get = async (url: string) => { const r = await fetch(url, { signal: AbortSignal.timeout(120_000) }); if (!r.ok) throw new Error(`npm answered ${r.status} for ${name}.`); return r }
  const about = (await (await get(`https://registry.npmjs.org/${name.replace('/', '%2f')}/${encodeURIComponent(version ?? 'latest')}`)).json()) as { dist?: { tarball?: string; integrity?: string } }
  const { tarball = '', integrity = '' } = about.dist ?? {}
  if (!tarball.startsWith('https://registry.npmjs.org/')) throw new Error('This package is kept somewhere else than npm.')
  const data = Buffer.from(await (await get(tarball)).arrayBuffer())
  if (integrity !== `sha512-${createHash('sha512').update(data).digest('base64')}`) throw new Error('The package was damaged on its way.')
  await mkdir(to)
  await untar(await promisify(gunzip)(data, { maxOutputLength: 300e6 }), to)
}

/** Brings a source into the empty folder `temp` and returns the folder that was meant. */
export async function obtain(s: Source, temp: string): Promise<string> {
  const to = path.join(temp, 'c')
  if (s.kind === 'npm') { await npm(s.name, s.version, to); return to }
  if (s.kind === 'folder') { await copyTree(s.at, to); return to }
  if (s.kind === 'zip') {
    const files = readZip(await readFile(s.at)), first = [...files.keys()][0]?.split('/')[0]
    // Zips often hold a single folder.
    const single = [...files.keys()].every((n) => n.startsWith(`${first}/`))
    for (const [n, read] of files) await put(to, single ? n.slice(first!.length + 1) : n, n.endsWith('/') ? new Uint8Array() : await read())
    return to
  }
  await clone(s.url, to, s.ref)
  if (!s.path) return to
  const real = await resolveReal(to, '.'), at = await resolveReal(real, s.path)
  if (!at.startsWith(real + path.sep) && at !== real) throw new Error('That folder is not in the repository.')
  return at
}
/** Links could lead out of the folder, so they are not taken along. */
export const copyTree = (from: string, to: string) => cp(from, to, { recursive: true, filter: async (f) => path.basename(f) !== '.git' && path.basename(f) !== 'node_modules' && (f === from || !(await lstat(f)).isSymbolicLink()) })
