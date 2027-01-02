import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Certificate, type ContextMenuParams, type DownloadItem, type Session, app, nativeImage, session, type NativeImage } from 'electron'
import { type Shown, type Sight, fit, partOf, shareOf } from '../core/sight'
import { USUAL } from '../shared/picture'
import { framed } from './framed'
import { leadsHome } from '../core/webOnly'
import type { ImageData, PageDialog, PageView, Rect, SiteRight, SiteRule, SiteTool } from '../shared/types'
import { type PageDriver, type PageEvents, isWeb } from './driver'
import { pageAgent } from './pageScript'

const PARTITION = 'persist:zeroth-browser'
/** Longest screenshot side sent to the model. */
/** Qwen 4 clicks reliably on pictures up to this size and misses sideways on wider ones. */
export const MAX_SHOT = 1280
/** How a page lies in its window: its size, how far it is scrolled, and when it was loaded. */
interface Layout { w: number; h: number; left: number; top: number; born: number }
const resized = (a: Layout, b: Layout) => Math.abs(a.w - b.w) > 2 || Math.abs(a.h - b.h) > 2
/** Why a point of one moment is not in the same place later. */
const moved = (a: Layout, b: Layout) => (a.born !== b.born ? 'Another page was loaded' : resized(a, b) ? 'The page has changed its size' : Math.abs(a.left - b.left) > 4 || Math.abs(a.top - b.top) > 4 ? 'The page was scrolled' : undefined)

export interface ElementHit {
  error?: string
  x: number
  y: number
  rect: { x: number; y: number; w: number; h: number }
  covered?: string
  password: boolean
  select: boolean
  file: boolean
  risk?: Risk
}
/** What an action could set off. */
export interface Risk { kind: 'pay' | 'send' | 'delete' | 'card' | 'identity'; name: string }

/** What a page needs from the set of tabs it belongs to. */
export interface TabHost {
  changed(): void
  openTab(what: string | ((events: PageEvents) => PageDriver), from: AgentBrowser, asked?: boolean): void
  /** Whether the agent uses this tab right now. */
  mine(tab: AgentBrowser): boolean
  mayGo(tab: AgentBrowser, url: string): boolean
  frame(jpeg: string): void
  download(item: DownloadItem, from: AgentBrowser): void
  visited(url: string, title: string): void
  /** The user sent a password in this page. */
  signedIn(tab: AgentBrowser, origin: string, username: string, password: string): void
  key(name: string): void
  /** Set while the steps of the user are recorded: a secret mark, and the steps so far. */
  taught?: { mark: string; steps: string[] }
  menu(tab: AgentBrowser, params: ContextMenuParams): void
}
/** A frame from another site, which page scripts of the main document cannot look into. */
interface Frame { id: string; sessionId?: string; context: number; url: string }

/** What browsers with this wish show to pages. */
const GPC = "Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get() { return true }, enumerable: true, configurable: true })"
const byContents = new Map<number | undefined, AgentBrowser>()
let nextId = 1

/** Certificates seen lately, by host, for the panel about a page. */
export const certificates = new Map<string, Certificate>()

const ready = new Set<string>()
let proxy: Electron.ProxyConfig | undefined
/** For the browser of the user and those of chats that only have the web. */
export const setBrowserProxy = (p: Electron.ProxyConfig) => { proxy = p; browserSession(); return Promise.all([...ready].map((r) => session.fromPartition(r).setProxy(p))) }
/** Whose cookies and sign-ins a page has: those that all share, those of one project, or none, in a chat that only has the web. */
export type Profile = { alone: string } | { project: string } | undefined
export const partitionOf = (of: Profile) => (!of ? PARTITION : 'alone' in of ? `zeroth-web-${of.alone}` : `${PARTITION}-${createHash('sha256').update(of.project).digest('hex').slice(0, 16)}`)
/** Whether a project ever had sign-ins of its own. */
export const hasProfile = (project: string) => existsSync(path.join(app.getPath('userData'), 'Partitions', partitionOf({ project }).slice('persist:'.length)))
/** Takes away what sites left in one of these. */
export async function clearProfile(of: Profile) {
  if (of && 'alone' in of && !ready.has(partitionOf(of))) return
  const ses = browserSession(of)
  await Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache()])
}
export interface SessionDeps {
  /** Asks sites not to sell or share data. */
  privacy(): boolean
  /** Asks the user whether a page may use the camera or microphone. */
  media(origin: string, wanted: ('camera' | 'microphone')[], contentsId?: number): Promise<boolean>
  /** The rule for something else a page wants, and the question about it. */
  right(url: string, what: SiteRight): SiteRule
  ask(origin: string, what: SiteRight, contentsId?: number): Promise<boolean>
  place(): { latitude: number; longitude: number } | undefined
  /** Prepares a browser that the user can sign in with. */
  made(ses: Session): void
  /** Where an address on localhost leads for the thread of a page. */
  reach(url: string, contentsId?: number): Promise<string>
}
const RIGHTS: Record<string, SiteRight> = { geolocation: 'location', notifications: 'notifications', 'clipboard-read': 'clipboard' }
let deps: SessionDeps | undefined
export const setSessionDeps = (d: SessionDeps) => { deps = d }
/** The browser with the sign-ins of the user, or of one project. That of a chat with only the web starts empty, is never saved, and does not reach this computer or its network. */
export function browserSession(of?: Profile) {
  const partition = partitionOf(of), alone = !!of && 'alone' in of, ses = session.fromPartition(partition)
  if (!ready.has(partition)) {
    ready.add(partition)
    if (!alone) deps?.made(ses)
    if (proxy) void ses.setProxy(proxy)
    // An ordinary Chromium. Many sites treat unknown additions to the name as an outdated browser.
    ses.setUserAgent(ses.getUserAgent().replace(/ (?!AppleWebKit|Chrome|Safari)[\w.-]+\/\S+/g, '').replace(/(Chrome\/\d+)[\d.]*/, '$1.0.0.0'))
    ses.setPermissionRequestHandler((wc, permission, allow, details) => {
      const kinds = permission === 'media' ? ((details as { mediaTypes?: ('audio' | 'video')[] }).mediaTypes ?? []).map((k) => (k === 'video' ? 'camera' as const : 'microphone' as const)) : []
      const origin = URL.canParse(details.requestingUrl) ? new URL(details.requestingUrl).origin : ''
      // Writing to the clipboard after a click, whole-screen and holding the mouse need no question in other browsers either.
      if (['clipboard-sanitized-write', 'fullscreen', 'pointerLock'].includes(permission)) return allow(true)
      const right = RIGHTS[permission]
      if (right && origin && deps) {
        const rule = deps.right(origin, right)
        if (rule !== 'ask') return allow(rule === 'allow')
        return void deps.ask(origin, right, wc?.id).then(allow, () => allow(false))
      }
      if (!kinds.length || !origin || !deps) return allow(false)
      deps.media(origin, kinds, wc?.id).then(allow, () => allow(false))
    })
    // Everything passes here, also what a page loads by itself and where a redirect leads.
    if (alone) ses.webRequest.onBeforeRequest((d, done) => {
      if (/^(data|blob|about|devtools|chrome|chrome-extension):/i.test(d.url)) return done({}) // The last two show PDFs.
      if (!/^(https?|wss?):/i.test(d.url)) return done({ cancel: true })
      leadsHome(d.url, async (host) => (await ses.resolveHost(host)).endpoints.map((e) => e.address)).then((home) => done({ cancel: home }), () => done({ cancel: true }))
    })
    else ses.webRequest.onBeforeRequest({ urls: ['http', 'https', 'ws', 'wss'].flatMap((s) => ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].map((h) => `${s}://${h}/*`)) }, (d, done) => {
      if (!deps) return done({})
      deps.reach(d.url, d.webContentsId).then((url) => done(url === d.url ? {} : { redirectURL: url }), () => done({}))
    })
    ses.webRequest.onBeforeSendHeaders((d, done) => done(deps?.privacy() ? { requestHeaders: { ...d.requestHeaders, 'Sec-GPC': '1' } } : {}))
    ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'], types: ['mainFrame', 'subFrame'] }, (d, done) => done(deps?.right(d.url, 'scripts') === 'block' ? { responseHeaders: { ...d.responseHeaders, 'content-security-policy': [...(d.responseHeaders?.['content-security-policy'] ?? []), "script-src 'none'"] } } : {}))
    // -3 leaves the decision to Chromium; this only takes a look.
    ses.setCertificateVerifyProc((r, done) => { certificates.delete(r.hostname); certificates.set(r.hostname, r.certificate); if (certificates.size > 200) certificates.delete(certificates.keys().next().value!); done(-3) })
    ses.on('will-download', (e, item, wc) => {
      const owner = byContents.get(wc?.id)
      if (owner) owner.host.download(item, owner)
      else e.preventDefault()
    })
    const failed = (d: { webContentsId?: number; method: string; url: string }, why: string) =>
      byContents.get(d.webContentsId ?? -1)?.log('network', `${d.method} ${d.url.split('?')[0]!.slice(0, 200)} ${why}`)
    ses.webRequest.onCompleted((d) => { if (d.statusCode >= 400) failed(d, `status ${d.statusCode}`) })
    ses.webRequest.onErrorOccurred((d) => { if (d.error !== 'net::ERR_ABORTED') failed(d, d.error) })
  }
  return ses
}

/** One page, driven over the DevTools protocol so input events are trusted. */
export class AgentBrowser {
  readonly driver: PageDriver
  private pos = { x: 40, y: 40 }
  private cursorOn = false
  private dialogs: string[] = []
  /** A question of the page that is still open. Everything in the page stands still until it is answered. */
  dialog?: PageDialog
  private dialogCame = new Set<() => void>()
  view: PageView = {}
  /** Address of a tab from last time, loaded when it is looked at. */
  later?: { url: string; title: string }
  /** The last picture the agent got, and how the page was then. */
  private shown?: Shown & { page: Layout }
  readonly id = nextId++
  private messages: { kind: string; text: string }[] = []
  private unseenErrors = 0
  /** Sessions of out-of-process frames, by frame id. */
  private sessions = new Map<string, string>()
  private frames: Frame[] = []
  private chooser?: (backendNodeId: number) => void
  private leaving = new Set<() => void>()

  constructor(make: (events: PageEvents) => PageDriver, readonly host: TabHost) {
    this.driver = make({
      changed: () => { if (!this.external && this.driver && !this.driver.gone) host.visited(this.url, this.driver.info().title); host.changed() },
      navigated: () => { this.messages = []; this.unseenErrors = 0; this.siteTools = []; for (const l of [...this.leaving]) l(); if (!this.external) host.visited(this.url, this.driver.info().title); this.dialog = undefined; this.stays = undefined; this.leaves = 0; this.driver.contents?.setAudioMuted(this.quiet || deps?.right(this.url, 'sound') === 'block'); host.changed() },
      mayGo: (url) => host.mayGo(this, url),
      leaving: (again) => this.mayLeave(again),
      key: (name) => host.key(name),
      step: (text) => { const t = host.taught; if (t && text.startsWith(t.mark) && t.steps.length < 300) { t.steps.push(text.slice(t.mark.length, t.mark.length + 800)); host.changed() } },
      ready: () => { this.watchLogin(); if (host.taught) this.teach(); if (this.cursorOn) void this.page(`cursor(${this.pos.x},${this.pos.y},0)`).catch(() => {}) },
      log: (kind, text) => this.log(kind, text),
      opened: (what, asked) => host.openTab(what, this, asked),
      message: (method, params, session) => this.message(method, params, session),
    })
    if (this.driver.contentsId !== undefined) byContents.set(this.driver.contentsId, this)
    this.driver.contents?.on('context-menu', (_e, params) => host.menu(this, params))
    void this.cdp('Page.enable').catch(() => {})
    const at = deps?.place()
    if (at && !this.external) void this.cdp('Emulation.setGeolocationOverride', { ...at, accuracy: 50 }).catch(() => {})
    if (deps?.privacy() && !this.external) void this.cdp('Page.addScriptToEvaluateOnNewDocument', { source: GPC }).catch(() => {})
    void this.cdp('WebMCP.enable').catch(() => {})
    void this.cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {})
  }

  private message(method: string, params: any, session?: string) {
    // With a lent browser the messages of all its tabs arrive here.
    if (session && method.startsWith('WebMCP.') && ![...this.sessions.values()].includes(session)) return
    if (this.spying) { this.devEvents.push({ method, params }); if (this.devEvents.length > 5000) this.devEvents.shift() }
    if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'iframe') {
      this.sessions.set(params.targetInfo.targetId, params.sessionId)
      void this.cdp('WebMCP.enable', {}, params.sessionId).catch(() => {})
    }
    else if (method === 'WebMCP.toolsAdded') {
      for (const t of params.tools) this.siteTools = [...this.siteTools.filter((x) => x.name !== t.name || x.frameId !== t.frameId), { name: t.name, description: String(t.description).slice(0, 500), frameId: t.frameId, session, schema: t.inputSchema ?? {} }].slice(-50)
      this.host.changed()
    } else if (method === 'WebMCP.toolsRemoved') {
      this.siteTools = this.siteTools.filter((x) => !params.tools.some((t: SiteTool) => t.name === x.name && t.frameId === x.frameId))
      this.host.changed()
    } else if (method === 'WebMCP.toolResponded') { const ok = this.waitingFor.get(params.invocationId); if (ok) ok(params); else this.early.set(params.invocationId, params) }
    else if (method === 'Target.detachedFromTarget') { for (const [frame, sid] of this.sessions) if (sid === params.sessionId) this.sessions.delete(frame); this.siteTools = this.siteTools.filter((t) => t.session !== params.sessionId) }
    else if (method === 'Page.fileChooserOpened') this.chooser?.(params.backendNodeId)
    else if (method === 'Page.screencastFrame') {
      this.host.frame(params.data)
      void this.cdp('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
    } else if (method === 'Page.javascriptDialogOpening') {
      // The agent only needs to know of a plain message. Questions wait for it or for the user.
      // Pages of our own come through `leaving`.
      if (params.type === 'beforeunload' && !this.external) return
      if (this.host.mine(this) && /^(alert|beforeunload)$/.test(params.type)) {
        if (params.type === 'alert') this.dialogs.push(params.message)
        return void this.cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
      }
      this.dialog = { type: params.type, message: String(params.message).slice(0, 2000), value: String(params.defaultPrompt ?? '') }
      for (const f of [...this.dialogCame]) f()
      this.host.changed()
    } else if (method === 'Page.javascriptDialogClosed' && this.dialog && !this.stays) { this.dialog = undefined; this.host.changed() }
  }

  /** Set while the user is asked whether to leave the page: does what they wanted once more. */
  private stays?: () => void
  /** Until when it is left without a question, after a yes. */
  private leaves = 0
  private mayLeave(again: () => void) {
    if (this.host.mine(this) || Date.now() < this.leaves) return true
    this.stays = again
    this.dialog = { type: 'beforeunload', message: '', value: '' }
    this.host.changed()
    return false
  }

  quiet = false
  mute() { this.quiet = !this.driver.contents?.isAudioMuted(); this.driver.contents?.setAudioMuted(this.quiet); this.host.changed() }
  async answer(accept: boolean, text?: string) {
    if (!this.dialog) throw new Error('The page asks nothing.')
    this.dialog = undefined
    const go = this.stays
    if (go) {
      this.stays = undefined
      if (accept) { this.leaves = Date.now() + 10_000; go() }
      return this.host.changed()
    }
    await this.cdp('Page.handleJavaScriptDialog', { accept, ...(text !== undefined && { promptText: text }) })
    this.host.changed()
  }
  /** Ends early when the page asks something, since it answers nothing until then. */
  private async unlessDialog<T>(work: Promise<T>): Promise<T | undefined> {
    if (this.dialog) return undefined
    let came!: () => void
    const waiting = new Promise<undefined>((ok) => { came = () => ok(undefined) })
    this.dialogCame.add(came)
    try { return await Promise.race([work, waiting]) } finally { this.dialogCame.delete(came) }
  }
  /** Shows the page as a phone or with a slow connection would. */
  async look(view: PageView) {
    this.view = view
    this.driver.size?.(view)
    const agent = this.driver.contents?.session.getUserAgent() ?? '', phone = agent.replace(/\([^)]*\)/, '(Linux; Android 10; K)').replace(/ Safari\//, ' Mobile Safari/')
    await this.cdp('Emulation.setDeviceMetricsOverride', { width: this.external ? view.width ?? 0 : 0, height: this.external ? view.height ?? 0 : 0, deviceScaleFactor: view.mobile ? 2 : 0, mobile: !!view.mobile })
    if (!this.external) await this.cdp('Emulation.setUserAgentOverride', { userAgent: view.mobile ? phone : agent, ...(view.mobile && { platform: 'Linux armv81' }) })
    await this.cdp('Emulation.setTouchEmulationEnabled', { enabled: !!view.mobile })
    await this.cdp('Emulation.setEmulatedMedia', { features: view.dark === undefined ? [] : [{ name: 'prefers-color-scheme', value: view.dark ? 'dark' : 'light' }] })
    await this.cdp('Network.enable')
    const [latency, speed] = view.network ? { slow: [2000, 50_000], medium: [560, 180_000], offline: [0, 0] }[view.network] : [0, -1]
    await this.cdp('Network.emulateNetworkConditions', { offline: view.network === 'offline', latency, downloadThroughput: speed, uploadThroughput: speed })
    this.host.changed()
  }
  check = () => this.page<string[]>('check()')
  fillContact = (c: object) => this.page<string[]>(`fillContact(${JSON.stringify(c)})`)
  riskAt = (x: number, y: number) => this.page<{ risk?: Risk; password: boolean }>(`riskAt(${x},${y})`)

  // --- signing in ---

  /** Waits for the user to send a password, over and over. Only the main process ever sees it. */
  private watchLogin() {
    if (this.external) return
    const url = this.url
    void this.page<{ username: string; password: string } | undefined>('watchLogin()', 0).then((l) => {
      if (l?.password && URL.canParse(url)) this.host.signedIn(this, new URL(url).origin, l.username, l.password)
      this.watchLogin()
    }).catch(() => {})
  }
  fillLogin = (username: string, password: string) => this.page<{ name: boolean; password: boolean }>(`fillLogin(${JSON.stringify(username)},${JSON.stringify(password)})`)
  style = (css: Record<string, string>) => this.page<Record<string, string>>(`style(${JSON.stringify(css)})`)

  // --- tools of the page itself ---

  siteTools: SiteTool[] = []
  /** Whether the agent may hear of them. */
  offerTools = true
  /** Answers by the number of the call: who waits for one, and those that came before anybody did. */
  private waitingFor = new Map<string, (r: any) => void>()
  private early = new Map<string, any>()
  /** Address of the frame that offers a tool; it can belong to another site than the page. */
  async siteToolUrl(tool: SiteTool): Promise<string> {
    type Tree = { frame: { id: string; url: string }; childFrames?: Tree[] }
    const { frameTree } = await this.cdp<{ frameTree: Tree }>('Page.getFrameTree', {}, tool.session)
    const find = (t: Tree): string | undefined => (t.frame.id === tool.frameId ? t.frame.url : t.childFrames?.map(find).find(Boolean))
    const url = find(frameTree)
    if (!url || !/^https?:/.test(url)) throw new Error('The part of the page that offered this tool is gone.')
    return url
  }
  async callSiteTool(tool: SiteTool, input: object, signal: AbortSignal): Promise<string> {
    const { invocationId: id } = await this.cdp<{ invocationId: string }>('WebMCP.invokeTool', { frameId: tool.frameId, toolName: tool.name, input }, tool.session)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const r = this.early.get(id) ?? await new Promise<any>((ok, no) => {
        this.waitingFor.set(id, ok)
        signal.addEventListener('abort', () => no(signal.reason), { once: true })
        timer = setTimeout(() => no(new Error('The page did not answer within 60 s.')), 60_000)
      }).catch((e) => { void this.cdp('WebMCP.cancelInvocation', { invocationId: id }, tool.session).catch(() => {}); throw e })
      if (r.status !== 'Completed') throw new Error(`The page said: ${r.errorText ?? r.exception?.description ?? r.status}`)
      const parts = (r.output as { content?: { type: string; text?: string }[] } | undefined)?.content
      return Array.isArray(parts) && parts.every((c) => c.type === 'text') ? parts.map((c) => c.text).join('\n') : JSON.stringify(r.output ?? null, null, 1)
    } finally { clearTimeout(timer); this.waitingFor.delete(id); this.early.clear() }
  }

  // --- developer mode ---

  private spying = false
  private devEvents: { method: string; params: unknown }[] = []
  /** One command of the DevTools protocol, and the events that came since the last look. */
  async devtools(method: string | undefined, params: object, events: string | undefined, waitMs: number) {
    this.spying = true
    const result = method ? await this.cdp(method, params) : undefined
    if (waitMs) await sleep(waitMs)
    const seen = events ? this.devEvents.filter((e) => e.method.startsWith(events)) : []
    if (events) this.devEvents = this.devEvents.filter((e) => !e.method.startsWith(events))
    return { result, events: seen }
  }
  /** Where a page spends its time while it loads, or while it is just open. */
  async profile(seconds: number, reload: boolean) {
    await this.cdp('Profiler.enable')
    await this.cdp('Profiler.start')
    if (reload) { await this.driver.go('reload'); await this.settle() }
    await sleep(seconds * 1000)
    type Node = { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }
    const { profile } = await this.cdp<{ profile: { nodes: Node[]; samples: number[]; timeDeltas: number[] } }>('Profiler.stop')
    await this.cdp('Profiler.disable')
    const byId = new Map(profile.nodes.map((n) => [n.id, n])), own = new Map<string, number>()
    profile.samples.forEach((id, i) => {
      const f = byId.get(id)!.callFrame
      if (['(root)', '(idle)', '(program)'].includes(f.functionName)) return
      const key = `${f.functionName || '(anonymous)'} ${f.url ? `${f.url.split('?')[0]}:${f.lineNumber + 1}` : ''}`
      own.set(key, (own.get(key) ?? 0) + profile.timeDeltas[i]! / 1000)
    })
    const page = await this.cdp<{ result: { value: any } }>('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `new Promise((done) => {
      const nav = performance.getEntriesByType('navigation')[0], out = { lcp: 0, shift: 0, long: [] }
      const watch = (type, each) => { try { new PerformanceObserver((l) => l.getEntries().forEach(each)).observe({ type, buffered: true }) } catch {} }
      watch('largest-contentful-paint', (e) => { out.lcp = e.startTime }); watch('layout-shift', (e) => { if (!e.hadRecentInput) out.shift += e.value }); watch('longtask', (e) => out.long.push(Math.round(e.duration)))
      setTimeout(() => done({ ...out, first: performance.getEntriesByName('first-contentful-paint')[0]?.startTime, server: nav?.responseStart, dom: nav?.domContentLoadedEventEnd, load: nav?.loadEventEnd,
        slow: performance.getEntriesByType('resource').sort((a, b) => b.duration - a.duration).slice(0, 8).map((r) => [Math.round(r.duration), r.transferSize, r.name.split('?')[0]]) }), 200) })` })
    const v = page.result.value, ms = (n?: number) => (n ? `${Math.round(n)} ms` : 'unknown')
    const total = [...own.values()].reduce((a, b) => a + b, 0)
    return [`First byte ${ms(v.server)}, first content ${ms(v.first)}, largest content ${ms(v.lcp)}, DOM ready ${ms(v.dom)}, loaded ${ms(v.load)}; layout shift ${v.shift.toFixed(3)}`,
      `Tasks over 50 ms: ${v.long.length ? v.long.slice(0, 20).map((n: number) => `${n} ms`).join(', ') : 'none'}`,
      `Scripts ran ${Math.round(total)} ms while recording. Most time in:`, ...[...own].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, t]) => `  ${t.toFixed(1)} ms  ${k}`),
      'Slowest requests:', ...v.slow.map((r: [number, number, string]) => `  ${r[0]} ms, ${Math.round(r[1] / 1024)} KB  ${r[2]}`)].join('\n')
  }

  get url() { return this.driver.info().url }
  get external() { return this.driver.external }

  state() {
    return { id: this.id, external: this.external, tools: this.siteTools.length, view: this.view, ...this.driver.info(), ...this.later, ...(this.coming && { url: this.coming, loading: true }) }
  }

  log(kind: string, text: string) {
    if (kind === 'error' || kind === 'network') this.unseenErrors++
    this.messages.push({ kind, text })
    if (this.messages.length > 300) this.messages.shift()
  }
  async console(all: boolean): Promise<string> {
    if (this.driver.readConsole) {
      // All kept messages arrive again, so earlier copies go first.
      this.messages = this.messages.filter((m) => m.kind === 'network')
      await this.driver.readConsole()
    }
    this.unseenErrors = 0
    const shown = this.messages.filter((m) => all || m.kind !== 'info')
    return shown.slice(-100).map((m) => `[${m.kind}] ${m.text}`).join('\n')
  }

  place(rect?: Rect) { this.driver.place(rect); if (rect) this.placed?.() }
  /** The address of a page that waits for its place. */
  private coming?: string
  private placed?: () => void
  /** The side panel comes up with the first page. A page that loads meanwhile is drawn for another width, and Chromium need not tell it of the change. */
  private async takePlace(url: string) {
    if (this.external || !/^(about:blank)?$/.test(this.url)) return
    this.coming = url
    const there = new Promise<void>((r) => { this.placed = r })
    this.host.changed()
    // Nobody may be looking at this thread.
    await Promise.race([there, sleep(400)])
    this.coming = this.placed = undefined
  }
  film(on: boolean) {
    if (this.driver.gone) return
    void this.cdp(on ? 'Page.startScreencast' : 'Page.stopScreencast', on ? { format: 'jpeg', quality: 55, maxWidth: 1000, maxHeight: 1000 } : {}).catch(() => {})
  }

  destroy() {
    if (this.driver.contentsId !== undefined) byContents.delete(this.driver.contentsId)
    this.driver.close()
  }

  private cdp<T = unknown>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const work = this.driver.cdp<T>(method, params, sessionId)
    // These take as long as the page's own code does.
    if (/^(Runtime|WebMCP)\./.test(method)) return work
    // A page that is busy or being replaced may never confirm a scroll or a click.
    const limit = method.startsWith('Input.') ? 10 : 30
    let timer: NodeJS.Timeout | undefined
    return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`The page did not respond within ${limit} s. Look at it again, or reload it.`)), limit * 1000) })]).finally(() => clearTimeout(timer))
  }

  /** Calls a method of the in-page helper, installing it first when the document is new. */
  private async page<T>(call: string, limitMs = 10_000): Promise<T> {
    if (this.dialog && limitMs) throw new Error('The page asks something and stands still until it is answered.')
    const code = `(${pageAgent.toString()})(); globalThis.__hk.${call}`
    if (!limitMs) return (await this.driver.run(code)) as T
    return (await Promise.race([
      this.driver.run(code),
      sleep(limitMs).then(() => { throw new Error('The page did not respond within 10s') }),
    ])) as T
  }

  /** Finds visible frames of other sites directly inside the page and gives each its own helper. */
  private async findFrames(): Promise<Frame[]> {
    type Tree = { frame: { id: string; url: string; securityOrigin: string }; childFrames?: Tree[] }
    const { frameTree } = await this.cdp<{ frameTree: Tree }>('Page.getFrameTree')
    const found = (frameTree.childFrames ?? [])
      .filter((c) => /^https?:/.test(c.frame.url) && c.frame.securityOrigin !== frameTree.frame.securityOrigin)
      .map((c) => ({ id: c.frame.id, url: c.frame.url, sessionId: undefined as string | undefined }))
    const { targetInfos } = await this.cdp<{ targetInfos: { targetId: string; url: string }[] }>('Target.getTargets', { filter: [{ type: 'iframe' }] }).catch(() => ({ targetInfos: [] }))
    for (const [id, sessionId] of this.sessions) found.push({ id, sessionId, url: targetInfos.find((t) => t.targetId === id)?.url ?? '' })
    const frames: Frame[] = []
    for (const f of found.slice(0, 8)) {
      try {
        // Frames of frames have no owner in the main document and are left out here.
        const at = await this.frameOffset(f.id)
        if (at.w < 20 || at.h < 20) continue
        const { executionContextId } = await this.cdp<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId: f.id, worldName: 'zeroth' }, f.sessionId)
        frames.push({ ...f, context: executionContextId })
      } catch {}
    }
    return frames
  }
  private async frameOffset(frameId: string) {
    const { backendNodeId } = await this.cdp<{ backendNodeId: number }>('DOM.getFrameOwner', { frameId })
    const { model } = await this.cdp<{ model: { content: number[]; width: number; height: number } }>('DOM.getBoxModel', { backendNodeId })
    return { x: model.content[0]!, y: model.content[1]!, w: model.width, h: model.height }
  }
  private async inFrame<T>(f: Frame, call: string): Promise<T> {
    const r = await this.cdp<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate',
      { expression: `(${pageAgent.toString()})(); globalThis.__hk.${call}`, contextId: f.context, returnByValue: true, awaitPromise: true }, f.sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r.result.value
  }
  /** Refs from 1000 up belong to frames: 1000s for the first, 2000s for the second. */
  private frameOf(ref: number): { frame?: Frame; ref: number } {
    if (ref < 1000) return { ref }
    const frame = this.frames[Math.floor(ref / 1000) - 1]
    if (!frame) throw new Error(`There is no element [${ref}]. Use the newest element list.`)
    return { frame, ref: ref % 1000 }
  }
  private inOwner<T>(ref: number, call: (ref: number) => string): Promise<T> {
    const at = this.frameOf(Number(ref))
    return at.frame
      ? this.inFrame<T>(at.frame, call(at.ref)).catch(() => { throw new Error('That part of the page has changed. Call browser_elements for a new list.') })
      : this.page<T>(call(at.ref))
  }

  /** Clicks something that opens a file chooser, and answers it with a file. */
  async upload(file: string, click: () => Promise<void>) {
    await this.cdp('DOM.enable')
    await this.cdp('Page.setInterceptFileChooserDialog', { enabled: true })
    try {
      const opened = new Promise<number>((resolve) => { this.chooser = resolve })
      await click()
      const backendNodeId = await Promise.race([opened, sleep(4000).then(() => undefined)])
      if (backendNodeId === undefined) throw new Error('That element did not open a file chooser.')
      await this.cdp('DOM.setFileInputFiles', { files: [file], backendNodeId })
    } finally {
      this.chooser = undefined
      await this.cdp('Page.setInterceptFileChooserDialog', { enabled: false })
    }
  }

  pick(): Promise<{ path: string; text: string; rect: { x: number; y: number; w: number; h: number }; area?: boolean } | undefined> {
    return new Promise((resolve, reject) => {
      // Leaving the page ends the picking; its promise would never settle.
      const left = () => resolve(undefined)
      this.leaving.add(left)
      this.driver.run(`(${pageAgent.toString()})(); globalThis.__hk.pick()`)
        .then((r) => resolve(r as Awaited<ReturnType<AgentBrowser['pick']>>), reject)
        .finally(() => this.leaving.delete(left))
    })
  }
  /** Begins or ends listening to what the user does in this page. */
  teach(on = true) {
    const t = this.host.taught
    if (this.external || !on || !t) return void this.page('stopRecord()').catch(() => {})
    const where = `Open ${this.url.split('#')[0]}`
    if (isWeb(this.url) && t.steps.findLast((s) => s.startsWith('Open ')) !== where) t.steps.push(where)
    void this.page(`record(${JSON.stringify(t.mark)})`).catch(() => {})
  }
  /** A picture of one part of the page. */
  async cut(r: { x: number; y: number; w: number; h: number }): Promise<ImageData> {
    const { w, h } = await this.page<{ w: number; h: number }>('size()'), pad = 12
    const data = await this.unseen(() => this.capture(w, h)), all = nativeImage.createFromBuffer(Buffer.from(data, 'base64')), scale = all.getSize().width / w
    const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad), to = (n: number) => Math.round(n * scale)
    const part = all.crop({ x: to(x), y: to(y), width: Math.max(1, to(Math.min(w, r.x + r.w + pad) - x)), height: Math.max(1, to(Math.min(h, r.y + r.h + pad) - y)) }), { width } = part.getSize()
    return { mime: 'image/png', base64: (width > MAX_SHOT ? part.resize({ width: MAX_SHOT, quality: 'best' }) : part).toPNG().toString('base64') }
  }
  stopPick = () => this.page('stopPick()').catch(() => {})

  /** `anything` lets the user, or a checked call, open files too. */
  async open(input: string, anything = false) {
    const url = /^[a-z][a-z0-9+.-]*:/i.test(input) && !/^[\w.-]+:\d+/.test(input) ? input
      : /^(localhost|127\.|\[::1\])/.test(input) ? `http://${input}` : `https://${input}`
    if (!isWeb(url) && !(anything && /^(file|chrome-extension):/i.test(url))) throw new Error('Only http and https pages can be opened.')
    this.later = undefined
    await this.takePlace(url)
    await Promise.race([
      this.driver.load(url),
      sleep(30_000),
    ])
    await this.settle()
  }

  /** Waits briefly for a navigation or render triggered by the last action. */
  async settle() {
    const wait = async (ms: number) => { await sleep(ms); if (this.driver.gone) throw new Error('This page was closed in the meantime.') }
    await wait(350)
    const deadline = Date.now() + 10_000
    while (this.driver.info().loading && Date.now() < deadline) await wait(100)
    await wait(150)
  }

  async back() {
    if (!this.driver.info().canGoBack) throw new Error('There is no previous page.')
    await this.driver.go('back')
    await this.settle()
  }

  async elements(): Promise<string> {
    if (this.dialog) return `The page stands still and asks (${this.dialog.type}): ${JSON.stringify(this.dialog.message)}\nAnswer with browser_dialog first.`
    const s = await this.page<{ url: string; title: string; lines: string[]; skipped: number; scroll: string }>('snapshot(150)')
    const notes = this.dialogs.splice(0).map((d) => `The page said in a dialog, which is closed again: ${d}`)
    if (this.unseenErrors) notes.push(`${this.unseenErrors} new error(s) in the page console; browser_console shows them.`)
    this.unseenErrors = 0
    if (this.offerTools && this.siteTools.length) notes.push(`This page offers its own tools, to use with browser_site_tool: ${this.siteTools.map((t) => `${t.name}(${Object.keys((t.schema.properties as object) ?? {}).join(', ')}): ${t.description.slice(0, 160)}`).join(' | ')}`)
    this.frames = await this.findFrames().catch(() => [])
    for (const [i, f] of this.frames.entries()) {
      const inner = await this.inFrame<{ lines: string[] }>(f, 'snapshot(60)').catch(() => undefined)
      if (!inner?.lines.length) continue
      s.lines.push(`Embedded frame from ${URL.canParse(f.url) ? new URL(f.url).host : 'another site'}:`,
        ...inner.lines.map((l) => l.replace(/^\[(\d+)\]/, (_, n) => `[${(i + 1) * 1000 + Number(n)}]`)))
    }
    return [
      ...notes,
      `Page: ${s.title}`, `URL: ${s.url}`, `Scrolled: ${s.scroll}`, '',
      ...(s.lines.length ? s.lines : ['(no interactive elements)']),
      ...(s.skipped ? [`[${s.skipped} more elements not listed]`] : []),
    ].join('\n')
  }

  text = (max: number) => this.page<{ text: string; total: number }>(`text(${Number(max)})`)
  async locate(ref: number): Promise<ElementHit> {
    const hit = await this.inOwner<ElementHit>(ref, (n) => `locate(${n})`)
    const { frame } = this.frameOf(Number(ref))
    if (!frame || hit.error) return hit
    const at = await this.frameOffset(frame.id)
    return { ...hit, x: hit.x + at.x, y: hit.y + at.y, rect: { ...hit.rect, x: hit.rect.x + at.x, y: hit.rect.y + at.y } }
  }
  async focused(): Promise<{ password: boolean; editable: boolean; risk?: Risk; send?: Risk }> {
    for (const f of this.frames) {
      const inner = await this.inFrame<{ active: boolean; password: boolean; editable: boolean; risk?: Risk; send?: Risk }>(f, 'focused()').catch(() => undefined)
      if (inner?.active && inner.editable) return inner
    }
    return this.page('focused()')
  }
  selectOption = (ref: number, option: string) => this.inOwner<{ error?: string }>(ref, (n) => `select(${n},${JSON.stringify(option)})`)

  /** Takes a picture of the page without anybody seeing how: for that its pointer goes away, and a page that is shown smaller is drawn in full size for a moment. Where neither happens, nothing has to be hidden. */
  private async unseen<T>(work: () => Promise<T>): Promise<T> {
    const end = this.cursorOn || (this.driver.zoom?.() ?? 1) <= .97 ? await this.driver.cover?.() : undefined
    try { return await work() } finally {
      // It has to be back on the screen as it was.
      if (end) void Promise.race([this.driver.run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))').catch(() => {}), sleep(200)]).then(() => sleep(50)).then(end)
    }
  }
  /** What is in sight. A page that is shown smaller is drawn in its own size, so that small text stays readable. */
  private async capture(w: number, h: number): Promise<string> {
    const zoom = this.driver.zoom?.() ?? 1
    if (zoom > .97) return (await this.cdp<{ data: string }>('Page.captureScreenshot', { format: 'png' })).data
    const { cssVisualViewport: v } = await this.cdp<{ cssVisualViewport: { pageX: number; pageY: number } }>('Page.getLayoutMetrics')
    return (await this.cdp<{ data: string }>('Page.captureScreenshot', { format: 'png', clip: { x: v.pageX * zoom, y: v.pageY * zoom, width: w * zoom, height: h * zoom, scale: 1 / zoom } })).data
  }
  /** For watching from elsewhere, again and again. A picture in another size than on the screen makes the page jump there for a moment, so this takes it as it is. */
  async glance(): Promise<NativeImage> {
    // A page that is not drawn may never answer.
    const now = await Promise.race([this.driver.glance?.().catch(() => undefined), sleep(1500).then(() => undefined)])
    return now && !now.isEmpty() ? now : nativeImage.createFromBuffer(Buffer.from((await this.screenshot()).image.base64, 'base64'))
  }
  /** `sight` is that of the agent; without it the picture is for the user, and clicks do not refer to it. */
  async screenshot(sight?: Sight): Promise<{ image: ImageData; shown: Shown; /** As it was taken, in PNG. */ full: Buffer }> {
    return this.unseen(async () => {
      await this.page('overlay(false)').catch(() => {})
      try {
        let page = await this.size(), data = await this.capture(page.w, page.h)
        // Resized while it was taken: once more, or it would show something else than what is measured.
        const after = await this.size()
        if (moved(page, after)) { page = after; data = await this.capture(page.w, page.h) }
        const shown = fit(page.w, page.h, sight ?? { points: 'pixel', ...USUAL })
        if (sight) this.shown = { ...shown, page }
        const full = Buffer.from(data, 'base64'), image = framed(nativeImage.createFromBuffer(full), shown)
        return { image: { mime: 'image/jpeg', base64: image.toJPEG(85).toString('base64'), ...partOf(shown) }, shown, full }
      } finally {
        if (this.cursorOn) await this.page('overlay(true)').catch(() => {})
      }
    })
  }

  /** Converts a point the model gave on the last screenshot into page coordinates. */
  async fromScreenshot(x: number, y: number, sight: Sight) {
    if (!this.shown) throw new Error('Take a screenshot with browser_screenshot first.')
    const { page } = this.shown, why = moved(page, await this.size()), at = shareOf(x, y, this.shown, sight)
    if (why) throw new Error(`${why} since the last screenshot, so that point is somewhere else now. Nothing was clicked. Take a new screenshot.`)
    return { x: at.x * page.w, y: at.y * page.h }
  }

  // --- visible, trusted input ---

  async moveTo(x: number, y: number) {
    const from = this.pos, before = await this.size()
    const ms = Math.round(Math.min(700, 180 + Math.hypot(x - from.x, y - from.y) * 0.6))
    if (!this.cursorOn) {
      this.cursorOn = true
      await this.page(`cursor(${from.x},${from.y},0)`)
      await sleep(30)
    }
    await this.page(`cursor(${x},${y},${ms})`)
    const steps = 8
    for (let i = 1; i <= steps; i++) {
      await this.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps })
      await sleep(ms / steps)
    }
    this.pos = { x, y }
    const now = await this.size()
    if (resized(before, now)) throw new Error('The page changed its size while the pointer was moving, so nothing was clicked. Look at the page again.')
  }

  size() { return this.page<Layout>('size()') }

  async click(x: number, y: number, count = 1) {
    await this.moveTo(x, y)
    await this.page(`ripple(${x},${y})`)
    for (let clickCount = 1; clickCount <= count; clickCount++) {
      const event = { x, y, button: 'left', clickCount }
      await this.unlessDialog(this.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...event }))
      await this.unlessDialog(this.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...event }))
    }
  }

  async highlight(rect?: ElementHit['rect']) {
    await this.page(`highlight(${rect ? JSON.stringify(rect) : ''})`).catch(() => {})
  }

  async type(text: string, clear: boolean, signal: AbortSignal) {
    if (clear) await this.key('Control+a')
    if (clear && !text) return this.key('Delete')
    // Short text appears letter by letter so it can be followed; long text goes in larger pieces.
    const chars = [...text]
    const size = Math.max(1, Math.ceil(chars.length / 40))
    for (let i = 0; i < chars.length; i += size) {
      signal.throwIfAborted()
      await this.cdp('Input.insertText', { text: chars.slice(i, i + size).join('') })
      await sleep(18)
    }
  }

  async key(combo: string) {
    const parts = combo.split('+')
    const name = parts.pop() || '+'
    const modifiers = parts.reduce((m, p) => m | ({ alt: 1, control: 2, ctrl: 2, meta: 4, shift: 8 }[p.toLowerCase()] ?? 0), 0)
    const special = KEYS[name.toLowerCase()]
    if (!special && [...name].length !== 1) throw new Error(`Unknown key "${name}". Use one character or: ${Object.values(KEYS).map((k) => k[0]).join(', ')}`)
    const [key, code] = special ?? [name, name.toUpperCase().charCodeAt(0)]
    const text = key === 'Enter' ? '\r' : !special && !(modifiers & 7) ? name : undefined
    const base = {
      key, modifiers, windowsVirtualKeyCode: code,
      code: special ? key : /[a-z]/i.test(name) ? `Key${name.toUpperCase()}` : undefined,
    }
    const commands = modifiers === 2 && name.toLowerCase() === 'a' ? ['selectAll'] : undefined
    await this.unlessDialog(this.cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text, commands }))
    await this.unlessDialog(this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base }))
  }

  async scroll(dy: number) {
    const { w, h } = await this.page<{ w: number; h: number }>('size()')
    await this.moveTo(w / 2, h / 2)
    await this.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: w / 2, y: h / 2, deltaX: 0, deltaY: dy * (this.driver.zoom?.() ?? 1) })
    await sleep(400)
  }

  /** Moves the page along with a finger of somebody who watches. Both are parts of what is in sight; `fresh` is a new touch. */
  async drag(by: { x: number; y: number }, at: { x: number; y: number }, fresh: boolean) {
    const way = (n: number) => Math.max(-5, Math.min(5, Number(n) || 0)), part = (n: number) => Math.max(0, Math.min(.999, Number(n) || 0))
    if (await this.page<boolean>(`drag(${part(at.x)},${part(at.y)},${way(by.x)},${way(by.y)},${fresh})`)) return
    const { w, h } = await this.size(), zoom = this.driver.zoom?.() ?? 1
    await this.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: part(at.x) * w, y: part(at.y) * h, deltaX: way(by.x) * w * zoom, deltaY: way(by.y) * h * zoom })
  }
  /** A tap of somebody who watches, at once and without the pointer on its way there. */
  async tap(at: { x: number; y: number }) {
    const { w, h } = await this.size(), event = { x: Math.round(at.x * w), y: Math.round(at.y * h) }
    await this.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...event })
    await this.unlessDialog(this.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, button: 'left', clickCount: 1, ...event }))
    await this.unlessDialog(this.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...event }))
  }
  /** Selects whole words between two places, given as parts of what is in sight. */
  async selectText(from: { x: number; y: number }, to: { x: number; y: number }, done: boolean): Promise<string | undefined> {
    const text = await this.page<string>(`selectText(${[from.x, from.y, to.x, to.y].map(Number).join()})`)
    return done ? text.slice(0, 100_000) : undefined
  }

  hideCursor() {
    this.cursorOn = false
    if (!this.driver.gone) void this.page('overlay(false)').catch(() => {})
  }
}

const KEYS: Record<string, [string, number]> = {
  enter: ['Enter', 13], tab: ['Tab', 9], escape: ['Escape', 27], esc: ['Escape', 27], backspace: ['Backspace', 8],
  delete: ['Delete', 46], arrowup: ['ArrowUp', 38], arrowdown: ['ArrowDown', 40], arrowleft: ['ArrowLeft', 37],
  arrowright: ['ArrowRight', 39], home: ['Home', 36], end: ['End', 35], pageup: ['PageUp', 33], pagedown: ['PageDown', 34],
}
