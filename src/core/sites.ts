import { type ChildProcess, spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { type IncomingMessage, type Server, type ServerResponse, createServer, request } from 'node:http'
import { createServer as createSecure } from 'node:https'
import { type AddressInfo, connect, createServer as createNet } from 'node:net'
import { networkInterfaces } from 'node:os'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import { type Site, type SiteChange, type SiteGuess, type SiteState, STARTERS } from '../shared/sites'
import { ownCertificate } from './certificate'
import { git } from './git'
import { exec, killTree, sandboxEnv, shellArgv } from './tools/sandbox'
import { type Tool, str } from './tools/types'
import type { Vault } from './vault'

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', map: 'application/json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', wasm: 'application/wasm', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', webmanifest: 'application/manifest+json' }
/** Never part of a version: history, keys, and what can be installed again. */
const LEFT_OUT = /^(\.git|\.hg|\.svn|\.env.*|\.ssh|\.npmrc|\.netrc|\.DS_Store|.*\.pem|.*\.key|id_rsa.*|id_ed25519.*)$/i
const MOST = 600e6, WORD = /^(localhost|127\.0\.0\.1|\[::1\])$/
const day = () => new Date().toISOString().slice(0, 10)
const same = (a: string, b: string) => { const [x, y] = [a, b].map((s) => createHash('sha256').update(s).digest()); return timingSafeEqual(x!, y!) }
const sizeOf = async (dir: string): Promise<{ size: number; files: number }> => { let size = 0, files = 0; for (const e of await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) if (e.isFile()) { files++; size += (await stat(path.join(e.parentPath, e.name)).catch(() => ({ size: 0 }))).size } return { size, files } }

interface Kept { sites: Site[]; secret: Record<string, { key: string; salt?: string; hash?: string }>; visits: Record<string, Record<string, { views: number; visitors: number; paths: Record<string, number> }>> }
interface Live { /** Once it listens. */ server?: Server; at: string; child?: ChildProcess; inner?: number; secure: boolean; gone?: boolean; sockets: Set<Duplex> }

/** Sites that this computer serves: versions of a folder, each on a port of its own. */
export class Sites {
  private kept: Kept = { sites: [], secret: {}, visits: {} }
  private live = new Map<string, Live>()
  private logs = new Map<string, string>()
  private busy = new Map<string, string>()
  private errors = new Map<string, string>()
  private seen = new Map<string, Set<string>>()
  private salt = { day: '', value: '' }
  private tries = new Map<string, { n: number; at: number }>()
  private later?: ReturnType<typeof setTimeout>
  private over = false

  constructor(private dir: string, private vault: Vault | undefined, private changed: () => void) {}

  async load() {
    try { this.kept = { ...this.kept, ...JSON.parse(await readFile(path.join(this.dir, 'sites.json'), 'utf8')) as Kept } } catch {}
    for (const s of this.kept.sites) for (const e of s.env) if (e.value.startsWith('sealed:')) try { e.value = this.vault?.open(e.value.slice(7)) ?? '' } catch { e.value = '' }
    for (const s of this.kept.sites) if (s.live) void this.serve(s)
  }
  private async save() {
    const sites = this.kept.sites.map((s) => ({ ...s, env: s.env.map((e) => ({ ...e, value: this.vault && e.value ? `sealed:${this.vault.seal(e.value)}` : e.value })) }))
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writeFile(path.join(this.dir, 'sites.json.new'), JSON.stringify({ ...this.kept, sites }), { mode: 0o600 })
    await rename(path.join(this.dir, 'sites.json.new'), path.join(this.dir, 'sites.json'))
    this.changed()
  }
  private get(id: string) { const s = this.kept.sites.find((x) => x.id === id); if (!s) throw new Error('That site is gone.'); return s }
  private at = (s: Site, ...rest: string[]) => path.join(this.dir, s.id, ...rest)

  async all(): Promise<SiteState[]> {
    return Promise.all(this.kept.sites.map(async (s) => {
      const v = this.kept.visits[s.id] ?? {}, days = Object.keys(v).sort(), top: Record<string, number> = {}, on = this.live.get(s.id), key = this.kept.secret[s.id]!.key
      for (const d of days.slice(-30)) for (const [p, n] of Object.entries(v[d]!.paths)) top[p] = (top[p] ?? 0) + n
      const hosts = ['localhost', ...(s.sharing === 'me' ? [] : lan())], bases = [...hosts.map((h) => `${s.https ? 'https' : 'http'}://${h}:${s.port}/`), ...(s.address ? [`${s.address.replace(/\/+$/, '')}/`] : [])]
      return { ...s, running: !!on?.server, error: this.errors.get(s.id), urls: bases.map((b, i) => (s.sharing === 'link' && i ? `${b}?key=${key}` : b)), busy: this.busy.get(s.id), log: this.logs.get(s.id) ?? '', dataSize: (await sizeOf(this.at(s, 'data'))).size, locked: !!this.kept.secret[s.id]!.hash, visits: days.slice(-90).map((d) => ({ day: d, views: v[d]!.views, visitors: v[d]!.visitors })), top: Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 10) }
    }))
  }

  /** What a folder looks like, for a start. */
  async guess(folder: string): Promise<SiteGuess> {
    const has = (f: string) => stat(path.join(folder, f)).then(() => true, () => false), name = path.basename(folder)
    const pack = await readFile(path.join(folder, 'package.json'), 'utf8').then((t) => JSON.parse(t) as { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }, () => undefined), libs = { ...pack?.dependencies, ...pack?.devDependencies }, build = pack?.scripts?.build ? 'npm run build' : ''
    if (libs.next || libs.nuxt || libs['@sveltejs/kit'] || libs['@remix-run/node'] || libs.express || libs.fastify || libs.hono) return { name, build, output: '.', start: pack?.scripts?.start ? 'npm start' : libs.next ? 'npx next start -p $PORT' : '', single: false, why: 'It has a server of its own, which must listen on $PORT.', fits: true }
    if (build) { for (const d of ['dist', 'build', 'out', 'public', '_site']) if (await has(path.join(d, 'index.html'))) return { name, build, output: d, start: '', single: !!(libs.react || libs.vue || libs.svelte), why: `The build puts pages in ${d}.`, fits: true }; return { name, build, output: libs['react-scripts'] ? 'build' : 'dist', start: '', single: !!(libs.react || libs.vue || libs.svelte), why: 'It has a build; check where it puts the pages.', fits: true } }
    for (const d of ['.', 'public', 'docs', 'dist', 'site', '_site']) if (await has(path.join(d, 'index.html'))) return { name, build: '', output: d, start: '', single: false, why: d === '.' ? 'Pages without a build.' : `Pages in ${d}.`, fits: true }
    for (const f of ['server.mjs', 'server.js']) if (await has(f)) return { name, build: '', output: '.', start: `node ${f}`, single: false, why: `${f} must listen on $PORT.`, fits: true }
    return { name, build: '', output: '.', start: '', single: false, why: 'No page and no server were found here. Ask an agent to make one.', fits: false }
  }
  /** A folder with something to begin from. */
  async starter(name: string, which: number): Promise<{ folder: string; start: string }> {
    const from = STARTERS[which]!, folder = path.join(this.dir, 'made', `${name.toLowerCase().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'site'}-${randomUUID().slice(0, 4)}`)
    await mkdir(folder, { recursive: true })
    for (const [f, text] of Object.entries(from.files)) await writeFile(path.join(folder, f), text)
    await git(folder, ['init', '-q', '-b', 'main']).catch(() => {})
    return { folder, start: from.start ?? '' }
  }

  async create(folder: string, o: SiteChange): Promise<string> {
    if (!path.isAbsolute(folder) || !(await stat(folder)).isDirectory()) throw new Error(`Not a folder: ${folder}`)
    const g = await this.guess(folder), taken = new Set(this.kept.sites.map((s) => s.port))
    let port = 47700
    while (taken.has(port) || !(await free(port))) port++
    const s: Site = { id: randomUUID(), name: g.name, made: Date.now(), folder, build: g.build, output: g.output, start: g.start, single: g.single, port, sharing: 'me', https: false, address: '', env: [], versions: [] }
    this.kept.sites.push(s)
    this.kept.secret[s.id] = { key: randomBytes(18).toString('base64url') }
    await this.change(s.id, o)
    return s.id
  }
  async change(id: string, { password, renew, ...c }: SiteChange) {
    const s = this.get(id), secret = this.kept.secret[id]!
    if (c.port !== undefined && (!Number.isInteger(c.port) || c.port < 1024 || c.port > 65535 || this.kept.sites.some((x) => x !== s && x.port === c.port))) throw new Error('That port cannot be used, or another site has it.')
    if (c.output !== undefined && (path.isAbsolute(c.output) || path.normalize(c.output).startsWith('..'))) throw new Error('The folder to serve must be within the project.')
    if (c.address && !/^https?:\/\/[^\s/]+\/?$/i.test(c.address)) throw new Error('The address must look like https://example.com')
    if (c.env?.some((e) => !/^[A-Za-z_]\w*$/.test(e.name))) throw new Error('Names of values have letters, digits and _ only.')
    if (password) { const salt = randomBytes(16).toString('hex'); Object.assign(secret, { salt, hash: scryptSync(password, salt, 32).toString('hex'), key: randomBytes(18).toString('base64url') }) }
    if (renew) secret.key = randomBytes(18).toString('base64url')
    if ((c.sharing ?? s.sharing) === 'password' && !secret.hash) throw new Error('Set a password first.')
    Object.assign(s, c)
    await this.save()
    if (s.live && ['port', 'sharing', 'https', 'env', 'start', 'single'].some((k) => k in c)) await this.serve(s)
  }
  async remove(id: string) {
    const s = this.get(id)
    await this.stopOne(id)
    this.kept.sites = this.kept.sites.filter((x) => x !== s)
    delete this.kept.secret[id]; delete this.kept.visits[id]
    await this.save()
    await rm(this.at(s), { recursive: true, force: true })
  }

  /** Builds, keeps a copy, and serves it when asked. */
  async version(id: string, note: string, publish: boolean, build = true, from?: string): Promise<string> {
    const s = this.get(id)
    if (this.busy.has(id)) throw new Error('Something is being made already.')
    const folder = from ?? s.folder
    try {
      if (s.build && build) {
        this.busy.set(id, 'Building'); this.changed()
        const r = await exec(shellArgv(s.build), { cwd: folder, env: { ...sandboxEnv('workspace-write'), ...values(s), CI: '1' }, signal: AbortSignal.timeout(900_000), timeoutMs: 900_000 })
        this.log(id, `$ ${s.build}\n${r.output}\n`)
        if (r.code) throw new Error(`The build ended with ${r.timedOut ? 'no end in 15 minutes' : `code ${r.code}`}.\n${r.output.slice(-1500)}`)
      }
      this.busy.set(id, 'Copying'); this.changed()
      const real = await realpath(folder), root = await realpath(path.resolve(folder, s.output)).catch(() => { throw new Error(`There is no folder "${s.output}" in the project.`) })
      if (root !== real && !root.startsWith(real + path.sep)) throw new Error('The folder to serve must be within the project.')
      const v = randomUUID().slice(0, 8), to = this.at(s, 'versions', v)
      let size = 0, files = 0
      await mkdir(path.dirname(to), { recursive: true, mode: 0o700 })
      try {
        await cp(root, to, { recursive: true, verbatimSymlinks: true, filter: async (f) => {
          if (f !== root && (LEFT_OUT.test(path.basename(f)) || (!s.start && path.basename(f) === 'node_modules'))) return false
          const i = await lstat(f)
          // A link could lead anywhere on this computer.
          if (i.isSymbolicLink()) { const t = await realpath(f).catch(() => ''); return !!s.start && t.startsWith(real + path.sep) }
          if (i.isFile()) { files++; size += i.size; if (size > MOST) throw new Error('That is more than 600 MB. Serve a smaller folder.') }
          return i.isFile() || i.isDirectory()
        } })
      } catch (e) { await rm(to, { recursive: true, force: true }); throw e }
      if (!files) { await rm(to, { recursive: true, force: true }); throw new Error(`"${s.output}" is empty.`) }
      const commit = (await git(folder, ['rev-parse', '--short', 'HEAD']).catch(() => '')).trim()
      s.versions.push({ id: v, at: Date.now(), note: note.slice(0, 300), size, files, ...(commit && { commit }) })
      for (const old of s.versions.filter((x) => x.id !== s.live && x.id !== v).slice(0, -29)) { s.versions.splice(s.versions.indexOf(old), 1); await rm(this.at(s, 'versions', old.id), { recursive: true, force: true }) }
      if (publish) s.live = v
      await this.save()
      if (publish) { this.busy.set(id, 'Starting'); await this.serve(s) }
      return v
    } finally { this.busy.delete(id); this.changed() }
  }
  /** Serves an earlier or later version, or nothing any more. */
  async publish(id: string, version?: string) {
    const s = this.get(id)
    if (version && !s.versions.some((v) => v.id === version)) throw new Error('That version is gone.')
    s.live = version
    await this.save()
    if (version) await this.serve(s); else await this.stopOne(id)
    this.changed()
  }
  /** The files of a version as a new project. */
  async copyTo(id: string, folder: string): Promise<string> {
    const s = this.get(id), v = s.live ?? s.versions.at(-1)?.id
    if (!v) throw new Error('It has no version yet.')
    const to = path.join(folder, s.name.replace(/[^\w.-]+/g, '-') + '-copy')
    await cp(this.at(s, 'versions', v), to, { recursive: true, errorOnExist: true, force: false })
    return to
  }

  private log(id: string, text: string) {
    this.logs.set(id, ((this.logs.get(id) ?? '') + text).slice(-20_000))
    clearTimeout(this.later)
    this.later = setTimeout(() => this.changed(), 400)
  }
  private async stopOne(id: string) {
    const l = this.live.get(id)
    this.live.delete(id)
    if (!l) return
    l.gone = true
    killTree(l.child?.pid, 'SIGTERM')
    for (const x of l.sockets) x.destroy()
    const { server } = l
    if (!server) return
    const closed = new Promise((r) => server.close(r))
    server.closeAllConnections()
    await closed
  }
  async stop() { this.over = true; clearTimeout(this.later); await Promise.all([...this.live.keys()].map((id) => this.stopOne(id))) }

  private async serve(s: Site) {
    await this.stopOne(s.id)
    this.errors.delete(s.id)
    if (this.over || !s.live) return
    const root = this.at(s, 'versions', s.live), l: Live = { at: root, secure: s.https, sockets: new Set() }
    this.live.set(s.id, l)
    try {
      if (s.start) await this.run(s, l)
      if (l.gone) return
      const answer = (req: IncomingMessage, res: ServerResponse) => void this.handle(s, l, req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end() })
      const server = s.https ? createSecure(await ownCertificate(path.join(this.dir, 'https'), ['127.0.0.1', ...lan()]), answer) : createServer(answer)
      server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => this.upgrade(s, l, req, socket, head))
      await new Promise<void>((ok, no) => { server.once('error', (e: NodeJS.ErrnoException) => no(new Error(e.code === 'EADDRINUSE' ? `Port ${s.port} is in use by another program.` : e.message))); server.listen(s.port, s.sharing === 'me' ? '127.0.0.1' : '0.0.0.0', () => ok()) })
      l.server = server
      if (l.gone) server.close()
    } catch (e) {
      killTree(l.child?.pid, 'SIGTERM')
      if (l.gone) return
      this.live.delete(s.id)
      this.errors.set(s.id, (e as Error).message)
    }
    this.changed()
  }
  private async run(s: Site, l: Live) {
    const inner = l.inner = await new Promise<number>((ok) => { const n = createNet().listen(0, '127.0.0.1', () => { const { port } = n.address() as AddressInfo; n.close(() => ok(port)) }) }), data = this.at(s, 'data')
    await mkdir(data, { recursive: true, mode: 0o700 })
    const [cmd, args] = shellArgv(s.start), child = l.child = spawn(cmd, args, { cwd: l.at, env: { ...sandboxEnv('workspace-write'), NODE_ENV: 'production', ...values(s), PORT: String(inner), HOST: '127.0.0.1', DATA_DIR: data }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true })
    this.log(s.id, `$ ${s.start}\n`)
    let gone = false
    const begun = Date.now()
    child.stdout?.on('data', (d) => this.log(s.id, String(d))); child.stderr?.on('data', (d) => this.log(s.id, String(d)))
    child.on('error', () => { gone = true })
    child.on('close', (code) => {
      gone = true
      if (l.gone || !l.server) return
      this.log(s.id, `Ended with code ${code}.\n`)
      // One that ran for a while is started again; one that falls over at once would do so for ever.
      if (Date.now() - begun > 30_000) void this.serve(s); else void this.stopOne(s.id).then(() => { this.errors.set(s.id, 'The server ended. Look at its log.'); this.changed() })
    })
    for (let i = 0; i < 150; i++) {
      if (l.gone) return
      if (gone) throw new Error(`The server did not start.\n${(this.logs.get(s.id) ?? '').slice(-800)}`)
      if (await new Promise<boolean>((ok) => { const c = connect(inner, '127.0.0.1', () => { c.destroy(); ok(true) }); c.once('error', () => ok(false)) })) return
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error('Nothing listened on $PORT within 30 seconds.')
  }

  private pass = (s: Site) => createHmac('sha256', this.kept.secret[s.id]!.key).update(`${s.id}${s.sharing}`).digest('base64url')
  private may(s: Site, req: IncomingMessage): boolean {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '')
    // Pages elsewhere can point a name of theirs at this computer.
    if (s.sharing === 'me') return WORD.test(host) || (!!s.address && host === new URL(s.address).hostname)
    if (s.sharing === 'all') return true
    const cookie = new RegExp(`(?:^|; )site_${s.port}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1]
    return !!cookie && same(cookie, this.pass(s))
  }
  private async handle(s: Site, l: Live, req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x'), secret = this.kept.secret[s.id]!, enter = () => { url.searchParams.delete('key'); const to = `${url.pathname.replace(/^\/+/, '/')}${url.search}`; res.writeHead(303, { location: to, 'set-cookie': `site_${s.port}=${this.pass(s)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${l.secure ? '; Secure' : ''}` }); res.end() }
    if (!this.may(s, req)) {
      const who = req.socket.remoteAddress ?? '', t = this.tries.get(who)
      const deny = (code: number, text: string, form = false) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" }); res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Locked</title><style>:root{color-scheme:light dark}body{font:17px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center}input,button{font:inherit;padding:8px 12px;margin:4px}</style><p>${text}</p>${form ? '<form method="post" action="/__enter"><input type="password" name="password" autofocus aria-label="Password"><button>Open</button></form>' : ''}`) }
      if (t && t.n >= 8 && Date.now() - t.at < 300_000) return deny(429, 'Too many tries. Wait five minutes.')
      const wrong = () => this.tries.set(who, { n: (t && Date.now() - t.at < 300_000 ? t.n : 0) + 1, at: Date.now() })
      const key = url.searchParams.get('key')
      if (s.sharing === 'link' && key) { if (same(key, secret.key)) return enter(); wrong() }
      if (s.sharing === 'password' && req.method === 'POST' && url.pathname === '/__enter') {
        let body = ''
        for await (const part of req) { body += part; if (body.length > 2000) return deny(413, 'Too long.') }
        const given = new URLSearchParams(body).get('password') ?? ''
        if (secret.hash && same(scryptSync(given, secret.salt!, 32).toString('hex'), secret.hash)) { url.pathname = '/'; return enter() }
        wrong()
        return deny(401, 'That is not the password.', true)
      }
      return deny(s.sharing === 'me' ? 403 : 401, s.sharing === 'password' ? 'This site needs a password.' : s.sharing === 'link' ? 'This site opens only with the link that its owner shares.' : 'This site is private.', s.sharing === 'password')
    }
    if (url.searchParams.has('key') && s.sharing === 'link' && same(url.searchParams.get('key')!, secret.key)) return enter()
    if (l.inner) {
      if (/text\/html/.test(req.headers.accept ?? '') && req.method === 'GET') this.count(s, url.pathname, req)
      const up = request({ host: '127.0.0.1', port: l.inner, method: req.method, path: req.url, headers: this.inward(s, l, req) }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res) })
      up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('The server of this site does not answer.') })
      res.on('close', () => up.destroy())
      return void req.pipe(up)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return void res.end() }
    let name: string
    try { name = decodeURIComponent(url.pathname) } catch { res.writeHead(400); return void res.end() }
    const look = async (f: string) => { const abs = path.join(l.at, f); if (abs !== l.at && !abs.startsWith(l.at + path.sep)) return undefined; const i = await lstat(abs).catch(() => undefined); return i?.isFile() ? { abs, size: i.size, at: i.mtimeMs } : undefined }
    const parts = name.split(/[\\/]/), hidden = name.includes('\0') || parts.some((p) => p === '..' || (p.startsWith('.') && p !== '.well-known' && p !== '.'))
    let code = 200, hit = hidden ? undefined : (await look(name)) ?? (name.endsWith('/') ? await look(`${name}index.html`) : await look(`${name}.html`))
    if (!hit && !hidden && !name.endsWith('/') && (await look(`${name}/index.html`))) { res.writeHead(301, { location: `${url.pathname.replace(/^\/+/, '/')}/${url.search}` }); return void res.end() }
    if (!hit && s.single && !path.extname(name)) hit = await look('index.html')
    if (!hit) { code = 404; hit = await look('404.html') }
    if (!hit) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return void res.end('There is no such page.') }
    const type = TYPES[path.extname(hit.abs).slice(1).toLowerCase()] ?? 'application/octet-stream', tag = `"${s.live}-${hit.size}-${Math.round(hit.at)}"`
    if (type.startsWith('text/html') && code === 200) this.count(s, name, req)
    const head: Record<string, string | number> = { 'content-type': type, etag: tag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' }
    if (req.headers['if-none-match'] === tag && code === 200) { res.writeHead(304, head); return void res.end() }
    const range = code === 200 ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') : null, from = range?.[1] ? Number(range[1]) : range?.[2] ? Math.max(0, hit.size - Number(range[2])) : 0, to = range?.[1] && range[2] ? Math.min(hit.size - 1, Number(range[2])) : hit.size - 1
    if (range && (range[1] || range[2])) { if (from > to) { res.writeHead(416, { 'content-range': `bytes */${hit.size}` }); return void res.end() } code = 206; head['content-range'] = `bytes ${from}-${to}/${hit.size}` }
    res.writeHead(code, { ...head, 'content-length': Math.max(0, to - from + 1) })
    if (req.method === 'HEAD' || !hit.size) return void res.end()
    createReadStream(hit.abs, { start: from, end: to }).on('error', () => res.destroy()).pipe(res)
  }
  /** Our own cookie is no business of the server behind. */
  private inward(s: Site, l: Live, req: IncomingMessage) {
    const { cookie, ...rest } = req.headers, own = cookie?.split('; ').filter((c) => !c.startsWith(`site_${s.port}=`)).join('; ')
    return { ...rest, ...(own && { cookie: own }), 'x-forwarded-for': req.socket.remoteAddress ?? '', 'x-forwarded-proto': l.secure ? 'https' : 'http', 'x-forwarded-host': req.headers.host ?? '' }
  }
  private upgrade(s: Site, l: Live, req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on('error', () => {})
    if (!l.inner || !this.may(s, req)) return void socket.destroy()
    const up = connect(l.inner, '127.0.0.1', () => { up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(this.inward(s, l, req)).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${k}: ${x}\r\n`)).join('')}\r\n`); up.write(head); up.pipe(socket).pipe(up) })
    l.sockets.add(socket)
    const end = () => { l.sockets.delete(socket); up.destroy(); socket.destroy() }
    up.on('error', end); up.on('close', end); socket.on('close', end)
  }
  /** Who came is known only as a number that changes every day. */
  private count(s: Site, page: string, req: IncomingMessage) {
    const d = day()
    if (this.salt.day !== d) { this.salt = { day: d, value: randomBytes(16).toString('hex') }; this.seen.clear() }
    const of = (this.kept.visits[s.id] ??= {}), today = (of[d] ??= { views: 0, visitors: 0, paths: {} }), seen = this.seen.get(s.id) ?? new Set(), who = createHash('sha256').update(`${this.salt.value}${req.headers['x-forwarded-for'] ?? req.socket.remoteAddress}${req.headers['user-agent']}`).digest('base64')
    this.seen.set(s.id, seen)
    today.views++
    if (!seen.has(who) && seen.size < 100_000) { seen.add(who); today.visitors++ }
    const p = page.slice(0, 120)
    if (p in today.paths || Object.keys(today.paths).length < 200) today.paths[p] = (today.paths[p] ?? 0) + 1
    for (const old of Object.keys(of).sort().slice(0, -90)) delete of[old]
    if (!this.saving) this.saving = setTimeout(() => { this.saving = undefined; if (!this.over) void this.save().catch(() => {}) }, 5000)
  }
  private saving?: ReturnType<typeof setTimeout>

  tool(): Tool {
    const s = (description: string) => ({ type: 'string', description })
    return {
      name: 'sites',
      description: 'Sites that this computer serves from a folder. "list"; "create" one from this project; "publish" what is in the project now as a new version and serve it; "save" a version without serving it; "serve" an earlier "version"; "stop". Use it only when the user wants a site published. Build first with run_command and set "output" to the folder with the pages; a server must listen on $PORT and keep its data in $DATA_DIR.',
      parameters: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['list', 'create', 'publish', 'save', 'serve', 'stop'] }, site: s('Name or ID'), name: s('For create'), output: s('For create: folder with the pages, within the project; "." for all of it'), start: s('For create: command that starts a server, if files are not enough'), version: s('For serve'), note: s('What is new, for publish and save') } },
      run: async (args, ctx) => {
        const action = str(args, 'action'), o = args as Record<string, string | undefined>, all = await this.all()
        const line = (x: SiteState) => `${x.id.slice(0, 8)} ${x.name}: ${x.running ? `served at ${x.urls[0]}` : x.error ?? 'not served'}, open to ${{ me: 'this computer only', link: 'those with the link', password: 'those with the password', all: 'everyone on the network' }[x.sharing]}, from ${x.folder}${x.output === '.' ? '' : `/${x.output}`}\n  versions: ${x.versions.slice(-6).map((v) => `${v.id}${v.id === x.live ? ' (served)' : ''} ${v.note}`).join('; ') || 'none'}`
        if (action === 'list') return { text: all.map(line).join('\n') || 'None.' }
        const done = async (id: string) => ({ text: line((await this.all()).find((x) => x.id === id)!) })
        if (action === 'create') {
          await ctx.approve('Make a site from this project', `${o.name ?? path.basename(ctx.workspace)}\nServes: ${o.output ?? 'as found'}${o.start ? `\nRuns outside the sandbox: ${o.start}` : ''}\nOnly this computer can open it until you share it.`)
          return done(await this.create(ctx.workspace, { build: '', ...(o.name && { name: o.name.slice(0, 80) }), ...(o.output !== undefined && { output: o.output }), start: o.start ?? '' }))
        }
        const x = all.find((a) => a.name === o.site || (o.site && o.site.length >= 6 && a.id.startsWith(o.site))) ?? (o.site ? undefined : all.find((a) => a.folder === ctx.workspace))
        if (!x) throw new Error('There is no such site. Use "list" or "create".')
        await ctx.approve({ publish: 'Publish the site', save: 'Save a version of the site', serve: 'Serve another version', stop: 'Take the site down' }[action] ?? 'Change the site', `${x.name}, open to ${{ me: 'this computer only', link: 'those with the link', password: 'those with the password', all: 'everyone on the network' }[x.sharing]}${x.start && action !== 'stop' ? `\nRuns outside the sandbox: ${x.start}` : ''}${o.version ? `\nVersion ${o.version}` : ''}${o.note ? `\n${o.note}` : ''}`)
        if (action === 'publish' || action === 'save') await this.version(x.id, o.note ?? '', action === 'publish', false, x.folder)
        else if (action === 'serve') await this.publish(x.id, x.versions.find((v) => o.version && v.id.startsWith(o.version))?.id ?? (() => { throw new Error('There is no such version.') })())
        else if (action === 'stop') await this.publish(x.id)
        else throw new Error('Unknown action')
        return done(x.id)
      },
    }
  }
}
const values = (s: Site) => Object.fromEntries(s.env.map((e) => [e.name, e.value]))
const lan = () => Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)
const free = (port: number) => new Promise<boolean>((ok) => { const n = createNet().once('error', () => ok(false)).listen(port, '127.0.0.1', () => n.close(() => ok(true))) })
