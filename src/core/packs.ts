import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Hook, HookEvent, McpServer, PackInfo, PluginInfo } from '../shared/types'
import { parseForeign } from './foreignHooks'
import { parseFrontmatter } from './frontmatter'
import { copyTree, nameOf, obtain, parseSource } from './sources'
import { variablesOf } from './mcp'
import { resolveReal } from './tools/paths'

export const HOOK_EVENTS: HookEvent[] = ['thread_start', 'user_message', 'before_tool', 'after_tool', 'approval', 'before_compact', 'after_compact', 'subagent_start', 'subagent_end', 'run_end', 'thread_end', 'before_model', 'after_model', 'interrupt']

/** MCP servers and hooks that come with a repository or a plugin instead of the user's settings. */
export interface PluginProcess { name: string; command: string; env?: Record<string, string> }
export interface Pack { servers: McpServer[]; hooks: Hook[]; processes: PluginProcess[]; hash: string; error?: string }

const strings = (v: unknown): Record<string, string> | undefined =>
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])) : undefined

/** Plugins of other programs keep their manifest in a folder of its own. */
const MANIFESTS = ['plugin.json', '.codex-plugin/plugin.json', '.claude-plugin/plugin.json']
/** Names by which plugins refer to their own folder. */
const ROOT = /\$\{(?:CLAUDE_PLUGIN_ROOT|CODEX_PLUGIN_ROOT|PLUGIN_ROOT)\}/g
/** And to the one that is theirs to write to, which outlives updates. */
const DATA = /\$\{?(?:CLAUDE_PLUGIN_DATA|CODEX_PLUGIN_DATA|PLUGIN_DATA)\}?/g
export const dataOf = (dir: string) => path.join(path.dirname(path.dirname(dir)), 'plugin-data', path.basename(dir))
const within = (text: string, home: string) => text.replace(ROOT, () => JSON.stringify(home).slice(1, -1)).replace(DATA, () => JSON.stringify(dataOf(home)).slice(1, -1))

const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined)

export function parseServers(text: string, home: string): McpServer[] {
  const file = JSON.parse(within(text, home)) as Record<string, any>
  // Some files are the bare list.
  const all: Record<string, any> = file.mcpServers ?? (Object.values(file).every((x) => x && typeof x === 'object' && ('command' in x || 'url' in x)) ? file : {})
  return Object.entries(all).map(([name, s]) => {
    if (!/^[\w-]+$/.test(name)) throw new Error(`"${name}" is not a valid server name`)
    const url = s.url ?? s.serverUrl
    const common = { name, enabled: s.disabled !== true, home, disabledTools: list(s.disabledTools ?? s.disabled_tools), enabledTools: list(s.enabledTools ?? s.enabled_tools), passEnv: list(s.env_vars ?? s.envVars),
      startupTimeout: Number(s.startup_timeout_sec) || undefined, toolTimeout: Number(s.tool_timeout_sec) || undefined, cwd: typeof s.cwd === 'string' ? path.resolve(home, s.cwd) : undefined }
    if (typeof url === 'string') return { ...common, type: 'http' as const, url, headers: strings(s.headers ?? s.http_headers), envHeaders: { ...strings(s.env_http_headers) } }
    if (typeof s.command !== 'string') throw new Error(`"${name}" has neither a command nor a url`)
    return { ...common, type: 'stdio' as const, command: s.command, args: (s.args ?? []).map(String), env: strings(s.env) }
  })
}

/** Other programs list their hooks by event, in an object. */
const ownHooks = (text: string) => { try { const { hooks } = JSON.parse(text) as { hooks?: unknown }; return !hooks || Array.isArray(hooks) } catch { return true } }
function parseHooks(text: string, home: string): Hook[] {
  if (!ownHooks(text)) return parseForeign((JSON.parse(within(text, home)) as { hooks: Record<string, unknown> }).hooks, home)
  const all = (JSON.parse(text.replace(DATA, () => JSON.stringify(dataOf(home)).slice(1, -1))) as { hooks?: any[] }).hooks ?? []
  return all.map((h) => {
    if (!HOOK_EVENTS.includes(h.event) || (typeof h.command !== 'string' && !(typeof h.mcp?.server === 'string' && typeof h.mcp.tool === 'string'))) throw new Error(`a hook needs a command, or a server and a tool under "mcp", and one of these events: ${HOOK_EVENTS.join(', ')}`)
    for (const pattern of [h.tools, h.matches]) if (pattern !== undefined) new RegExp(pattern)
    return { event: h.event, command: h.command ?? '', ...(h.mcp && { mcp: { server: h.mcp.server, tool: h.mcp.tool, input: h.mcp.input } }), ...(h.async === true && { async: true }), ...(typeof h.windows === 'string' && { windows: h.windows }), tools: h.tools, enabled: true, home, ...(h.matches && { matches: String(h.matches) }), ...(Number(h.timeout) > 0 && { timeout: Number(h.timeout) }) }
  })
}

/** What a manifest names itself: further files inside its folder, or the content in place. */
export interface Named { mcp: string[]; hooks: string[]; processes?: Record<string, any> }

/** Reads mcp_config.json and hooks.json from a folder. Paths in commands are relative to `home`. */
export async function loadPack(dir: string, home: string, mcpNames = ['mcp_config.json'], named: Named = { mcp: [], hooks: [] }): Promise<Pack | undefined> {
  const first = async (names: string[]) => { for (const f of names) { const text = await readFile(path.join(dir, f), 'utf8').catch(() => undefined); if (text !== undefined) return text } }
  const [mcp, hooks] = [await first(mcpNames), await first(['hooks.json', 'hooks/hooks.json'])]
  const more = named.mcp.length + named.hooks.length + (named.processes ? 1 : 0)
  if (mcp === undefined && hooks === undefined && !more) return undefined
  const pack: Pack = { servers: [], hooks: [], processes: [], hash: '' }
  try {
    for (const text of new Set([...(mcp === undefined ? [] : [mcp]), ...named.mcp])) pack.servers.push(...parseServers(text, home))
    for (const text of new Set([...(hooks === undefined ? [] : [hooks]), ...named.hooks])) pack.hooks.push(...parseHooks(text, home))
    for (const [name, x] of Object.entries(named.processes ?? {})) {
      const command = typeof x === 'string' ? x : x?.command
      if (typeof command !== 'string' || !command.trim()) throw new Error(`the process "${name}" has no command`)
      pack.processes.push({ name, command: JSON.parse(within(JSON.stringify(command), home)), env: strings(x.env) })
    }
  } catch (e) {
    pack.error = (e as Error).message
    pack.servers = []; pack.hooks = []; pack.processes = []
  }
  const hash = createHash('sha256').update(JSON.stringify([mcp, hooks, ...(more ? [named] : [])]))
  // Trust covers the scripts too: the agent can edit files here, and hooks run outside its sandbox.
  const words = [...pack.servers.flatMap((s) => [s.command ?? '', ...(s.args ?? [])]), ...pack.processes.flatMap((x) => x.command.match(/"[^"]*"|'[^']*'|\S+/g)?.map((w) => w.replace(/^(["'])(.*)\1$/, '$2')) ?? []), ...pack.hooks.flatMap((h) => `${h.command} ${h.windows ?? ''}`.replace(/\$\{?(?:CLAUDE_PLUGIN_ROOT|CODEX_PLUGIN_ROOT|PLUGIN_ROOT|CLAUDE_PROJECT_DIR)\}?["']?/g, () => home).split(/[\s"';&|()]+/))]
  for (const word of [...new Set(words)].filter(Boolean).sort()) {
    const abs = await resolveReal(home, word).catch(() => undefined)
    const body = abs?.startsWith(home + path.sep) ? await readFile(abs).catch(() => undefined) : undefined
    if (body) hash.update(`\0${word}\0`).update(body)
  }
  pack.hash = hash.digest('hex')
  return pack
}

export const packInfo = (p: Pack, trusted: boolean): PackInfo => ({
  hash: p.hash, trusted, error: p.error,
  servers: p.servers.map((s) => `${s.name}: ${s.type === 'http' ? s.url : [s.command, ...(s.args ?? [])].join(' ')}${variablesOf(s).length ? ` (gets ${variablesOf(s).join(', ')} from this computer)` : ''}`),
  ...(p.processes.length && { processes: p.processes.map((x) => `${x.name}: ${x.command}`) }),
  hooks: p.hooks.map((h) => `${h.event}${h.tools ? ` (${h.tools})` : ''}: ${h.mcp ? `${h.mcp.tool} of ${h.mcp.server}` : h.command}${h.windows ? ` (Windows: ${h.windows})` : ''}`),
})

const PLUGIN_NAME = /^[a-z0-9][\w.-]*$/i

export interface Plugin extends PluginInfo { dir: string; pack?: Pack; /** Folders with skills, agents and commands. */ places: { skills: string[]; agents: string[] } }
const ORIGIN = '.origin.json'
interface Origin { source: string; /** The list it was picked from; `source` is then its name there. */ list?: string }

export const manifest = async (dir: string) => { for (const m of MANIFESTS) { const text = await readFile(path.join(dir, m), 'utf8').catch(() => undefined); if (text) return text } }

const PICTURES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif' }
/** A file of the plugin, never one outside of it. */
const inside = async (dir: string, file: unknown) => {
  if (typeof file !== 'string') return undefined
  const root = await resolveReal(dir, '.'), abs = await resolveReal(root, file.replace(ROOT, () => root)).catch(() => undefined)
  return abs && (abs === root || abs.startsWith(root + path.sep)) ? abs : undefined
}
async function picture(dir: string, file: unknown): Promise<string | undefined> {
  const abs = await inside(dir, file), mime = abs && PICTURES[path.extname(abs).toLowerCase()], data = mime ? await readFile(abs).catch(() => undefined) : undefined
  return data && data.length < 3e6 ? `data:${mime};base64,${data.toString('base64')}` : undefined
}
const many = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v])
const say = (v: unknown, max = 400) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)

/** Reads one plugin: a folder with plugin.json and any of skills/, agents/, commands/, mcp_config.json and hooks.json. */
export async function loadPlugin(dir: string, id: string, enabled?: string, pictures = false): Promise<Plugin | undefined> {
  const text = await manifest(dir)
  if (text === undefined) return undefined
  let meta: Record<string, any> = {}, error: string | undefined
  try { meta = JSON.parse(text) ?? {} } catch { error = 'plugin.json is not valid JSON' }
  const face = meta.interface ?? {}
  const texts = async (v: unknown, wrap: string) => (await Promise.all(many(v).map(async (x) => {
    if (typeof x === 'object') return JSON.stringify(wrap in x! ? x : { [wrap]: x })
    const abs = await inside(dir, x)
    return abs && readFile(abs, 'utf8').catch(() => undefined)
  }))).filter((x): x is string => typeof x === 'string')
  const named: Named = { mcp: await texts(meta.mcpServers, 'mcpServers'), hooks: await texts(meta.hooks, 'hooks'), processes: meta.processes && typeof meta.processes === 'object' ? meta.processes : undefined }
  const pack = await loadPack(dir, dir, ['mcp_config.json', '.mcp.json', 'mcp.json'], named)
  const folders = async (usual: string, v: unknown) => [...new Set([path.join(dir, usual), ...(await Promise.all(many(v).map((x) => inside(dir, x)))).filter((x): x is string => !!x)])]
  const places = { skills: await folders('skills', meta.skills), agents: await folders('agents', meta.agents) }
  const names = async (list: string[]) => [...new Set((await Promise.all(list.map(async (d) => { const all: string[] = await readdir(d).catch(() => []); return all.includes('SKILL.md') ? [path.basename(d)] : all.filter((f) => !f.startsWith('.')) }))).flat().map((f) => f.replace(/\.md$/, '')))]
  const hash = pack?.hash ?? 'none', origin = await readFile(path.join(dir, ORIGIN), 'utf8').then((t) => JSON.parse(t) as Origin, () => undefined)
  const author = typeof meta.author === 'object' ? meta.author?.name : meta.author, home = say(face.websiteURL ?? meta.homepage ?? meta.repository)
  return {
    id, dir, pack, places, name: String(face.displayName ?? meta.name ?? id), description: say(meta.description ?? face.shortDescription), version: meta.version && String(meta.version),
    skills: await names(places.skills), agents: await names(places.agents), contents: pack && packInfo(pack, enabled === hash),
    enabled: enabled === hash, changed: enabled !== undefined && enabled !== hash, hash, error: error ?? pack?.error,
    author: say(face.developerName ?? author, 100), about: say(face.longDescription, 4000), category: say(face.category ?? meta.category, 60), home: home && /^https:\/\//.test(home) ? home : undefined, prompts: many(face.defaultPrompt).flatMap((x) => say(x, 300) ?? []).slice(0, 6), source: origin?.source, list: origin?.list,
    icon: await picture(dir, face.logo ?? face.composerIcon ?? meta.icon),
    ...(pictures && {
      pictures: (await Promise.all(many(face.screenshots).slice(0, 5).map((x) => picture(dir, x)))).filter((x): x is string => !!x),
      details: (await Promise.all(places.skills.map(async (d) => { const all: string[] = await readdir(d).catch(() => []); return Promise.all((all.includes('SKILL.md') ? [d] : all.map((n) => path.join(d, n))).map(async (at) => { const t = await readFile(path.join(at, 'SKILL.md'), 'utf8').catch(() => undefined); const { data } = parseFrontmatter(t ?? ''); return t === undefined ? undefined : { name: data.name || path.basename(at), description: data.description ?? '' } })) }))).flat().filter((x) => !!x),
    }),
  }
}
export const loadPlugins = async (root: string, enabled: Record<string, string>): Promise<Plugin[]> =>
  (await Promise.all((await readdir(root).catch(() => [])).filter((n) => PLUGIN_NAME.test(n)).sort().map((id) => loadPlugin(path.join(root, id), id, enabled[id])))).filter((p) => !!p)

/** Whether a folder holds skills although it is no plugin. */
const hasSkills = async (dir: string) => (await readdir(dir, { recursive: true }).catch(() => [])).some((f) => /^skills[\\/][^\\/]+[\\/]SKILL\.md$/.test(f))

/** Copies a plugin into its place. It stays off until the user enables it. */
export async function installPlugin(root: string, source: string, origin: Origin & { id?: string } = { source }): Promise<string> {
  await mkdir(root, { recursive: true })
  const from = parseSource(source), temp = await mkdtemp(path.join(root, '.new-'))
  try {
    if (from.kind === 'folder' && !(await manifest(from.at)) && !(await hasSkills(from.at))) throw new Error('There is no plugin.json, so this is not a plugin.')
    const dir = await obtain(from, temp), id = origin.id ?? nameOf(from)
    if (!(await manifest(dir))) {
      if (!(await hasSkills(dir))) throw new Error('There is no plugin.json, so this is not a plugin.')
      await writeFile(path.join(dir, 'plugin.json'), JSON.stringify({ name: id }))
    }
    if (!PLUGIN_NAME.test(id)) throw new Error(`"${id}" cannot be used as a plugin name.`)
    const to = path.join(root, id)
    await writeFile(path.join(dir, ORIGIN), JSON.stringify({ source: origin.source, list: origin.list }))
    await rm(to, { recursive: true, force: true })
    await rename(dir, to)
    return id
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
/** A new plugin with copies of the given skills. */
export async function createPlugin(root: string, name: string, description: string, skillDirs: string[]): Promise<string> {
  const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (!PLUGIN_NAME.test(id)) throw new Error('Give it a name with letters.')
  const dir = path.join(root, id)
  if (await manifest(dir)) throw new Error('There is a plugin with this name already.')
  await mkdir(path.join(dir, 'skills'), { recursive: true })
  await writeFile(path.join(dir, 'plugin.json'), JSON.stringify({ name: id, version: '0.1.0', description: description.trim(), interface: { displayName: name.trim(), shortDescription: description.trim() } }, null, 2))
  for (const d of skillDirs) await copyTree(d, path.join(dir, 'skills', path.basename(d)))
  return id
}

export async function removePlugin(root: string, id: string) {
  if (!PLUGIN_NAME.test(id)) throw new Error('No such plugin.')
  await rm(path.join(root, id), { recursive: true, force: true })
  await rm(dataOf(path.join(root, id)), { recursive: true, force: true })
}
