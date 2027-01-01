import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { ChromeTab } from '../shared/types'
import { type PageDriver, type PageEvents, isWeb } from './driver'

interface TargetInfo { targetId: string; type: string; url: string; title: string; openerId?: string }
export interface ChromeCookie { name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; session: boolean; sameSite?: 'Strict' | 'Lax' | 'None' }
type Listener = (method: string, params: any, sessionId?: string) => void

const HELP = 'Your browser is not reachable. In Chrome 144 or newer, and in Edge, Brave, Vivaldi and Opera built on it, open chrome://inspect/#remote-debugging and allow it. In older ones, start the browser with --remote-debugging-port=9222 and a --user-data-dir of its own.'

/** Newer versions of Chrome offer no address list and leave the socket's address in the profile instead. */
async function endpoint(address: string): Promise<string> {
  const found = await fetch(new URL('/json/version', address), { signal: AbortSignal.timeout(3000) }).then((r) => r.json() as Promise<{ webSocketDebuggerUrl?: string }>).catch(() => undefined)
  if (found?.webSocketDebuggerUrl) return found.webSocketDebuggerUrl
  const base = process.platform === 'darwin' ? 'Library/Application Support' : process.platform === 'win32' ? 'AppData/Local' : '.config'
  const vendors = ['google-chrome', 'google-chrome-beta', 'chromium', 'microsoft-edge', 'vivaldi', 'opera', 'com.operasoftware.Opera', ...['Google/Chrome', 'Chromium', 'Microsoft/Edge', 'Microsoft Edge', 'BraveSoftware/Brave-Browser', 'Vivaldi'].flatMap((v) => [v, `${v}/User Data`]), '../Roaming/Opera Software/Opera Stable']
  for (const dir of vendors) {
    const [port, socket] = (await readFile(path.join(homedir(), base, dir, 'DevToolsActivePort'), 'utf8').catch(() => '')).trim().split('\n')
    if (port && socket && port === new URL(address).port) return `ws://127.0.0.1:${port}${socket}`
  }
  throw new Error(HELP)
}

/** A connection to the user's own Chrome. The agent sees only tabs it opened there or was given. */
export class Chrome {
  private next = 1
  private waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>()
  private listeners = new Set<Listener>()
  private constructor(private ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data))
      if (m.id === undefined) { for (const l of [...this.listeners]) l(m.method, m.params, m.sessionId); return }
      const w = this.waiting.get(m.id)
      this.waiting.delete(m.id)
      if (m.error) w?.reject(new Error(m.error.message)); else w?.resolve(m.result)
    }
    ws.onclose = () => {
      for (const w of this.waiting.values()) w.reject(new Error('Chrome was closed.'))
      this.waiting.clear()
      for (const l of [...this.listeners]) l('closed', {})
    }
  }
  static async connect(address: string): Promise<Chrome> {
    const { hostname } = new URL(address)
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error('Only a Chrome on this computer can be used.')
    const ws = new WebSocket(await endpoint(address))
    // Chrome may first ask the user whether to allow this.
    await new Promise<void>((ok, no) => {
      const timer = setTimeout(() => { ws.close(); no(new Error('Chrome did not answer. Look whether it asks for permission.')) }, 60_000)
      ws.onopen = () => { clearTimeout(timer); ok() }
      ws.onerror = () => { clearTimeout(timer); no(new Error(HELP)) }
    })
    const chrome = new Chrome(ws)
    await chrome.send('Target.setDiscoverTargets', { discover: true })
    return chrome
  }
  get closed() { return this.ws.readyState !== WebSocket.OPEN }
  close() { this.ws.close() }
  on(l: Listener) { this.listeners.add(l); return () => void this.listeners.delete(l) }
  send<T>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Chrome was closed.'))
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params, sessionId }))
    })
  }
  private targets = async () => (await this.send<{ targetInfos: TargetInfo[] }>('Target.getTargets')).targetInfos.filter((t) => t.type === 'page')
  tabs = async (): Promise<ChromeTab[]> => (await this.targets()).filter((t) => isWeb(t.url)).map((t) => ({ id: t.targetId, url: t.url, title: t.title }))

  cookies = async () => (await this.send<{ cookies: ChromeCookie[] }>('Storage.getCookies')).cookies

  /** Attaches to a tab. One that the user lent stays open when the agent is done with it. */
  async page(target?: string, own = !target) {
    const info = target ? (await this.targets()).find((t) => t.targetId === target) : undefined
    if (target && !info) throw new Error('That tab is gone.')
    const targetId = target ?? (await this.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })).targetId
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true })
    const { frameTree } = await this.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree', {}, sessionId)
    const history = await this.history(sessionId)
    return (events: PageEvents) => this.driver(events, targetId, sessionId, frameTree.frame.id, { url: info?.url ?? 'about:blank', title: info?.title ?? '' }, history, own)
  }
  private async history(sessionId: string) {
    const h = await this.send<{ currentIndex: number; entries: { id: number }[] }>('Page.getNavigationHistory', {}, sessionId)
    return { back: h.entries[h.currentIndex - 1]?.id, forward: h.entries[h.currentIndex + 1]?.id }
  }

  private driver(events: PageEvents, targetId: string, sessionId: string, frame: string, at: { url: string; title: string }, history: { back?: number; forward?: number }, own: boolean): PageDriver {
    let gone = false, loading = false, world: number | undefined, acted = 0
    const send = <T>(method: string, params: object = {}) => this.send<T>(method, params, sessionId)
    const off = this.on((method, p, from) => {
      if (method === 'closed' || (method === 'Target.targetDestroyed' && p.targetId === targetId) || (method === 'Target.detachedFromTarget' && p.sessionId === sessionId)) {
        gone = true; off(); events.changed()
      } else if (method === 'Target.targetInfoChanged' && p.targetInfo.targetId === targetId) {
        at = { url: p.targetInfo.url, title: p.targetInfo.title }; events.changed()
      } else if (method === 'Target.targetCreated' && p.targetInfo.type === 'page' && p.targetInfo.openerId === targetId) {
        // A link the user opened themselves in a lent tab stays theirs.
        if (Date.now() - acted < 5000) void this.page(p.targetInfo.targetId, true).then((make) => events.opened(make), () => {})
      } else if (from === sessionId) this.event(method, p, events, frame, { load: (on) => { loading = on }, navigated: (url) => { world = undefined; at.url = url; void this.history(sessionId).then((h) => { history = h; events.changed() }, () => {}) } })
      else if (from && /^Target\.|^Page\.|^WebMCP\./.test(method)) events.message(method, p, from)
    })
    void send('Network.enable').catch(() => {})
    const evaluate = async (code: string): Promise<unknown> => {
      const fresh = world === undefined
      world ??= (await send<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId: frame, worldName: 'zeroth' })).executionContextId
      try {
        const r = await send<{ result: { value: unknown }; exceptionDetails?: { exception?: { description?: string }; text: string } }>('Runtime.evaluate', { expression: code, contextId: world, returnByValue: true, awaitPromise: true })
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? r.exceptionDetails.text)
        return r.result.value
      } catch (e) {
        // The page went on to another document between two calls.
        if (fresh || !/context/i.test((e as Error).message)) throw e
        world = undefined
        return evaluate(code)
      }
    }
    return {
      external: true,
      get gone() { return gone },
      cdp: (method, params = {}, inner) => { if (method.startsWith('Input.')) acted = Date.now(); return this.send(method, params, inner ?? sessionId) },
      run: evaluate,
      load: async (url) => {
        const r = await send<{ errorText?: string }>('Page.navigate', { url })
        if (r.errorText && r.errorText !== 'net::ERR_ABORTED') throw new Error(`Could not open ${url}: ${r.errorText.replace('net::', '')}`)
      },
      info: () => ({ ...at, loading, canGoBack: history.back !== undefined, canGoForward: history.forward !== undefined }),
      go: async (where) => {
        if (where === 'reload' || where === 'reloadAll') return void (await send('Page.reload', { ignoreCache: where === 'reloadAll' }))
        const entryId = (await this.history(sessionId))[where]
        if (entryId !== undefined) await send('Page.navigateToHistoryEntry', { entryId })
      },
      place() {},
      // Pages notice an inspector that listens to their console all the time. Chrome keeps the messages
      // and hands them over when asked.
      readConsole: async () => { await send('Runtime.enable'); await new Promise((r) => setTimeout(r, 150)); await send('Runtime.disable') },
      // Chrome does not paint tabs in the background, and screenshots of them never finish.
      show: async () => { if ((await evaluate('document.visibilityState')) === 'hidden') await send('Page.bringToFront') },
      close: () => {
        off()
        if (gone) return
        gone = true
        void this.send(own ? 'Target.closeTarget' : 'Target.detachFromTarget', own ? { targetId } : { sessionId }).catch(() => {})
      },
    }
  }

  private event(method: string, p: any, events: PageEvents, frame: string, set: { load(on: boolean): void; navigated(url: string): void }) {
    if (method === 'Page.frameStartedLoading' && p.frameId === frame) { set.load(true); events.changed() }
    else if (method === 'Page.frameStoppedLoading' && p.frameId === frame) { set.load(false); events.changed() }
    else if (method === 'Page.frameNavigated' && p.frame.id === frame) { set.navigated(p.frame.url); events.navigated() }
    else if (method === 'Page.navigatedWithinDocument' && p.frameId === frame) { set.navigated(p.url); events.changed() }
    else if (method === 'Page.domContentEventFired') events.ready()
    else if (method === 'Runtime.consoleAPICalled') events.log(p.type === 'log' ? 'info' : p.type, p.args.map((a: any) => a.value ?? a.description ?? a.type).join(' ').slice(0, 1000))
    else if (method === 'Runtime.exceptionThrown') events.log('error', String(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 1000))
    else if (method === 'Network.responseReceived' && p.response.status >= 400) events.log('network', `${p.response.url.split('?')[0].slice(0, 200)} status ${p.response.status}`)
    else events.message(method, p)
  }
}
