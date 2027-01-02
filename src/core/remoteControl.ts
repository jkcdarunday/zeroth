import { NAME } from '../shared/brand'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import { createServer as createSecure } from 'node:https'
import { hostname, networkInterfaces } from 'node:os'
import path from 'node:path'
import type { Api, AppState } from '../shared/api'
import type { Device, DeviceRight, EngineEvent, ScheduledTask, Settings, Thread } from '../shared/types'
import type { Duplex } from 'node:stream'
import { Anywhere } from './anywhere'
import { ownCertificate } from './certificate'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { HandedOut, pagePolicy } from './handedOut'
import { relayKey } from '../shared/relayKey'

/** What a paired device may ask for: follow the work, talk to the agent, answer it. Nothing that changes
 *  settings, runs commands directly or writes files, so that a lost phone cannot widen its own rights. */
const ALLOWED = ['dots', 'pages', 'readPage', 'createPage', 'writePage', 'changePage', 'pageVersions', 'pageVersion', 'addPagePicture', 'pagePicture', 'askPage', 'stopPageAsk', 'createDot', 'changeDot', 'cancelWake', 'removeDot', 'removePage', 'getState', 'getThread', 'projectInfo', 'createThread', 'updateThread', 'sideChat', 'rewind', 'retry', 'transcript', 'setArchived', 'fork', 'editMessage', 'chooseAnswer', 'suggestions', 'followUps', 'unqueue', 'arrangeQueue', 'goalLimits', 'keepFile', 'search', 'send', 'approvePlan', 'aside', 'getSkills', 'listRoles', 'setRole',
  'findFiles', 'searchText', 'searchProject', 'showPage', 'saveAs', 'takeFile', 'readFile', 'listDir', 'threadFolders', 'terminalReplay', 'getChanges', 'pictureAt', 'contextUse', 'statistics', 'statusLine', 'stop', 'hurry', 'resolveApproval', 'listModels', 'listPulls', 'viewPull', 'projectPack', 'browserShot', 'browserSeen', 'recordings',
  'recordingFrame', 'taskTimes', 'connectHost', 'takeLink', 'transcribe', 'speak', 'language'] as const satisfies (keyof Api)[]
/** What a device may change about a thread. Anything else would let it reach further: its folder, its sites, its permissions. */
const OF_THREAD = ['title', 'model', 'approvalMode', 'effort', 'pinned', 'unread', 'planning', 'findings', 'start', 'recap', 'follow', 'persistent', 'preset', 'inbox', 'memories']
/** What the user can open to devices as well. */
const RIGHTS: Record<DeviceRight, (keyof Api)[]> = {
  files: ['saveFile', 'editLine', 'fileVersions', 'fileVersion', 'buildTex', 'listFolders', 'deleteThread', 'handOff', 'placesFor', 'moveThread'],
  terminals: ['terminalStart', 'terminalWrite', 'terminalResize', 'terminalClose', 'runCommand'],
  browser: ['browserNavigate', 'browserTabs', 'browserTouch'],
  schedules: ['changeTasks', 'runTask', 'testTask', 'nextTimes'],
  git: ['gitAction', 'suggestCommitMessage', 'suggestPullRequest', 'submitReview', 'pullReply', 'pullReady', 'mergePull', 'mergeLater', 'pullApply', 'pullThread'],
}
const NAMES: Record<DeviceRight, string> = { files: 'Files and folders', terminals: 'Terminals', browser: 'The browser', schedules: 'Scheduled tasks', git: 'Commits and pull requests' }
/** Shows notifications, which phones allow only to such a script. */
const WORKER = `self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(clients.claim()))
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then((all) => { const c = all[0]; if (!c) return clients.openWindow('/'); c.postMessage({ open: e.notification.data }); return c.focus() })) })`
const MANIFEST = JSON.stringify({ name: NAME, short_name: NAME, start_url: '/', display: 'standalone', background_color: '#141414', theme_color: '#141414', icons: [{ src: '/icon.png', sizes: '512x512', type: 'image/png' }] })
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf' }
const MAX_BODY = 40_000_000
const packed = promisify(gzip)
const CODE_LIFE = 5 * 60_000
const hashOf = (s: string) => createHash('sha256').update(s).digest('hex')

/** Settings without keys, programs and paired devices. */
export function withoutSecrets(s: Settings): Settings {
  return { ...s, providers: s.providers.map((p) => ({ ...p, options: {}, request: undefined })), mcpServers: [], hooks: [], channels: [], commandEnv: { ...s.commandEnv, set: {} }, browser: { ...s.browser, passwordTools: [] }, trusted: {}, plugins: {}, devices: [], imageServer: { ...s.imageServer, url: '' }, speechServer: { ...s.speechServer, url: s.speechServer.url && 'set' } }
}

/** An event as devices may see it. */
export const forDevice = (e: EngineEvent): EngineEvent | undefined =>
  e.type === 'link' || e.type === 'open-thread' || e.type === 'browser-activity' || e.type === 'attach' ? undefined : e.type === 'settings' ? { ...e, settings: withoutSecrets(e.settings) } : e

export const localAddresses = () => Object.values(networkInterfaces()).flatMap((n) => n ?? []).filter((n) => n.family === 'IPv4' && !n.internal).map((n) => n.address)

/** Something to notify about, or the end of it. */
export type News = { id: string; thread: string; title: string; text: string; asks?: boolean } | { done: string }

export interface RemoteControlOptions {
  /** Folder with the built user interface. */
  files: string
  /** Where the certificate is kept. */
  data?: string
  icon?: string
  settings(): Settings
  call(method: keyof Api, args: unknown[]): Promise<unknown>
  /** Folders a new thread may start in. */
  projects(): string[]
  setDevices(d: Device[]): Promise<void>
  /** Whether the user sits at this computer and sees it there, so that a phone need not say it too. */
  there?(): boolean
  /** Sends the pages of a thread as pictures until what it returns is called. Only where there is a browser. */
  watchPage?(thread: string, as: string, width: number, send: (data: Buffer) => void): () => void
  /** What pages written by an agent can load, by its path. */
  library?(path: string): string | undefined
  /** Meeting points for phones from anywhere, in tests. */
  bootstrap?: unknown[]
}

/** The user interface for a phone or another computer. Off unless switched on. */
export class RemoteControl {
  private server?: Server
  private at = ''
  private print = ''
  private code?: { hash: string; until: number }
  private watching = new Map<ServerResponse, string>()
  /** Phones with the page closed, which want to know only when something needs the user. */
  private news = new Map<ServerResponse, string>()
  private pages = new Map<ServerResponse, string>()
  private handed = new HandedOut()
  /** The latest answers, by device and request. */
  private answers = new Map<string, Promise<string>>()
  private busy = new Set<string>()
  private authority?: string
  private beat?: ReturnType<typeof setInterval>
  private pulse?: ReturnType<typeof setInterval>
  error?: string
  /** Answers phones that come from anywhere. It listens nowhere itself; `anywhere` hands it their connections. */
  private far?: Server
  private peers = new WeakMap<object, string>()
  private anywhere: Anywhere

  constructor(private o: RemoteControlOptions) {
    this.anywhere = new Anywhere({
      file: path.join(o.data ?? '.', 'anywhere.key'), bootstrap: o.bootstrap, relay: () => relayKey(o.settings().remoteControl.relay) ?? '', take: (s: Duplex, peer) => { this.peers.set(s, peer); this.far?.emit('connection', s) },
      allowed: (peer) => o.settings().devices.some((d) => d.peer === peer) || (!!this.code && Date.now() < this.code.until),
    })
  }
  get running() { return !!this.server?.listening }
  /** A certificate of our own is unknown to devices until they are told to trust it. */
  get ownAuthority() { return !!this.authority }

  private applying: Promise<void> = Promise.resolve()
  /** Follows the settings, one change after the other. */
  apply(): Promise<void> { return (this.applying = this.applying.catch(() => {}).then(() => this.follow())) }
  private async follow() {
    const { on, anywhere, address, port, https, cert, key } = this.o.settings().remoteControl
    const at = on ? `${https ? 'https' : 'http'}://${address}:${port}` : '', print = `${at} ${cert} ${key} ${on && anywhere}`
    const known = new Set(this.o.settings().devices.map((d) => d.id))
    for (const [res, id] of [...this.watching, ...this.news, ...this.pages]) if (!known.has(id)) res.destroy()
    if (this.o.settings().lockdown) for (const res of this.pages.keys()) res.destroy()
    this.anywhere.check()
    if (print === this.print) return
    await this.stop()
    this.print = print
    this.error = undefined
    if (!on) return
    const answer = (req: IncomingMessage, res: ServerResponse) => { void this.handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end() }) }
    this.authority = undefined
    let server: Server
    try {
      if (!https) server = createServer(answer)
      else if (cert && key) server = createSecure({ cert: await readFile(cert), key: await readFile(key) }, answer)
      else {
        const own = await ownCertificate(path.join(this.o.data ?? '.', 'https'), [address, ...localAddresses()])
        this.authority = own.authority
        server = createSecure(own, answer)
      }
    } catch (e) { this.error = `The certificate cannot be used: ${(e as Error).message}`; return }
    await new Promise<void>((ok) => {
      server.once('error', (e: NodeJS.ErrnoException) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} is in use by another program.` : e.code === 'EADDRNOTAVAIL' ? `This computer does not have the address ${address} right now.` : e.message
        ok()
      })
      server.listen(port, address, () => { this.server = server; this.at = at; ok() })
    })
    if (anywhere) {
      this.far = createServer({ keepAliveTimeout: 10 * 60_000 }, answer)
      const failed = (e: Error) => { this.error = `Phones cannot come from anywhere: ${e.message}` }
      await this.anywhere.start().then(() => void this.anywhere.ready.catch(failed), failed)
    }
    this.beat = setInterval(() => { for (const res of this.news.keys()) res.write(':\n\n') }, 25_000)
    // Somebody looks at these, and has to learn soon when nothing comes any more.
    this.pulse = setInterval(() => { for (const res of this.watching.keys()) res.write('event: beat\ndata: 1\n\n') }, 8000)
  }

  async stop() {
    clearInterval(this.beat); clearInterval(this.pulse)
    this.at = this.print = ''
    await this.anywhere.stop()
    this.far = undefined
    const s = this.server
    this.server = undefined
    if (!s) return
    const closed = new Promise((r) => s.close(r))
    s.closeAllConnections()
    this.watching.clear()
    await closed
  }

  /** A link that lets one device in, once and for a few minutes. */
  pair(): { url: string; until: number; app?: string } {
    if (!this.server) throw new Error(this.error ?? 'Remote control is switched off.')
    const code = randomBytes(16).toString('base64url')
    this.code = { hash: hashOf(code), until: Date.now() + CODE_LIFE }
    // After the #, so that it is never part of a request or a log.
    setTimeout(() => this.anywhere.check(), CODE_LIFE + 1000).unref()
    return { url: `${this.at}/#${code}`, until: this.code.until, app: this.anywhere.key && `zeroth://pair/${this.anywhere.key}?name=${encodeURIComponent(hostname())}#${code}` }
  }

  emit(all: EngineEvent) {
    void this.tell(all).catch(() => {})
    const e = this.watching.size ? forDevice(all) : undefined
    if (!e || e.type === 'editors') return
    const text = `data: ${JSON.stringify(e)}\n\n`
    for (const res of this.watching.keys()) {
      // A phone that went to sleep catches up when it connects again.
      if (res.writableLength > 8_000_000) res.destroy()
      else res.write(text)
    }
  }

  /** Only what a phone shows as a notification, since everything else would use up its battery and its data. */
  private async tell(e: EngineEvent, to: Iterable<ServerResponse> = this.news.keys()) {
    if (e.type === 'status' && e.status !== 'idle') this.busy.add(e.threadId)
    const ended = e.type === 'status' && e.status === 'idle' && this.busy.delete(e.threadId)
    if (!this.news.size) return
    const send = (n: News) => { for (const res of to) res.write(`data: ${JSON.stringify(n)}\n\n`) }
    if (e.type === 'approval-resolved') return send({ done: e.id })
    if (!(ended || e.type === 'approval') || this.o.there?.()) return
    const { thread } = (await this.o.call('getThread', [e.type === 'approval' ? e.request.threadId : e.threadId])) as { thread: Thread }
    // The phone keeps what it was told, so of a private chat it hears only that something is up.
    if (thread.temporary) return void ((e.type === 'approval' || !thread.parentId) && send({ id: e.type === 'approval' ? e.request.id : thread.id, thread: thread.parentId ?? thread.id, title: 'Private chat', text: e.type === 'approval' ? 'Needs you' : 'Finished', ...(e.type === 'approval' && { asks: true }) }))
    if (e.type === 'approval') return send({ id: e.request.id, thread: thread.parentId ?? thread.id, title: e.request.options ? `${thread.title} has a question` : `${thread.title} needs your approval`, text: (e.request.options ? e.request.title : `${e.request.title}\n${e.request.detail}`).slice(0, 300), asks: true })
    if (!thread.parentId) send({ id: thread.id, thread: thread.id, title: thread.title, text: (thread.messages.findLast((m) => m.role === 'assistant' && m.text.trim())?.text ?? 'Finished').slice(0, 300) })
  }

  /** What waits for the user when a phone connects, since it may have missed that. Apps that do not know the first line leave it out. */
  private async catchUp(res: ServerResponse) {
    const { approvals } = (await this.o.call('getState', [])) as AppState
    res.write(`pending: ${JSON.stringify(approvals.map((a) => a.id))}\n\n`)
    if (!this.o.there?.()) for (const request of approvals) await this.tell({ type: 'approval', request }, [res])
  }

  private device(req: IncomingMessage): Device | undefined {
    // A browser never sends such a key by itself, so other pages cannot use it.
    const token = /^Bearer ([\w-]+)$/.exec(req.headers.authorization ?? '')?.[1] ?? /(?:^|;\s*)zeroth=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]
    const hash = token && hashOf(token), peer = this.peers.get(req.socket)
    return hash ? this.o.settings().devices.find((d) => d.hash === hash && d.peer === peer) : undefined
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('x-frame-options', 'DENY')
    res.setHeader('referrer-policy', 'no-referrer')
    const text = (status: number, body: string) => this.small(req, res, status, { 'content-type': 'application/json', 'cache-control': 'no-store' }, body), json = (status: number, body: unknown) => text(status, JSON.stringify(body))
    if (req.method === 'POST') {
      // Other websites open in the same browser must not be able to use the cookie.
      const own = /^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin ?? '') && (url.pathname === '/pair' || !!req.headers.authorization)
      if (!own && req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return json(403, { ok: false, error: 'Not allowed' })
      if (url.pathname === '/pair') return this.letIn(await body(req), req, res, json)
      if (url.pathname !== '/api') return json(404, {})
      const device = this.device(req)
      if (!device) return json(401, { ok: false, error: 'This device is not paired.' })
      const { method, args, once } = JSON.parse(await body(req)) as { method: string; args: unknown[]; once?: string }
      return text(200, await this.once(once && `${device.id} ${once}`, async () => {
        try { return JSON.stringify({ ok: true, value: (await this.run(method, args)) ?? null }) } catch (e) { return JSON.stringify({ ok: false, error: (e as Error).message }) }
      }))
    }
    if (req.method !== 'GET') return json(405, {})
    if (url.pathname === '/events') {
      const device = this.device(req)
      if (!device) return json(401, {})
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
      res.write(':\n\n')
      const list = url.searchParams.get('only') === 'news' ? this.news : this.watching
      list.set(res, device.id)
      if (list === this.news) void this.catchUp(res).catch(() => {})
      res.on('close', () => list.delete(res))
      res.on('error', () => {})
      return
    }
    if (url.pathname === '/page') {
      const device = this.device(req), thread = url.searchParams.get('thread') ?? '', as = url.searchParams.get('as') ?? ''
      if (!device) return json(401, {})
      if (this.o.settings().lockdown) return json(403, {})
      if (!this.o.watchPage || !thread || !/^[\w-]{16,64}$/.test(as)) return json(404, {})
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
      req.socket.setNoDelay?.(true)
      // Before the first picture, which may take a while where no page is open.
      res.flushHeaders()
      const end = this.o.watchPage(thread, as, Number(url.searchParams.get('width')), (b) => res.write(b))
      this.pages.set(res, device.id)
      res.on('close', () => { this.pages.delete(res); end() }); res.on('error', () => {})
      return
    }
    // Asked for by a page without an origin, so without the cookie. The same for everybody.
    if (url.pathname.startsWith('/lib/')) {
      const library = this.o.library?.(url.pathname.slice(4))
      if (!library) return json(404, {})
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'access-control-allow-origin': '*' }); res.end(library)
      return
    }
    if (url.pathname.startsWith('/handed/')) {
      if (!this.device(req)) return json(401, {})
      const thing = this.handed.get(url.pathname.slice(8))
      if (!thing) return json(404, {})
      if (thing.name !== undefined) {
        // Goes on where a broken connection left off.
        const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0), rest = thing.data.subarray(from)
        if (from && !rest.length) { res.writeHead(416, { 'content-range': `bytes */${thing.data.length}` }); res.end(); return }
        res.writeHead(from ? 206 : 200, { 'content-type': 'application/octet-stream', 'content-length': rest.length, 'content-disposition': 'attachment', 'cache-control': 'no-store', 'accept-ranges': 'bytes', ...(from && { 'content-range': `bytes ${from}-${thing.data.length - 1}/${thing.data.length}` }) }); res.end(rest)
        return
      }
      res.removeHeader('x-frame-options')
      const at = ['http', 'https'].map((s) => `${s}://${req.headers.host}/lib/`).join(' ')
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': `${pagePolicy(at)}; frame-ancestors 'self'` }); res.end(thing.data)
      return
    }
    const plain = (type: string, data: string | Buffer) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }); res.end(data) }
    if (url.pathname === '/worker.js') return plain('text/javascript', WORKER)
    if (url.pathname === '/app.webmanifest') return plain('application/manifest+json', MANIFEST)
    if (url.pathname === '/icon.png' && this.o.icon) return plain('image/png', await readFile(this.o.icon))
    if (url.pathname === '/zeroth.crt' && this.authority) return plain('application/x-x509-ca-cert', this.authority)
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    // Compared with what is there, so no path can lead out of the folder.
    const all = (await readdir(this.o.files, { recursive: true })).map((f) => f.split(path.sep).join('/'))
    const type = TYPES[path.extname(name)]
    if (!all.includes(name) || !type) return json(404, {})
    const data = await readFile(path.join(this.o.files, name))
    const head = { 'content-type': type, 'cache-control': name === 'index.html' ? 'no-store' : 'public, max-age=31536000, immutable' }
    if (/\.(js|css|svg)$/.test(name)) return this.small(req, res, 200, head, data)
    res.writeHead(200, head)
    res.end(name === 'index.html' ? data.toString().replace('<title>', '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /><link rel="manifest" href="/app.webmanifest" crossorigin="use-credentials" /><link rel="apple-touch-icon" href="/icon.png" /><title>') : data)
  }

  /** Does a thing once, however often a device asks: it asks again when the answer was lost on the way. */
  private once(key: string | undefined, act: () => Promise<string>): Promise<string> {
    const before = key && this.answers.get(key)
    if (before) return before
    const answer = act()
    if (!key) return answer
    this.answers.set(key, answer)
    // Long ones are things looked up, which may be looked up again.
    void answer.then((a) => { if (a.length > 50_000) this.answers.delete(key) })
    if (this.answers.size > 300) this.answers.delete(this.answers.keys().next().value!)
    return answer
  }
  /** Sends text packed where that is worth it: a long thread over a mobile network is a fraction of it then. */
  private async small(req: IncomingMessage, res: ServerResponse, status: number, head: Record<string, string>, body: string | Buffer) {
    const pack = body.length > 1400 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')), data = pack ? await packed(body) : body
    res.writeHead(status, { ...head, ...(pack && { 'content-encoding': 'gzip' }), vary: 'accept-encoding' }); res.end(data)
  }

  private async letIn(raw: string, req: IncomingMessage, res: ServerResponse, json: (s: number, b: unknown) => void) {
    const { code } = JSON.parse(raw) as { code?: string }
    const mine = this.code
    if (!mine || Date.now() > mine.until || hashOf(String(code)) !== mine.hash) return json(403, { ok: false, error: 'That link was used already or is too old. Make a new one in Settings, Connections.' })
    this.code = undefined
    const token = randomBytes(32).toString('base64url'), extension = req.headers.origin?.startsWith('chrome-extension:')
    const peer = this.peers.get(req.socket), name = peer ? `${/Android [\d.]+; ([^;)]+)/.exec(req.headers['user-agent'] ?? '')?.[1] ?? 'Android'}, app` : `${extension ? 'Extension in ' : ''}${nameOf(req.headers['user-agent'] ?? '')}`
    await this.o.setDevices([...this.o.settings().devices.filter((d) => !peer || d.peer !== peer), { id: randomUUID(), name, hash: hashOf(token), added: Date.now(), ...(peer && { peer }) }])
    if (extension) return json(200, { ok: true, key: token })
    res.setHeader('set-cookie', `zeroth=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${req.headers.origin?.startsWith('https:') ? '; Secure' : ''}`)
    json(200, { ok: true })
  }

  /** `folders` are open in the user's editor, so threads may start there too. */
  async run(method: string, args: unknown[], folders: string[] = []): Promise<unknown> {
    if (!Array.isArray(args)) throw new Error('Not allowed')
    const { may } = this.o.settings().remoteControl
    if (!(ALLOWED as readonly string[]).includes(method) && !may.some((r) => (RIGHTS[r] as string[] | undefined)?.includes(method))) {
      const right = (Object.keys(RIGHTS) as DeviceRight[]).find((r) => (RIGHTS[r] as string[]).includes(method))
      throw new Error(right ? `${NAMES[right]} ${right === 'browser' ? 'is' : 'are'} not open to other devices. That can be changed on the computer, in Settings, Connections.` : 'This works only on the computer itself.')
    }
    const full = (t?: ScheduledTask) => t?.approvalMode === 'full'
    if (method === 'testTask' && full(args[0] as ScheduledTask)) throw new Error('Full access can be given only on the computer itself.')
    if (method === 'changeTasks' && (args[0] as ScheduledTask[]).some((t) => full(t) && !this.o.settings().tasks.some((x) => x.id === t.id && x.approvalMode === t.approvalMode && x.prompt === t.prompt))) throw new Error('Full access can be given only on the computer itself.')
    if (method === 'takeLink') return undefined
    if (method === 'createThread' && args[0] !== '' && !may.includes('files') && ![...this.o.projects(), ...folders].includes(args[0] as string)) throw new Error('From here, new threads can start only in folders used before.')
    if (method === 'updateThread' && (args[1] as { approvalMode?: string })?.approvalMode === 'full') throw new Error('Full access can be given only on the computer itself.')
    if (method === 'updateThread' && ('profile' in (args[1] as object) || 'grants' in (args[1] as object))) throw new Error('Profiles can be chosen only on the computer itself.')
    if (method === 'updateThread' && Object.keys(args[1] as object).some((k) => !OF_THREAD.includes(k))) throw new Error('That can be changed only on the computer itself.')
    if (this.o.settings().lockdown && !method.startsWith('get')) throw new Error('This computer is in lockdown.')
    if (method === 'showPage') return `/handed/${this.handed.put({ data: Buffer.from(String(args[0]).slice(0, 5_000_000).replaceAll('zeroth-page://lib/', '/lib/')) })}`
    if (method === 'saveAs') return `/handed/${this.handed.put({ name: String(args[0]), data: Buffer.from(String(args[1]), 'base64') })}`
    // The keyboard of the computer stays with whoever sits there.
    if (method === 'browserNavigate' && typeof args[1] === 'object') delete (args[1] as { focus?: boolean }).focus
    const value = await this.o.call(method as keyof Api, args)
    if (method === 'takeFile') return `/handed/${this.handed.put({ name: String(args[1]), data: Buffer.from(String(value), 'base64') })}`
    return method === 'getState' ? { ...(value as AppState), editors: [], settings: withoutSecrets((value as AppState).settings), extensions: [], extensionsDir: '', dataDir: '' } : value
  }
}

function nameOf(agent: string): string {
  const system = /iPhone|iPad|Android|Windows|Macintosh|Linux/.exec(agent)?.[0]?.replace('Macintosh', 'Mac') ?? 'Unknown device'
  const browser = /Firefox|Edg|SamsungBrowser|Chrome|Safari/.exec(agent)?.[0]?.replace('Edg', 'Edge').replace('SamsungBrowser', 'Samsung Internet')
  return browser ? `${system}, ${browser}` : system
}

async function body(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = []
  let size = 0
  for await (const p of req) {
    size += (p as Buffer).length
    if (size > MAX_BODY) throw new Error('too large')
    parts.push(p as Buffer)
  }
  return Buffer.concat(parts).toString('utf8')
}
