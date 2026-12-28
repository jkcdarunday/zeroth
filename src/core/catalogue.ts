import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Catalogue, CatalogueEntry, PluginInfo } from '../shared/types'
import { parseFrontmatter } from './frontmatter'
import { installPlugin, loadPlugin, manifest } from './packs'
import { type Source as From, copyTree, obtain, parseSource as typed } from './sources'
import { resolveReal } from './tools/paths'

// Lists of plugins, in the marketplace.json format that Codex and Claude Code share. A repository with skills only is a list too.

const LISTS = ['.agents/plugins/marketplace.json', '.claude-plugin/marketplace.json', 'marketplace.json']
type Source = { kind: 'inside'; path: string } | From | { kind: 'none'; why: string }
interface Listed extends CatalogueEntry { from: Source }

const isHttps = (source: string) => /^https:\/\/[^\s]+$/.test(source)
const place = (root: string, source: string) => path.join(root, createHash('sha256').update(source).digest('hex').slice(0, 16))

/** Entries of a list are the words of strangers: no ssh, which would use the user's keys, and no folders of this computer. */
function parseSource(raw: any): Source {
  const no = (why: string): Source => ({ kind: 'none', why })
  if (typeof raw === 'string') return isHttps(raw) ? { kind: 'git', url: raw } : { kind: 'inside', path: raw }
  const ref = raw?.sha ?? raw?.ref
  if (ref !== undefined && (typeof ref !== 'string' || !/^[\w][\w./-]*$/.test(ref) || ref.includes('..'))) return no('Its version is not valid')
  switch (raw?.source) {
    case 'local': return typeof raw.path === 'string' ? { kind: 'inside', path: raw.path } : no('It has no path')
    case 'github': return /^[\w.-]+\/[\w.-]+$/.test(raw.repo) ? { kind: 'git', url: `https://github.com/${raw.repo}.git`, ref } : no('Its address is not valid')
    case 'url': case 'git-subdir': {
      const url = /^[\w.-]+\/[\w.-]+$/.test(raw.url) ? `https://github.com/${raw.url}.git` : raw.url
      return typeof url === 'string' && isHttps(url) ? { kind: 'git', url, path: raw.source === 'git-subdir' ? String(raw.path ?? '.') : undefined, ref } : no('Its address is not valid')
    }
    case 'npm': return /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(raw.package) && !raw.registry && (raw.version === undefined || /^[\w.+-]+$/.test(raw.version)) ? { kind: 'npm', name: raw.package, version: raw.version } : no('Its npm package is not supported')
  }
  return no('It comes from a place that is not supported')
}

export function parseCatalogue(text: string): { name: string; plugins: Listed[] } {
  const all = JSON.parse(text) as { name?: string; interface?: { displayName?: string }; plugins?: any[]; metadata?: { pluginRoot?: string } }
  if (!Array.isArray(all.plugins)) throw new Error('This list has no plugins in it.')
  const seen = new Set<string>()
  return {
    name: String(all.interface?.displayName ?? all.name ?? 'Plugins'),
    plugins: all.plugins.flatMap((p): Listed[] => {
      const name = String(p?.name ?? '')
      if (!/^[a-z0-9][\w.-]*$/i.test(name) || seen.has(name) || p.policy?.installation === 'NOT_AVAILABLE') return []
      seen.add(name)
      const from = parseSource(typeof p.source === 'string' && !isHttps(p.source) && all.metadata?.pluginRoot && !p.source.startsWith('.') ? path.posix.join(all.metadata.pluginRoot, p.source) : p.source)
      return [{ name, title: String(p.interface?.displayName ?? p.displayName ?? name), description: p.description ? String(p.description).slice(0, 400) : undefined, category: p.category && String(p.category), problem: from.kind === 'none' ? from.why : undefined, from }]
    }),
  }
}

/** The folder of a list: the one the user named, or a copy. */
async function fetchList(root: string, source: string, fresh: boolean): Promise<string> {
  const from = typed(source), at = place(root, source)
  if (from.kind === 'folder') return from.at
  if (!fresh && (await stat(at).catch(() => undefined))) return at
  await mkdir(root, { recursive: true })
  const temp = await mkdtemp(path.join(root, '.new-'))
  try {
    const got = await obtain(from, temp)
    await rm(at, { recursive: true, force: true })
    await rename(got, at)
  } finally { await rm(temp, { recursive: true, force: true }) }
  return at
}

async function read(root: string, source: string, fresh: boolean) {
  const dir = await fetchList(root, source, fresh)
  for (const file of LISTS) {
    const text = await readFile(path.join(dir, file), 'utf8').catch(() => undefined)
    if (text !== undefined) return { dir, ...parseCatalogue(text) }
  }
  const files = (await readdir(dir, { recursive: true })).filter((f) => /(^|[\\/])[\w][\w.-]*[\\/]SKILL\.md$/.test(f) && !/node_modules/.test(f)).sort().slice(0, 1000)
  if (!files.length) throw new Error('There is no marketplace.json and no skill, so this is not a list of plugins.')
  const plugins = await Promise.all(files.map(async (f): Promise<Listed> => {
    const at = path.dirname(f), { data } = parseFrontmatter(await readFile(path.join(dir, f), 'utf8').catch(() => ''))
    return { name: path.basename(at), title: data.name || path.basename(at), description: data.description?.slice(0, 400), category: 'Skills', skill: true, from: { kind: 'inside', path: at } }
  }))
  return { dir, name: path.basename(source.replace(/\.git.*$/, '')), plugins: plugins.filter((p, i) => plugins.findIndex((x) => x.name === p.name) === i) }
}

export async function catalogue(root: string, source: string, fresh = false): Promise<Catalogue> {
  const { dir, name, plugins } = await read(root, source, fresh)
  return {
    source, name,
    plugins: await Promise.all(plugins.map(async ({ from, ...p }) => {
      // Many lists leave the description to the plugin itself.
      if (p.description || from.kind !== 'inside') return p
      const at = path.resolve(dir, from.path)
      const text = at.startsWith(dir + path.sep) ? await manifest(at) : undefined
      try { const m = text && JSON.parse(text); return m ? { ...p, title: String(m.interface?.displayName ?? p.title), description: m.description && String(m.description).slice(0, 400) } : p } catch { return p }
    })),
  }
}

export const forgetCatalogue = async (root: string, source: string) => { if (!path.isAbsolute(source)) await rm(place(root, source), { recursive: true, force: true }) }

/** Brings one entry into a folder of its own and hands it on. */
async function fetched<T>(root: string, source: string, name: string, use: (dir: string, entry: Listed) => Promise<T>): Promise<T> {
  const { dir, plugins } = await read(root, source, false)
  const entry = plugins.find((p) => p.name === name)
  if (!entry) throw new Error('That plugin is no longer in the list.')
  const { from } = entry
  if (from.kind === 'none') throw new Error(`${from.why}.`)
  await mkdir(root, { recursive: true })
  const temp = await mkdtemp(path.join(root, '.new-'))
  try {
    const real = await resolveReal(dir, '.'), at = from.kind === 'inside' ? await resolveReal(real, from.path) : await obtain(from, temp)
    if (from.kind === 'inside' && at !== real && !at.startsWith(real + path.sep)) throw new Error('The list points outside its own folder.')
    const copy = path.join(temp, name)
    await copyTree(at, copy)
    // Entries may describe a plugin that has no manifest of its own.
    if (!entry.skill && !(await manifest(copy))) await writeFile(path.join(copy, 'plugin.json'), JSON.stringify({ name: entry.title, description: entry.description }))
    return await use(copy, entry)
  } finally { await rm(temp, { recursive: true, force: true }) }
}

/** Installs one entry. Like any plugin it stays off until the user has seen what it runs. */
export const installFrom = (root: string, pluginDir: string, skillDir: string, source: string, name: string): Promise<string> => fetched(root, source, name, async (dir, entry) => {
  if (!entry.skill) return installPlugin(pluginDir, dir, { source: name, list: source })
  await rm(path.join(skillDir, name), { recursive: true, force: true })
  await copyTree(dir, path.join(skillDir, name))
  return name
})
/** All about one entry, before it is installed. */
export const look = (root: string, source: string, name: string): Promise<PluginInfo> => fetched(root, source, name, async (dir, entry) => {
  if (entry.skill) return { id: name, name: entry.title, description: entry.description, skills: [name], agents: [], hash: '', enabled: false, changed: false, about: parseFrontmatter(await readFile(path.join(dir, 'SKILL.md'), 'utf8')).body.trim().slice(0, 20_000) }
  const { dir: _, pack: __, places: ___, ...info } = (await loadPlugin(dir, name, undefined, true))!
  return { ...info, name: info.name === name ? entry.title : info.name, description: info.description ?? entry.description }
})
