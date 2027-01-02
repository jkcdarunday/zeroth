import path from 'node:path'
import { Cover } from './cover'
import { type BrowserWindow, type Session, type WebContents, WebContentsView } from 'electron'
import type { BrowserTab, PageView, Rect } from '../shared/types'

/** Where views live while hidden: still laid out and painted, but outside the window. */
const PARKED: Rect = { x: 20_000, y: 0, width: 1280, height: 800 }
export const WORLD = 1001
export const isWeb = (url: string) => /^https?:\/\//i.test(url) || url === 'about:blank'

export interface PageEvents {
  changed(): void
  navigated(): void
  /** A new document can be scripted. */
  ready(): void
  /** `session` is set for frames that run on their own. */
  message(method: string, params: any, session?: string): void
  /** Something the user did while steps are recorded. */
  step?(text: string): void
  log(kind: string, text: string): void
  /** A shortcut of the browser, pressed while the page had the keyboard. */
  key?(name: string): void
  /** The page opened a window: an address to load, or a page that exists already. `asked` is false when nobody had just clicked. */
  opened(what: string | ((events: PageEvents) => PageDriver), asked?: boolean): void
  /** Whether the page may lead there. */
  mayGo?(url: string): boolean
  /** The page would like to be asked before it is left. True leaves it at once; otherwise it stays, and `again` does what was wanted once more. */
  leaving?(again: () => void): boolean
}

/** What the agent's browser needs from one page, whether embedded here or in the user's own Chrome. */
export interface PageDriver {
  /** True for a page in the user's own Chrome, with their logins. */
  readonly external: boolean
  readonly gone: boolean
  /** Number of the embedded page, by which its downloads and requests are recognised. */
  readonly contentsId?: number
  /** Keeps what is on the screen there while the page behind it is drawn in another size. Returns what ends that. */
  cover?(): Promise<() => void>
  /** What is on the screen of it right now, without touching it. Empty while it is out of sight. */
  glance?(): Promise<Electron.NativeImage>
  /** The embedded page itself. */
  readonly contents?: WebContents
  cdp<T = unknown>(method: string, params?: object, sessionId?: string): Promise<T>
  /** Runs code apart from the page's own scripts, and waits for its result. */
  run(code: string): Promise<unknown>
  load(url: string): Promise<void>
  info(): Pick<BrowserTab, 'url' | 'title' | 'loading' | 'canGoBack' | 'canGoForward' | 'error' | 'muted' | 'audible'>
  /** Accepts the certificate of the page that failed because of it, until Zeroth is closed. */
  trust?(): Promise<void>
  /** Limits the page to the size of a device. */
  size?(view: PageView): void
  /** How large the page is shown, 1 being its own size. With a number of steps it changes, with 0 it goes back; `to` sets it. */
  zoom?(steps?: number, to?: number): number
  /** Fits the page into the panel again, after a setting changed. */
  refit?(): void
  go(where: 'back' | 'forward' | 'reload' | 'reloadAll'): Promise<void>
  /** Closes the page unless it wants to be asked first, see `leaving`. Calls back once it is closed. */
  closeKindly?(closed: () => void): void
  place(rect?: Rect): void
  /** Moves it into another window. */
  moveTo?(window: BrowserWindow): void
  /** Reports console messages that were not passed on as they came. */
  readConsole?(): Promise<void>
  show?(): Promise<void>
  close(): void
}

const WHY: Record<string, string> = {
  ERR_NAME_NOT_RESOLVED: 'There is no site with this name, or there is no connection.', ERR_CONNECTION_REFUSED: 'Nothing answers at this address.', ERR_INTERNET_DISCONNECTED: 'There is no connection to the internet.', ERR_CONNECTION_TIMED_OUT: 'The site takes too long to answer.', ERR_CONNECTION_RESET: 'The connection was cut off.',
  ERR_CERT_AUTHORITY_INVALID: 'The certificate of this site comes from nobody this computer knows. Someone may be reading along, or the site made its own.', ERR_CERT_DATE_INVALID: 'The certificate of this site has run out, or the clock of this computer is wrong.', ERR_CERT_COMMON_NAME_INVALID: 'The certificate belongs to another site. This may not be the one it seems to be.', ERR_CERT_REVOKED: 'The certificate of this site was withdrawn.', ERR_FILE_NOT_FOUND: 'There is no such file.',
}
/** Certificates the user accepted in spite of a fault, by host. */
const trusted = new Map<string, string>()
const hostOf = (url: string) => { try { return new URL(url).host } catch { return '' } }
const own = (url: string) => /^(file|chrome-extension):/i.test(url)

/** What the user chose by hand, on top of the fitting, by host as in Chrome. */
const chosen = new Map<string, number>()
/** Sites switch to their layout for phones below about this width. */
const DESKTOP = 1030
export const fitFor = (width: number) => Math.min(1, Math.max(.5, width / DESKTOP))

export function embeddedPage(first: BrowserWindow, session: Session, /** Shows pages smaller in a narrow panel, instead of as on a phone. */ wide: () => boolean = () => false) {
  return (events: PageEvents): PageDriver => {
    let window = first
    let error: BrowserTab['error'], fault: { host: string; print: string } | undefined, acted = 0, rect: Rect | undefined, limit: PageView = {}
    const view = new WebContentsView({ webPreferences: { session, preload: path.join(import.meta.dirname, '../preload/page.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, /* What the agent opens must not take the keyboard from somebody who types. */ focusOnNavigation: false } })
    view.setBackgroundColor('#ffffff')
    view.setBounds(PARKED)
    window.contentView.addChildView(view)
    const wc = view.webContents
    // One zoom for each page instead of one for each site, so that it holds from the first moment.
    wc.setZoomMode('isolated')
    wc.ipc.on('page-zoom', (e, url) => { e.returnValue = rect && e.senderFrame === wc.mainFrame ? zoomFor(hostOf(String(url)), rect) : undefined })
    wc.setWindowOpenHandler(({ url }) => {
      if (isWeb(url)) events.opened(url, Date.now() - acted < 5000)
      return { action: 'deny' }
    })
    // Files and pages of extensions lead only to others of their kind or to the web; Chromium keeps the web out of them.
    const guard = (e: { preventDefault(): void; url: string }) => { if (!(isWeb(e.url) || (own(e.url) && own(wc.getURL()))) || events.mayGo?.(e.url) === false) e.preventDefault() }
    wc.on('input-event', (_e, i) => { if (/^(mouseDown|pointerDown|touchStart|rawKeyDown|keyDown)$/.test(i.type)) acted = Date.now() })
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument && error) { error = undefined; events.changed() } })
    wc.on('did-fail-load', (_e, code, name, url, main) => {
      // -3 is what a redirect or a download looks like.
      if (!main || code === -3) return
      error = { url, text: WHY[name] ?? `The page could not be loaded (${name.replace(/^ERR_/, '').toLowerCase().replaceAll('_', ' ')}).`, trust: /^ERR_CERT_/.test(name) && !!fault }
      events.changed()
    })
    wc.on('certificate-error', (e, url, _error, cert, answer, main) => {
      const host = new URL(url).host
      if (trusted.get(host) === cert.fingerprint) { e.preventDefault(); return answer(true) }
      if (main) fault = { host, print: cert.fingerprint }
    })
    wc.on('audio-state-changed', () => events.changed())
    wc.on('will-navigate', guard)
    wc.on('will-redirect', guard)
    // Electron takes only an answer given right here, so the page stays and the way is taken again after a yes.
    wc.on('will-prevent-unload', (e) => { if (events.leaving?.(() => want?.()) !== false) e.preventDefault() })
    for (const event of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) wc.on(event as 'did-stop-loading', () => events.changed())
    wc.on('did-navigate', () => { refit(); events.navigated() })
    wc.on('dom-ready', () => events.ready())
    wc.on('console-message', (e) => { if (e.message.startsWith('hk-step ')) events.step?.(e.message); else if (e.level !== 'debug') events.log(e.level, `${e.message.slice(0, 1000)}${e.sourceId ? ` (${e.sourceId.split('?')[0]}:${e.lineNumber})` : ''}`) })
    wc.on('before-input-event', (e, k) => {
      if (k.type !== 'keyDown' || !(k.control || k.meta) || k.alt) return
      const name = `${k.shift ? 'Shift+' : ''}${k.key.length === 1 ? k.key.toUpperCase() : k.key}`
      if (!['F', 'L', 'T', 'Shift+T', 'D', 'P', 'W', 'R', 'Shift+R', '+', '=', 'Shift++', '-', '0', 'Shift+C', 'Tab', 'Shift+Tab', ...'123456789'].includes(name)) return
      e.preventDefault()
      events.key?.(name)
    })
    // Electron would show its own box as well; the question goes to the user or the agent over the protocol.
    wc.removeAllListeners('-run-dialog' as 'destroyed')
    wc.debugger.attach('1.3')
    let want: (() => void) | undefined, top: string | undefined
    const wish = (run: () => void) => { want = run; run() }
    void wc.debugger.sendCommand('Page.getFrameTree').then((r: { frameTree: { frame: { id: string } } }) => { top = r.frameTree.frame.id }, () => {})
    wc.debugger.on('message', (_e, method, params, session) => {
      // Links and scripts of the page. What a form sends cannot be sent again from here; the user presses its button once more.
      if (method === 'Page.frameRequestedNavigation') want = params.frameId === top && params.disposition === 'currentTab' && params.reason !== 'formSubmissionPost' && isWeb(params.url) ? () => void wc.loadURL(params.url).catch(() => {}) : undefined
      events.message(method, params, session || undefined)
    })
    const nav = wc.navigationHistory
    const refit = () => { if (!wc.isDestroyed()) place(rect) }
    const hostNow = () => hostOf(wc.getURL())
    const zoomFor = (host: string, to: Rect) => Math.min(5, Math.max(.25, (wide() && !limit.width ? fitFor(to.width) : 1) * (chosen.get(host) ?? 1)))
    /** What lies over the page would stay behind when that moves. */
    let covered = false
    const uncover = () => { if (covered) { covered = false; if (!window.isDestroyed()) Cover.of(window).end() } }
    const place = (to?: Rect) => {
      if (to && hostNow()) {
        const factor = zoomFor(hostNow(), to)
        if (Math.abs(wc.getZoomFactor() - factor) > .004) wc.setZoomFactor(factor)
      }
      // A page out of sight changes its size instead of its zoom, and keeps its layout.
      const z = to ? 1 : wc.getZoomFactor(), at = to ?? { ...PARKED, width: Math.round(PARKED.width * z), height: Math.round(PARKED.height * z) }
      const width = Math.min(limit.width ?? at.width, at.width), height = Math.min(limit.height ?? at.height, at.height)
      const now = { x: at.x + Math.round((at.width - width) / 2), y: at.y, width, height }, was = view.getBounds()
      if (now.x !== was.x || now.y !== was.y || width !== was.width || height !== was.height) uncover()
      view.setBounds(now)
    }
    return {
      external: false, contentsId: wc.id, contents: wc,
      get gone() { return wc.isDestroyed() },
      cdp: (method, params = {}, sessionId) => { if (/^Input\.dispatch(Mouse|Key)/.test(method)) acted = Date.now(); return wc.debugger.sendCommand(method, params, sessionId) },
      run: (code) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]),
      load: (url) => (want = () => void wc.loadURL(url).catch(() => {}), wc.loadURL(url)).catch((e: Error & { code?: string }) => {
        // ERR_ABORTED is what a redirect or a download looks like.
        if (e.code !== 'ERR_ABORTED') throw new Error(`Could not open ${url}: ${e.code ?? e.message}`)
      }),
      info: () => ({ url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoadingMainFrame(), canGoBack: nav.canGoBack(), canGoForward: nav.canGoForward(), error, muted: wc.isAudioMuted(), audible: wc.isCurrentlyAudible() }),
      trust: async () => { if (!error || !fault) return; trusted.set(fault.host, fault.print); await wc.loadURL(error.url).catch(() => {}) },
      size: (view) => { limit = view; place(rect) },
      cover: async () => {
        if (!rect) return () => {}
        // A page that is not drawn may never answer.
        const now = await Promise.race([wc.capturePage().catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), 500))])
        if (!now || now.isEmpty() || !rect || window.isDestroyed()) return () => {}
        covered = true
        const end = await Cover.of(window).over(view, now).catch(() => () => {})
        return () => { covered = false; end() }
      },
      glance: () => wc.capturePage(undefined, { stayHidden: true }),
      go: async (where) => wish(() => { if (where === 'back') nav.goBack(); else if (where === 'forward') nav.goForward(); else if (where === 'reloadAll') wc.reloadIgnoringCache(); else wc.reload() }),
      closeKindly: (closed) => { wc.once('destroyed', closed); wish(() => wc.close({ waitForBeforeUnload: true })) },
      place: (r) => { rect = r; place(r) },
      moveTo: (to) => { if (to === window || to.isDestroyed()) return; uncover(); if (!window.isDestroyed()) window.contentView.removeChildView(view); window = to; to.contentView.addChildView(view) },
      refit: () => refit(),
      zoom: (steps, to) => {
        const host = hostNow(), fit = wc.getZoomFactor() / (chosen.get(host) ?? 1)
        if (to !== undefined) chosen.set(host, to / fit)
        else if (steps === 0) chosen.delete(host)
        else if (steps) chosen.set(host, Math.min(5, Math.max(.25, wc.getZoomFactor() * 1.1 ** steps)) / fit)
        if (to !== undefined || steps !== undefined) { if (rect) place(rect); else { wc.setZoomFactor(Math.min(5, Math.max(.25, fit * (chosen.get(host) ?? 1)))); place() } }
        return wc.getZoomFactor()
      },
      close: () => { if (!window.isDestroyed()) window.contentView.removeChildView(view); if (!wc.isDestroyed()) wc.close() },
    }
  }
}
