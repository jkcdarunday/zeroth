import { cp, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { CommandRule, Hook, ImportItem, ImportSource, McpServer, Message } from '../shared/types'
import { parseForeign } from './foreignHooks'
import { parseFrontmatter } from './frontmatter'
import { parseServers } from './packs'

// Reads the setup of other agents. Nothing of theirs is ever changed.

const DAYS = 30, MAX_THREADS = 50, MAX_FILE = 40e6
export interface Found { instructions?: string; from?: string; servers?: McpServer[]; hooks?: Hook[]; memory?: { text: string; project: string }; messages?: Message[]; project?: string; at?: number; plugin?: string; rule?: CommandRule; theme?: 'dark' | 'light'; deny?: string; /** Text of a command that was written in another way there. */ body?: string }
type Item = ImportItem & { found: Found }

const text = (f: string) => readFile(f, 'utf8').catch(() => undefined)
const names = (d: string) => readdir(d).then((l) => l.filter((n) => !n.startsWith('.')).sort(), () => [] as string[])
const isDir = (d: string) => stat(d).then((s) => s.isDirectory(), () => false)
const json = (t: string | undefined): any => { try { return JSON.parse(t ?? '{}') } catch { return {} } }

/** The tables of MCP servers in a config.toml. Knows only the plain values that stand there. */
export function tomlServers(toml: string): Record<string, any> {
  const out: Record<string, any> = {}
  let into: Record<string, any> | undefined
  // Lists may go over several lines.
  const lines = toml.replace(/=\s*\[[^\]"']*(?:(?:"(?:[^"\\]|\\.)*"|'[^']*')[^\]"']*)*\]/g, (m) => m.replace(/\s*\n\s*/g, ' ')).split('\n')
  const value = (raw: string): unknown => {
    const v = raw.trim()
    if (/^'[^']*'/.test(v)) return /^'([^']*)'/.exec(v)![1]
    const s = /^"(?:[^"\\]|\\.)*"/.exec(v)?.[0]
    if (s) try { return JSON.parse(s) } catch { return s.slice(1, -1) }
    if (v.startsWith('[')) return [...v.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'/g)].map((m) => value(m[0]))
    if (v.startsWith('{')) return Object.fromEntries([...v.matchAll(/([\w-]+|"[^"]+")\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/g)].map((m) => [m[1]!.replace(/"/g, ''), value(m[2]!)]))
    return /^true\b/.test(v) ? true : /^false\b/.test(v) ? false : Number.parseFloat(v)
  }
  for (const line of lines) {
    const table = /^\s*\[(.+)\]\s*(?:#.*)?$/.exec(line)
    if (table) {
      const keys = [...table[1]!.matchAll(/"([^"]+)"|'([^']+)'|([\w-]+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!)
      into = keys[0] === 'mcp_servers' && keys[1] && keys.length <= 3 ? (out[keys[1]] ??= {}) : undefined
      if (into && keys[2]) into = into[keys[2]] ??= {}
      continue
    }
    const pair = into && /^\s*(?:"([^"]+)"|([\w-]+))\s*=\s*(.+)$/.exec(line)
    if (pair) into![pair[1] ?? pair[2]!] = value(pair[3]!)
  }
  for (const s of Object.values(out)) { s.headers ??= s.http_headers; if (s.enabled === false) s.disabled = true }
  return out
}

/** Programs of someone else, so they come switched off. */
export const otherHooks = (settings: any): Hook[] => parseForeign(settings?.hooks ?? {}, undefined, false)

const NOISE = /^\s*(?:<(?:system-reminder|command-|local-command|environment_context|user_instructions|permissions|turn_aborted|bash-)|# AGENTS\.md instructions|Caveat: )/
/** Only what was said. The steps in between name tools that do not exist here. */
export function conversation(lines: string): { messages: Message[]; project?: string; title?: string } {
  const messages: Message[] = []
  let project: string | undefined, title: string | undefined
  for (const line of lines.split('\n')) {
    let e: any
    try { e = JSON.parse(line) } catch { continue }
    project ??= e.cwd ?? (e.type === 'session_meta' ? e.payload?.cwd : undefined)
    if (typeof e.aiTitle === 'string') title = e.aiTitle
    if (typeof e.customTitle === 'string') title = e.customTitle
    if (e.isMeta || e.isSidechain) continue
    const m = e.type === 'response_item' ? e.payload : e.message ?? e
    const role = m?.role ?? e.role
    if ((role !== 'user' && role !== 'assistant') || (e.type === 'response_item' && m.type !== 'message')) continue
    const parts = typeof m.content === 'string' ? [m.content] : Array.isArray(m.content) ? m.content.flatMap((c: any) => (typeof c.text === 'string' && /^(?:input_|output_)?text$/.test(c.type) ? [c.text] : [])) : []
    const said = parts.map((p: string) => /<user_query>([\s\S]*?)<\/user_query>/.exec(p)?.[1] ?? p).filter((p: string) => p.trim() && !NOISE.test(p)).join('\n\n').trim()
    if (!said) continue
    const last = messages.at(-1), at = Date.parse(e.timestamp) || last?.createdAt || Date.now()
    if (last && last.role === role) last.text += `\n\n${said}`
    else messages.push({ id: `m${messages.length}`, role, text: said, createdAt: at })
  }
  while (messages[0]?.role === 'assistant') messages.shift()
  return { messages, project, title }
}

/** Rules for commands in the way of Claude Code: Bash(git push:*), Bash(npm test), Read(./secrets/**). */
export function foreignRules(settings: any): { name: string; rule?: CommandRule; deny?: string }[] {
  const out: { name: string; rule?: CommandRule; deny?: string }[] = []
  for (const action of ['allow', 'ask', 'deny'] as const) for (const r of Array.isArray(settings?.permissions?.[action]) ? settings.permissions[action] as unknown[] : []) {
    const [, tool, inner] = /^(\w+)\((.+)\)$/.exec(String(r)) ?? []
    // One word such as "sh" or a star would open far more than was meant there.
    if (tool === 'Bash') { const prefix = inner!.replace(/(?::|\s)\*$/, '').trim().split(/\s+/); if (prefix[0] && !/[*?;&|<>$`"'\\]/.test(prefix.join('')) && (action !== 'allow' || prefix.length > 1 || !/^(?:ba|z|da|fi)?sh$|^(?:sudo|env|node|python3?|perl|ruby|xargs|eval|npx)$/.test(prefix[0]))) out.push({ name: `${action} ${prefix.join(' ')}`, rule: { action, prefix } }) }
    if (tool === 'Read' && action === 'deny') out.push({ name: `no reading of ${inner}`, deny: inner!.replace(/^\/\//, '/').replace(/^\.\//, '') })
  }
  return out
}
/** Conversations of Gemini CLI, one JSON file each. */
export function geminiConversation(raw: string): { messages: Message[]; title?: string } {
  const s = json(raw), messages: Message[] = []
  for (const m of Array.isArray(s.messages) ? s.messages : []) {
    const role = m.type === 'user' ? 'user' : m.type === 'gemini' || m.type === 'assistant' ? 'assistant' : undefined, said = (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((p: any) => p?.text ?? '').join('') : '').trim()
    if (!role || !said || NOISE.test(said) || /^[/?!]/.test(said)) continue
    const last = messages.at(-1)
    if (last?.role === role) last.text += `\n\n${said}`; else messages.push({ id: `m${messages.length}`, role, text: said, createdAt: Date.parse(m.timestamp) || Date.now() })
  }
  while (messages[0]?.role === 'assistant') messages.shift()
  return { messages, title: typeof s.summary === 'string' ? s.summary.slice(0, 80) : undefined }
}

/** Everything that could be taken over, for the user to choose from. */
export async function findImports(home = homedir(), env: NodeJS.ProcessEnv = process.env): Promise<Item[]> {
  const items: Item[] = []
  const add = (source: ImportSource, kind: ImportItem['kind'], name: string, found: Found, detail?: string, key = name) => { items.push({ id: `${source}/${kind}/${key}`, source, kind, name, detail, found }) }
  const servers = (source: ImportSource, all: unknown, detail?: string) => {
    for (const [name, one] of Object.entries((all ?? {}) as object)) {
      // One that cannot be read does not hide the others.
      try { const [s] = parseServers(JSON.stringify({ mcpServers: { [name.replace(/[^\w-]/g, '_')]: one } }), ''); if (s) add(source, 'mcp', s.name, { servers: [{ ...s, home: undefined }] }, detail ?? (s.url ?? [s.command, ...(s.args ?? [])].join(' ')).slice(0, 120)) } catch {}
    }
  }
  const folders = async (source: ImportSource, base: string, commands: string) => {
    for (const n of await names(path.join(base, 'skills'))) if (await text(path.join(base, 'skills', n, 'SKILL.md')) !== undefined) add(source, 'skill', n, { from: path.join(base, 'skills', n) })
    for (const n of (await readdir(path.join(base, commands), { recursive: true }).catch(() => [] as string[])).filter((x) => x.endsWith('.md')).sort()) add(source, 'command', n.slice(0, -3).replace(/[\\/]/g, '-'), { from: path.join(base, commands, n) })
    for (const n of (await names(path.join(base, 'agents'))).filter((x) => x.endsWith('.md'))) add(source, 'agent', n.slice(0, -3), { from: path.join(base, 'agents', n) })
  }
  const transcripts = async (source: ImportSource, dir: string, wanted: RegExp, read: (t: string) => { messages: Message[]; project?: string; title?: string } = conversation) => {
    const files = await Promise.all((await readdir(dir, { recursive: true }).catch(() => [] as string[])).filter((f) => wanted.test(f)).map(async (f) => ({ f, s: await stat(path.join(dir, f)).catch(() => undefined) })))
    const recent = files.flatMap(({ f, s }) => (s && s.size < MAX_FILE && Date.now() - s.mtimeMs < DAYS * 86_400_000 ? [{ f, at: s.mtimeMs }] : [])).sort((a, b) => b.at - a.at)
    let taken = 0
    for (const { f, at } of recent) {
      if (taken >= MAX_THREADS) break
      const c = read(await text(path.join(dir, f)) ?? '')
      if (c.messages.length < 2) continue
      taken++
      const project = c.project && (await isDir(c.project)) ? c.project : undefined
      add(source, 'thread', c.title ?? c.messages[0]!.text.replace(/\s+/g, ' ').slice(0, 70), { messages: c.messages, project, at }, `${c.project ?? 'no folder'}, ${new Date(at).toLocaleDateString()}`, path.basename(f, '.jsonl'))
    }
  }

  const claude = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), codex = env.CODEX_HOME || path.join(home, '.codex'), cursor = path.join(home, '.cursor')
  for (const [source, file] of [['Claude Code', path.join(claude, 'CLAUDE.md')], ['Codex', path.join(codex, 'AGENTS.md')]] as const) { const t = await text(file); if (t?.trim()) add(source, 'instructions', path.basename(file), { instructions: t.trim() }, `${t.trim().split('\n').length} lines`) }
  await folders('Claude Code', claude, 'commands'); await folders('Codex', codex, 'prompts'); await folders('Cursor', cursor, 'commands')
  const own = json(await text(env.CLAUDE_CONFIG_DIR ? path.join(claude, '.claude.json') : path.join(home, '.claude.json')))
  servers('Claude Code', own.mcpServers); servers('Codex', tomlServers(await text(path.join(codex, 'config.toml')) ?? '')); servers('Cursor', json(await text(path.join(cursor, 'mcp.json'))).mcpServers)
  otherHooks(json(await text(path.join(claude, 'settings.json')))).forEach((h) => add('Claude Code', 'hook', h.command.slice(0, 80), { hooks: [h] }, h.event, `${h.event} ${h.command}`))
  for (const project of Object.keys(own.projects ?? {})) if (await isDir(project)) {
    add('Claude Code', 'project', project, { project })
    // Its notes about a project lie in a folder named after the path.
    const notes = path.join(claude, 'projects', project.replace(/[^A-Za-z0-9]/g, '-'), 'memory')
    for (const n of (await names(notes)).filter((x) => x.endsWith('.md') && x !== 'MEMORY.md')) {
      const { data, body } = parseFrontmatter(await text(path.join(notes, n)) ?? '')
      if (body.trim()) add('Claude Code', 'memory', (data.description || n.slice(0, -3)).slice(0, 100), { memory: { text: body.trim().slice(0, 1000), project } }, project, `${project}/${n}`)
    }
  }
  await transcripts('Claude Code', path.join(claude, 'projects'), /^[^\\/]+[\\/][\w-]+\.jsonl$/)
  await transcripts('Codex', path.join(codex, 'sessions'), /rollout-[^\\/]*\.jsonl$/)
  // What it was set up to do: plugins, rules for commands, and light or dark.
  const plugins = json(await text(path.join(claude, 'plugins', 'installed_plugins.json'))).plugins ?? {}
  for (const [id, at] of Object.entries(plugins as Record<string, any>)) { const dir = (Array.isArray(at) ? at.at(-1) : at)?.installPath; if (typeof dir === 'string' && await isDir(dir)) add('Claude Code', 'plugin', id.split('@')[0]!, { plugin: dir }, id.split('@')[1], id) }
  const settingsOf = json(await text(path.join(claude, 'settings.json')))
  for (const r of foreignRules(settingsOf)) add('Claude Code', 'setting', r.name, { rule: r.rule, deny: r.deny }, 'Rule')
  const theme = /^(dark|light)/.exec(String(settingsOf.theme ?? own.theme ?? ''))?.[1] as 'dark' | 'light' | undefined
  if (theme) add('Claude Code', 'setting', `${theme} look`, { theme })
  for (const m of (await text(path.join(codex, 'config.toml')) ?? '').matchAll(/^\s*\[projects\.(?:"([^"]+)"|'([^']+)')\]/gm)) { const p = m[1] ?? m[2]!; if (await isDir(p)) add('Codex', 'project', p, { project: p }) }
  for (const n of await names(path.join(codex, 'rules'))) for (const m of (await text(path.join(codex, 'rules', n)) ?? '').matchAll(/prefix_rule\(\s*pattern\s*=\s*\[([^\]]+)\][^)]*?decision\s*=\s*"(allow|prompt|forbidden)"/g)) {
    const prefix = [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!), action = ({ allow: 'allow', prompt: 'ask', forbidden: 'deny' } as const)[m[2] as 'allow']
    if (prefix.length) add('Codex', 'setting', `${action} ${prefix.join(' ')}`, { rule: { action, prefix } }, 'Rule')
  }
  // Cowork keeps a home for each of its sessions, inside the folder of its app.
  const apps = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : process.platform === 'win32' ? env.APPDATA ?? path.join(home, 'AppData', 'Roaming') : env.XDG_CONFIG_HOME || path.join(home, '.config'), cowork = path.join(apps, 'Claude')
  servers('Claude Cowork', json(await text(path.join(cowork, 'claude_desktop_config.json'))).mcpServers)
  await transcripts('Claude Cowork', path.join(cowork, 'local-agent-mode-sessions'), /\.claude[\\/]projects[\\/][^\\/]+[\\/][\w-]+\.jsonl$/)
  const gemini = path.join(home, '.gemini'), anti = path.join(gemini, 'antigravity')
  const said = await text(path.join(gemini, 'GEMINI.md'))
  if (said?.trim()) add('Gemini CLI', 'instructions', 'GEMINI.md', { instructions: said.trim() }, `${said.trim().length} characters`)
  await folders('Gemini CLI', gemini, 'commands-md')
  for (const n of (await readdir(path.join(gemini, 'commands'), { recursive: true }).catch(() => [] as string[])).filter((x) => x.endsWith('.toml')).sort()) {
    const raw = await text(path.join(gemini, 'commands', n)) ?? '', prompt = /^\s*prompt\s*=\s*(?:"""\n?([\s\S]*?)"""|'''\n?([\s\S]*?)'''|"((?:[^"\\]|\\.)*)")/m.exec(raw), about = /^\s*description\s*=\s*"((?:[^"\\]|\\.)*)"/m.exec(raw)?.[1]
    const body = prompt?.[1] ?? prompt?.[2] ?? prompt?.[3]?.replace(/\\n/g, '\n').replace(/\\"/g, '"')
    if (body) add('Gemini CLI', 'command', n.slice(0, -5).replace(/[\\/]/g, '-'), { instructions: undefined, body: `---\ndescription: ${about ?? n}\n---\n${body.replaceAll('{{args}}', '$ARGUMENTS')}` })
  }
  servers('Gemini CLI', json(await text(path.join(gemini, 'settings.json'))).mcpServers)
  await transcripts('Gemini CLI', path.join(gemini, 'tmp'), /chats[\\/][^\\/]+\.json$/, geminiConversation)
  servers('Antigravity', json(await text(path.join(anti, 'mcp_config.json'))).mcpServers)
  await folders('Antigravity', anti, 'global_workflows')
  await transcripts('Cursor', path.join(cursor, 'projects'), /agent-transcripts[\\/].*\.jsonl$/)
  return items
}

export interface ImportTarget {
  data: string
  instructions(text: string): void
  /** False when there is one of that name already. */
  server(s: McpServer): boolean
  hook(h: Hook): void
  memory(m: { text: string; project: string }): void
  project(folder: string): void
  plugin(folder: string): Promise<void>
  rule(r: CommandRule): boolean
  /** A path that no agent may read. */
  deny(p: string): void
  theme(t: 'dark' | 'light'): void
  thread(t: { title: string; messages: Message[]; project?: string; at: number }): Promise<void>
}
/** Takes over the chosen ones. Returns what went wrong, by name. */
export async function takeImports(items: Item[], to: ImportTarget): Promise<{ done: string[]; problems: string[] }> {
  const done: string[] = [], problems: string[] = []
  const place = async (dir: string, name: string) => {
    const at = path.join(to.data, dir, name)
    if (await stat(at).catch(() => undefined)) throw new Error('there is one of that name already')
    await mkdir(path.dirname(at), { recursive: true })
    return at
  }
  for (const { id, name, kind, source, found: f } of items) {
    try {
      const safe = name.replace(/[^\w.-]/g, '-').replace(/^[^\w]+/, '') || 'imported'
      if (f.instructions) to.instructions(`From ${source}:\n${f.instructions}`)
      if (kind === 'skill') await cp(f.from!, await place('skills', safe), { recursive: true, dereference: true })
      if (kind === 'command') await writeFile(await place('workflows', `${safe}.md`), f.body ?? await readFile(f.from!, 'utf8'))
      // Lists of tools and names of models mean nothing here.
      if (kind === 'agent') await writeFile(await place('agents', `${safe}.md`), (await readFile(f.from!, 'utf8')).replace(/^---\n[\s\S]*?\n---/, (head) => head.replace(/^(?:tools|disallowedTools|model|color|permissionMode)\s*:.*\n(?:[ \t]+.*\n)*/gm, '')))
      for (const s of f.servers ?? []) if (!to.server(s)) throw new Error('there is one of that name already')
      for (const h of f.hooks ?? []) to.hook(h)
      if (f.plugin) await to.plugin(f.plugin)
      if (f.rule && !to.rule(f.rule)) throw new Error('there is such a rule already')
      if (f.deny) to.deny(f.deny)
      if (f.theme) to.theme(f.theme)
      if (f.memory) to.memory(f.memory)
      if (kind === 'project') to.project(f.project!)
      if (f.messages) await to.thread({ title: name, messages: f.messages, project: f.project, at: f.at! })
      done.push(id)
    } catch (e) { problems.push(`${name}: ${(e as Error).message}`) }
  }
  return { done, problems }
}
