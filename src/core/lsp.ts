import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { CodeServer, Settings } from '../shared/types'
import { withHelpers } from './helpers'
import { killTree, sandboxArgv, sandboxAvailable, sandboxEnv } from './tools/sandbox'
import { locate } from './tools/paths'
import type { Tool } from './tools/types'

const SERVERS: { files: RegExp; name: string; command: string[] }[] = [
  { files: /\.[cm]?[jt]sx?$/, name: 'typescript-language-server', command: ['typescript-language-server', '--stdio'] },
  { files: /\.pyi?$/, name: 'pyright-langserver', command: ['pyright-langserver', '--stdio'] }, { files: /\.pyi?$/, name: 'pylsp', command: ['pylsp'] },
  { files: /\.go$/, name: 'gopls', command: ['gopls'] }, { files: /\.rs$/, name: 'rust-analyzer', command: ['rust-analyzer'] }, { files: /\.(c|h|cc|cpp|hpp|cxx|m|mm)$/, name: 'clangd', command: ['clangd'] },
  { files: /\.(java)$/, name: 'jdtls', command: ['jdtls'] }, { files: /\.rb$/, name: 'solargraph', command: ['solargraph', 'stdio'] }, { files: /\.php$/, name: 'intelephense', command: ['intelephense', '--stdio'] }, { files: /\.lua$/, name: 'lua-language-server', command: ['lua-language-server'] }, { files: /\.zig$/, name: 'zls', command: ['zls'] },
]
const LANG: Record<string, string> = { ts: 'typescript', tsx: 'typescriptreact', js: 'javascript', jsx: 'javascriptreact', mjs: 'javascript', cjs: 'javascript', mts: 'typescript', cts: 'typescript', py: 'python', pyi: 'python', go: 'go', rs: 'rust', c: 'c', h: 'c', java: 'java', rb: 'ruby', php: 'php', lua: 'lua', zig: 'zig' }
export interface CodePlace { file: string; line: number; text: string }

/** A conversation with one language server, as JSON-RPC over its standard streams. */
class Client {
  private child: ChildProcess
  private buffer = Buffer.alloc(0)
  private waiting = new Map<number, { ok(v: any): void; no(e: Error): void }>()
  private next = 1
  private open = new Map<string, { version: number; text: string }>()
  ready: Promise<void>
  gone = false
  used = Date.now()
  constructor([program, args]: [string, string[]], private root: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(program, args, { cwd: root, env, stdio: ['pipe', 'pipe', 'ignore'], detached: process.platform !== 'win32' })
    const end = () => { this.gone = true; for (const w of this.waiting.values()) w.no(new Error('The language server stopped.')); this.waiting.clear() }
    this.child.on('error', end).on('exit', end)
    this.child.stdin!.on('error', () => {})
    this.child.stdout!.on('data', (d: Buffer) => { this.buffer = Buffer.concat([this.buffer, d]); this.read() })
    this.ready = this.ask('initialize', { processId: null, rootUri: pathToFileURL(root).href, workspaceFolders: [{ uri: pathToFileURL(root).href, name: path.basename(root) }],
      // Otherwise the one for TypeScript answers from single files while it loads the project.
      initializationOptions: { tsserver: { useSyntaxServer: 'never' } }, capabilities: { textDocument: { definition: {}, references: {}, hover: { contentFormat: ['plaintext', 'markdown'] }, documentSymbol: { hierarchicalDocumentSymbolSupport: true }, publishDiagnostics: {} }, workspace: { symbol: {}, configuration: true, workspaceFolders: true } } }, 60_000).then(() => this.tell('initialized', {}))
    this.ready.catch(() => {})
  }
  private read() {
    for (;;) {
      const head = this.buffer.indexOf('\r\n\r\n')
      if (head < 0) return
      const size = Number(/content-length: *(\d+)/i.exec(this.buffer.subarray(0, head).toString())?.[1])
      if (!Number.isFinite(size) || size > 50e6) { this.stop(); return }
      if (this.buffer.length < head + 4 + size) return
      const text = this.buffer.subarray(head + 4, head + 4 + size).toString()
      this.buffer = this.buffer.subarray(head + 4 + size)
      let m: any
      try { m = JSON.parse(text) } catch { continue }
      // Questions of the server: settings are empty, everything else is not supported.
      if (m.method && m.id !== undefined) this.write({ id: m.id, result: m.method === 'workspace/configuration' ? (m.params?.items ?? []).map(() => null) : null })
      else if (m.id !== undefined) { const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result) }
    }
  }
  private write(m: object) { const body = JSON.stringify({ jsonrpc: '2.0', ...m }); if (!this.gone) this.child.stdin!.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`) }
  tell(method: string, params: object) { this.write({ method, params }) }
  ask(method: string, params: object, timeout = 30_000): Promise<any> {
    if (this.gone) return Promise.reject(new Error('The language server stopped.'))
    const id = this.next++
    this.used = Date.now()
    return new Promise((ok, no) => {
      const timer = setTimeout(() => { this.waiting.delete(id); no(new Error('The language server did not answer in time.')) }, timeout)
      this.waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v) }, no: (e) => { clearTimeout(timer); no(e) } })
      this.write({ id, method, params })
    })
  }
  /** Gives the server the file as it is now. */
  async show(file: string): Promise<string> {
    const uri = pathToFileURL(file).href, text = await readFile(file, 'utf8'), was = this.open.get(uri)
    if (!was) this.tell('textDocument/didOpen', { textDocument: { uri, languageId: LANG[path.extname(file).slice(1)] ?? 'plaintext', version: 1, text } })
    else if (was.text !== text) this.tell('textDocument/didChange', { textDocument: { uri, version: was.version + 1 }, contentChanges: [{ text }] })
    this.open.set(uri, { version: (was?.version ?? 0) + (was?.text === text ? 0 : 1), text })
    return uri
  }
  stop() { this.gone = true; if (this.child.pid) killTree(this.child.pid) }
}

const onPath = () => (withHelpers(process.env).PATH ?? '').split(path.delimiter).filter(Boolean)
export class LanguageServers {
  constructor(private wishes: () => Settings['codeServers'] = () => ({ on: true, off: [] })) {}
  private there?: Set<string>
  private installed = () => (this.there ??= new Set(SERVERS.filter((s) => onPath().some((d) => existsSync(path.join(d, s.command[0]!)))).map((s) => s.name)))
  /** Whether there is one for any language, so that the tool is worth its place. */
  any = () => this.wishes().on && [...this.installed()].some((n) => !this.wishes().off.includes(n))
  /** For the settings, which look again each time. */
  list(): CodeServer[] { this.there = undefined; const there = this.installed(); return SERVERS.map((s) => ({ name: s.name, languages: [...new Set(Object.entries(LANG).filter(([ext]) => s.files.test(`x.${ext}`)).map(([, l]) => l.replace(/react$/, '')))].join(', '), installed: there.has(s.name) })) }
  private live = new Map<string, Client>()
  private timer?: ReturnType<typeof setInterval>

  private async client(workspace: string, file: string): Promise<Client> {
    const { on, off } = this.wishes(), fits = SERVERS.filter((s) => s.files.test(file) && !off.includes(s.name))
    if (!on) throw new Error('Language servers are turned off in the settings.')
    if (!fits.length) throw new Error(`No language server is known for ${path.extname(file) || 'this kind of file'}.`)
    const env = withHelpers(process.env), dirs = [path.join(workspace, 'node_modules', '.bin'), ...(env.PATH ?? '').split(path.delimiter)]
    // Not from the project itself, which could put any program there.
    const found = fits.find((s) => dirs.slice(1).some((d) => d && existsSync(path.join(d, s.command[0]!))))
    if (!found) throw new Error(`Install ${fits.map((s) => s.name).join(' or ')} for this.`)
    const key = `${workspace}\n${found.name}`, now = this.live.get(key)
    if (now && !now.gone) { await now.ready; return now }
    // Some of them run code of the project, so they only read it, like other commands.
    const level = (await sandboxAvailable()) ? 'read-only' as const : 'none' as const
    const c = new Client(sandboxArgv(level, workspace, found.command.join(' ')), workspace, sandboxEnv(level))
    this.live.set(key, c)
    this.timer ??= setInterval(() => { for (const [k, x] of this.live) if (x.gone || Date.now() - x.used > 10 * 60_000) { x.stop(); this.live.delete(k) } }, 60_000)
    this.timer.unref()
    await c.ready
    return c
  }

  private async places(raw: any): Promise<CodePlace[]> {
    const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((x) => ({ uri: String(x.uri ?? x.targetUri), line: (x.range ?? x.targetSelectionRange).start.line as number })).filter((x) => x.uri.startsWith('file:')).slice(0, 100)
    const texts = new Map<string, string[]>()
    return Promise.all(list.map(async ({ uri, line }) => {
      const file = fileURLToPath(uri)
      if (!texts.has(file)) texts.set(file, (await readFile(file, 'utf8').catch(() => '')).split('\n'))
      return { file, line: line + 1, text: texts.get(file)![line]?.trim().slice(0, 200) ?? '' }
    }))
  }

  /** Lines and columns count from 1. */
  async ask(workspace: string, action: 'definition' | 'references' | 'hover', file: string, line: number, column: number): Promise<CodePlace[]> {
    const c = await this.client(workspace, file), uri = await c.show(file)
    const at = { textDocument: { uri }, position: { line: line - 1, character: column - 1 } }
    if (action === 'hover') {
      const r = (await c.ask('textDocument/hover', at))?.contents, text = (x: any): string => (typeof x === 'string' ? x : Array.isArray(x) ? x.map(text).join('\n') : x?.value ?? '')
      return text(r).trim() ? [{ file, line, text: text(r).trim().slice(0, 4000) }] : []
    }
    return this.places(await c.ask(`textDocument/${action}`, action === 'references' ? { ...at, context: { includeDeclaration: false } } : at))
  }

  async symbols(workspace: string, file: string): Promise<CodePlace[]> {
    const c = await this.client(workspace, file), uri = await c.show(file), out: CodePlace[] = []
    const walk = (list: any[], depth: number) => { for (const s of list) { out.push({ file, line: (s.selectionRange ?? s.location.range).start.line + 1, text: `${'  '.repeat(depth)}${s.name}${s.detail ? ` ${s.detail}` : ''}` }); if (s.children && depth < 3) walk(s.children, depth + 1) } }
    walk((await c.ask('textDocument/documentSymbol', { textDocument: { uri } })) ?? [], 0)
    return out.slice(0, 400)
  }
  async close() { clearInterval(this.timer); for (const c of this.live.values()) c.stop(); this.live.clear() }
}

/** For the agent: finds by meaning where a text search would find every line with the same letters. */
export const codeTool = (servers: LanguageServers): Tool => ({
  name: 'code_navigation',
  description: 'Ask a language server about code: where a name is defined, where it is used, its type and documentation, or an outline of a file. More exact than search. Give the line and the name as it stands in that line.',
  parameters: { type: 'object', properties: { action: { type: 'string', enum: ['definition', 'references', 'hover', 'outline'] }, path: { type: 'string', description: 'File path, relative to the workspace' }, line: { type: 'integer', description: 'Line number, from 1' }, name: { type: 'string', description: 'The name in that line' } }, required: ['action', 'path'] },
  async run(args, ctx) {
    const { abs, inside, rel } = await locate(ctx.workspace, String(args.path), ctx.folders)
    if (!inside || ctx.access(abs) === 'none') throw new Error('Only files of the workspace can be asked about.')
    const show = (list: CodePlace[]) => list.map((p) => { const r = path.relative(ctx.workspace, p.file); return `${r.startsWith('..') ? p.file : r}:${p.line}: ${p.text}` }).join('\n')
    if (args.action === 'outline') return { text: show(await servers.symbols(ctx.workspace, abs)) || 'Nothing in this file.' }
    const line = Number(args.line), text = (await readFile(abs, 'utf8')).split('\n')[line - 1]
    if (text === undefined) throw new Error(`${rel} has no line ${args.line}.`)
    const name = String(args.name ?? ''), column = name ? text.search(new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`)) : text.search(/\S/)
    if (column < 0) throw new Error(`"${name}" is not in line ${line} of ${rel}.`)
    const found = await servers.ask(ctx.workspace, args.action as 'definition', abs, line, column + 1)
    return { text: found.length ? (args.action === 'hover' ? found[0]!.text : show(found)) : 'The language server found nothing.' }
  },
})
