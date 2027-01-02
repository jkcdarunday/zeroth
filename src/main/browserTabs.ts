import { access, copyFile, mkdir, rename, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { type BrowserWindow, type ContextMenuParams, type DownloadItem, Menu, type MenuItemConstructorOptions, app, clipboard } from 'electron'
import type { BrowserSettings, EngineEvent, Rect, SiteAction, SiteRight, SiteRule } from '../shared/types'
import { siteName } from '../core/hosts'
import type { BrowserData } from './browserData'
import { resolveReal } from '../core/tools/paths'
import { AgentBrowser, type Profile, type TabHost, browserSession, partitionOf } from './browser'
import { type PageDriver, type PageEvents, embeddedPage } from './driver'
import { Recorder } from './recorder'

export interface TabsDeps {
  emit(e: EngineEvent): void
  workspace(): string
  /** For a chat that only has the web, see core/webOnly.ts. */
  webOnly(): boolean
  /** A private chat, of which nothing may be written down. */
  unkept(): boolean
  /** Whose sign-ins its pages have. */
  profile(): Profile
  tempDir: string
  /** Where recordings go, or nothing when they are switched off. */
  recordings(): string | undefined
  confirm(title: string, detail: string, right?: { host: string; what: SiteAction }): Promise<boolean>
  data: BrowserData
  settings(): BrowserSettings
  /** Whether the agent of this thread is at work, so that what happens in the browser is its doing. */
  working(): boolean
  /** The rule for downloads from this address. */
  downloadRule(url: string): SiteRule
  openOutside(url: string): void
  browseRule(url: string): SiteRule
  right(url: string, what: SiteRight): SiteRule
}

const MAX_TABS = 12
const isWebPage = (url: string) => /^https?:/.test(url)
const fileName = (item: DownloadItem) => path.basename(item.getFilename()).replace(/^\.+/, '').replace(/[\x00-\x1f]/g, '') || 'download'

/** The browser of one thread. The user and the agent share its tabs and its active tab. */
export class BrowserTabs implements TabHost {
  tabs: AgentBrowser[] = []
  private current?: AgentBrowser
  private rect?: Rect
  private held?: { promise: Promise<void>; release(): void }
  private wasHeld = false
  private downloads = new Set<Promise<void>>()
  private notes: string[] = []
  taught?: { mark: string; steps: string[] }
  /** Records what the user does, in all tabs. Ending it returns the steps. */
  teach(on: boolean): string[] {
    const steps = this.taught?.steps ?? []
    this.taught = on ? { mark: `hk-step ${randomUUID()} `, steps: [] } : undefined
    for (const t of this.tabs) t.teach(on)
    this.changed()
    return steps
  }

  private profile: Profile
  constructor(readonly threadId: string, private window: BrowserWindow, private deps: TabsDeps) {
    this.profile = deps.profile()
    for (const t of deps.data.tabsOf(threadId).slice(0, MAX_TABS)) { const tab = this.add(); tab.later = t }
    if (this.tabs[0]) { this.current = this.tabs[0]; this.changed() }
  }

  // --- the tab of the agent ---

  /** Where the agent works in this run, and where it did in the last one. */
  private agent?: AgentBrowser
  private before?: AgentBrowser
  /** The agent takes the tab the user looks at, unless it has one. */
  get acting(): AgentBrowser {
    if (!this.agent) { this.agent = this.active; if (this.recorder) this.agent.film(true) }
    this.wake(this.agent)
    return this.agent
  }
  /** For a page that the agent opens: what the user has open stays as it is. */
  forPage(): AgentBrowser {
    const c = this.current
    if (!this.agent && c && c !== this.before && !c.external && (c.later || isWebPage(c.url)) && this.deps.settings().ownTab && this.tabs.length < MAX_TABS) { this.agent = this.add(); if (this.recorder) this.agent.film(true) }
    return this.acting
  }
  /** The agent goes to another tab. The user comes along if they were watching. */
  turn(tab: AgentBrowser) {
    const watching = !this.agent || this.current === this.agent
    if (this.recorder && this.agent !== tab) { this.agent?.film(false); tab.film(true) }
    this.agent = tab
    if (watching) this.select(tab.id); else this.changed()
  }
  turnTo(id: number) { const t = this.tabs.find((x) => x.id === id); if (!t) throw new Error(`There is no tab ${id}.`); this.turn(t); this.wake(t) }
  /** The run is over. */
  rest() { this.agent?.hideCursor(); this.before = this.agent; this.agent = undefined; this.stopFilm(); this.release() }
  mine = (tab: AgentBrowser) => this.deps.working() && !this.held && tab === this.agent
  drives = (contentsId: number) => this.tabs.some((t) => t.driver.contentsId === contentsId && this.mine(t))
  /** Following a link to a blocked site is stopped before anything is loaded. */
  mayGo(tab: AgentBrowser, url: string) {
    if (!this.mine(tab) || !isWebPage(url) || this.deps.browseRule(url) !== 'block') return true
    this.notes.push(`The page led to ${new URL(url).hostname}, which the user has blocked, so it was not opened.`)
    return false
  }
  private wake(tab: AgentBrowser) {
    const to = tab.later
    if (!to) return
    tab.later = undefined
    void tab.driver.load(to.url).catch(() => {})
  }

  owns = (contentsId: number) => this.tabs.some((t) => t.driver.contentsId === contentsId)

  /** The active tab; the first use creates one. */
  refit() { for (const t of this.tabs) t.driver.refit?.() }
  get active(): AgentBrowser { return this.current ?? this.add() }
  /** The same with its page, which is only remembered at first. For those who look at it from elsewhere. */
  get awake(): AgentBrowser { const t = this.active; this.wake(t); return t }
  /** Without opening one where there is none, since whoever only watches should change nothing. */
  get watched(): AgentBrowser | undefined { return this.current && this.awake }

  add(make?: (events: PageEvents) => PageDriver): AgentBrowser {
    if (this.tabs.length >= MAX_TABS) throw new Error(`There are already ${MAX_TABS} tabs. Close one first.`)
    const tab = new AgentBrowser(make ?? embeddedPage(this.at, browserSession(this.profile), () => this.deps.settings().desktopWidth), this)
    tab.driver.contents?.on('found-in-page', (_e, r) => { this.found = { at: r.activeMatchOrdinal, of: r.matches }; this.changed() })
    if (this.deps.webOnly()) tab.driver.contents?.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    tab.offerTools = this.deps.settings().siteTools
    this.tabs.push(tab)
    this.select(tab.id)
    return tab
  }
  select(id: number) {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) throw new Error(`There is no tab ${id}.`)
    this.current = tab
    this.wake(tab)
    this.place(this.rect)
    this.changed()
  }
  /** The user closes it: a page with something unsaved in it is asked for first. */
  closeKindly(id: number) {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab?.driver.closeKindly) return this.close(id)
    const was = tab.state()
    tab.driver.closeKindly(() => { if (this.tabs.includes(tab)) this.close(id, was) })
  }
  close(id: number, was?: { url: string; title: string }) {
    const at = this.tabs.findIndex((t) => t.id === id)
    if (at < 0) throw new Error(`There is no tab ${id}.`)
    const [tab] = this.tabs.splice(at, 1), { url, title } = was ?? tab!.state()
    if (!tab!.external && isWebPage(url)) this.closed = [...this.closed, { url, title, at }].slice(-20)
    if (tab === this.agent) this.agent = undefined
    tab!.destroy()
    if (tab !== this.current) return this.changed()
    this.current = undefined
    const next = this.tabs[Math.min(at, this.tabs.length - 1)]
    if (next) this.select(next.id)
    else this.changed()
  }
  private closed: { url: string; title: string; at: number }[] = []
  reopen() {
    const last = this.closed.pop()
    if (!last) return
    const tab = this.add()
    this.tabs.splice(last.at, 0, ...this.tabs.splice(this.tabs.indexOf(tab), 1))
    tab.later = last
    this.select(tab.id)
  }
  /** Its thread now belongs to other sign-ins than its pages were opened with. */
  get outdated() { return partitionOf(this.profile) !== partitionOf(this.deps.profile()) }
  private over = false
  destroy() {
    this.over = true
    this.release()
    this.stopFilm()
    for (const t of this.tabs.splice(0)) t.destroy()
  }

  /** The window that shows the pages: the main one, or one of their own. */
  get at() { return this.apart && !this.apart.isDestroyed() ? this.apart : this.window }
  private apart?: BrowserWindow
  home(to?: BrowserWindow) {
    if (this.apart === to) return
    this.place()
    this.apart = to
    for (const t of this.tabs) t.driver.moveTo?.(this.at)
    this.changed()
  }
  place(rect?: Rect) {
    this.rect = rect
    if (rect && this.current) this.wake(this.current)
    for (const t of this.tabs) t.place(t === this.current ? rect : undefined)
  }
  changed() {
    if (this.over) return
    // Tabs closed in the user's own Chrome disappear here too.
    const lost = this.tabs.filter((t) => t.driver.gone)
    if (lost.length) {
      this.tabs = this.tabs.filter((t) => !lost.includes(t))
      for (const t of lost) t.destroy()
      if (this.current && lost.includes(this.current)) { this.current = undefined; if (this.tabs[0]) return this.select(this.tabs[0].id) }
    }
    const states = this.tabs.map((t) => t.state())
    if (!this.deps.unkept()) this.deps.data.keepTabs(this.threadId, states.filter((t) => !t.external && isWebPage(t.url)).map(({ url, title }) => ({ url, title })))
    this.deps.emit({ type: 'browser', threadId: this.threadId, state: { tabs: states, active: this.current?.id ?? 0, acting: this.agent?.id, dialog: this.current?.dialog, popup: this.popup, closed: !!this.closed.length, ...(this.apart && { apart: true }), held: !!this.held, ...(this.taught && { taught: this.taught.steps.length }), signIn: this.signIn, found: this.found, save: this.unsaved && { origin: this.unsaved.origin, username: this.unsaved.username } } })
  }

  openTab(what: string | ((events: PageEvents) => PageDriver), from: AgentBrowser, asked = true) {
    if (typeof what === 'string' && isWebPage(from.url)) {
      const rule = this.deps.right(from.url, 'popups')
      if (rule === 'block' || (rule === 'ask' && !asked)) { this.popup = what; return this.changed() }
    }
    if (this.tabs.length >= MAX_TABS) { if (typeof what === 'string') void from.driver.load(what).catch(() => {}); return }
    const before = this.current
    const tab = this.add(typeof what === 'string' ? undefined : what)
    if (from === this.agent) { if (this.recorder) { from.film(false); tab.film(true) } this.agent = tab }
    // A page in the background may not push itself to the front.
    if (before && before !== from) this.select(before.id)
    // The keyboard goes along with somebody who uses the page, but the agent takes it from nobody.
    else if (from.driver.contents?.isFocused() && !this.mine(from) && !this.mine(tab)) tab.driver.contents?.focus()
    if (typeof what === 'string') void tab.driver.load(what).catch(() => {})
  }

  private popup?: string
  openPopup() { const url = this.popup; this.popup = undefined; if (url) this.openTab(url, this.active); else this.changed() }

  // --- recording ---

  private recorder?: Recorder
  private starting = false
  frame(jpeg: string) { this.recorder?.frame(jpeg) }
  private async film() {
    const root = this.deps.recordings()
    if (this.recorder || this.starting || !root) return
    this.starting = true
    try { this.recorder = await Recorder.start(root) } catch { return } finally { this.starting = false }
    this.agent?.film(true)
  }
  /** At the end of a run. */
  stopFilm() {
    const done = this.recorder
    this.recorder = undefined
    for (const t of this.tabs) t.film(false)
    if (done) void done.stop().then(() => this.changed(), () => {})
  }

  // --- passwords ---

  private unsaved?: { origin: string; username: string; password: string }
  signedIn(_tab: AgentBrowser, origin: string, username: string, password: string) {
    if (!this.deps.settings().passwords || this.deps.webOnly()) return
    void this.deps.data.isNew(origin, username, password).then((yes) => { if (yes) { this.unsaved = { origin, username, password }; this.changed() } }, () => {})
  }
  async answerLogin(answer: 'save' | 'never' | 'later') {
    const l = this.unsaved
    this.unsaved = undefined
    this.changed()
    if (l && answer === 'save') await this.deps.data.remember([l])
    else if (l && answer === 'never') await this.deps.data.never(l.origin)
  }
  /** Fills in a saved login, only on the site it belongs to. */
  async fill(id: string, tab = this.active): Promise<{ name: boolean; password: boolean }> {
    const l = await this.deps.data.password(id)
    if (tab.external || !URL.canParse(tab.url) || new URL(tab.url).origin !== l.origin) throw new Error(`That password belongs to ${l.origin}, not to this page.`)
    const found = await tab.fillLogin(l.username, l.password)
    if (!found.name && !found.password) throw new Error('No fields for signing in were found on this page.')
    return found
  }
  private signIn?: string
  /** Hands the browser to the user until they have signed in. */
  async askSignIn(host: string, signal: AbortSignal) {
    this.signIn = host
    this.take()
    try { await this.whenFree(signal) } finally { this.signIn = undefined; this.changed() }
  }

  visited(url: string, title: string) { if (!this.deps.webOnly()) this.deps.data.visited(url, title) }
  private found?: { at: number; of: number }
  private sought = ''
  find(text: string, back = false) {
    const wc = this.active.driver.contents
    if (!wc) return
    if (text) wc.findInPage(text, { forward: !back, findNext: text !== this.sought })
    else { wc.stopFindInPage('clearSelection'); this.found = undefined; this.changed() }
    this.sought = text
  }
  key(key: string) {
    this.at.webContents.focus()
    this.deps.emit({ type: 'browser-key', threadId: this.threadId, key })
  }

  menu(tab: AgentBrowser, p: ContextMenuParams) {
    const wc = tab.driver.contents!, select = (action: 'quote' | 'comment') => () => this.deps.emit({ type: 'browser-selection', threadId: this.threadId, action, text: p.selectionText.trim().slice(0, 5000), url: tab.url })
    const line: MenuItemConstructorOptions = { type: 'separator' }
    const items: MenuItemConstructorOptions[] = [
      ...(p.linkURL ? [{ label: 'Open link in a new tab', click: () => this.openTab(p.linkURL, tab) }, { label: 'Open link in your own browser', click: () => this.deps.openOutside(p.linkURL) }, { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) }, line] : []),
      ...(p.mediaType === 'image' ? [{ label: 'Copy picture', click: () => wc.copyImageAt(p.x, p.y) }, line] : []),
      ...(p.isEditable ? [{ label: 'Cut', enabled: p.editFlags.canCut, click: () => wc.cut() }, { label: 'Copy', enabled: p.editFlags.canCopy, click: () => wc.copy() }, { label: 'Paste', enabled: p.editFlags.canPaste, click: () => wc.paste() }, line]
        : p.selectionText.trim() ? [{ label: 'Quote in the message', click: select('quote') }, { label: 'Comment on this', click: select('comment') }, { label: 'Copy', click: () => wc.copy() }, line] : []),
      { label: 'Back', enabled: tab.driver.info().canGoBack, click: () => void tab.driver.go('back') }, { label: 'Forward', enabled: tab.driver.info().canGoForward, click: () => void tab.driver.go('forward') }, { label: 'Reload', click: () => void tab.driver.go('reload') },
    ]
    Menu.buildFromTemplate(items).popup({ window: this.at })
  }

  // --- the user takes over ---

  take() {
    if (this.held) return
    let release!: () => void
    this.held = { promise: new Promise((r) => (release = r)), release }
    this.wasHeld = true
    this.agent?.hideCursor()
    this.changed()
  }
  release() {
    this.held?.release()
    this.held = undefined
    if (this.current) this.changed()
  }
  /** The agent calls this before every action. */
  async whenFree(signal: AbortSignal) {
    if (this.held) {
      await Promise.race([this.held.promise, new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }))])
    }
    signal.throwIfAborted()
    await this.film()
  }

  // --- downloads ---

  download(item: DownloadItem, from: AgentBrowser) {
    if (!this.mine(from)) return this.ownDownload(item)
    // Electron needs the location at once, so the file waits in a private folder until the user agrees.
    const temp = path.join(this.deps.tempDir, randomUUID())
    item.setSavePath(temp)
    item.pause()
    const name = fileName(item), site = isWebPage(from.url) ? from.url : item.getURL(), rule = this.deps.downloadRule(site), entry = this.deps.data.started(name, item.getURL(), item.getTotalBytes(), this.deps.unkept())
    const finished = new Promise<boolean>((resolve) => item.once('done', (_e, state) => resolve(state === 'completed')))
    const job = (async () => {
      const size = item.getTotalBytes()
      const ok = rule === 'allow' || (rule !== 'block' && await this.deps.confirm(`Download ${name}`, `${item.getURL().slice(0, 500)}\n${size ? `${Math.ceil(size / 1024)} KB` : 'Unknown size'}, saved to downloads/ in the workspace`, isWebPage(site) ? { host: siteName(site), what: 'download' } : undefined).catch(() => false))
      if (!ok) {
        item.cancel()
        this.deps.data.ended(entry, 'failed')
        this.notes.push(`The download of ${name} was not allowed.`)
        return
      }
      item.resume()
      if (!(await finished)) { this.deps.data.ended(entry, 'failed'); this.notes.push(`The download of ${name} failed.`); return }
      const root = await resolveReal(this.deps.workspace(), '.')
      const dir = await resolveReal(root, 'downloads')
      if (!dir.startsWith(root + path.sep)) throw new Error('the downloads folder leads outside the workspace')
      await mkdir(dir, { recursive: true })
      const { name: base, ext } = path.parse(name)
      let target = name
      for (let i = 1; await access(path.join(dir, target)).then(() => true, () => false); i++) target = `${base}-${i}${ext}`
      // The workspace can be on another disk, where a rename is not possible.
      await rename(temp, path.join(dir, target)).catch(() => copyFile(temp, path.join(dir, target)))
      this.deps.data.ended(entry, 'done', path.join(dir, target))
      this.notes.push(`Downloaded to downloads/${target}`)
    })()
      .catch((e: Error) => { this.deps.data.ended(entry, 'failed'); this.notes.push(`The download of ${name} failed: ${e.message}`) })
      .finally(() => { this.downloads.delete(job); void rm(temp, { force: true }) })
    this.downloads.add(job)
  }

  /** What the user downloads goes where they want it, not into the project. */
  private ownDownload(item: DownloadItem) {
    const { downloads, askDownloads } = this.deps.settings(), dir = downloads || app.getPath('downloads'), { name: base, ext } = path.parse(fileName(item))
    let file = path.join(dir, base + ext)
    for (let i = 1; existsSync(file); i++) file = path.join(dir, `${base} (${i})${ext}`)
    // Without a path of ours, Electron asks where to save.
    if (askDownloads) item.setSaveDialogOptions({ defaultPath: file })
    else item.setSavePath(file)
    const entry = this.deps.data.started(base + ext, item.getURL(), item.getTotalBytes(), this.deps.unkept())
    item.once('done', (_e, state) => { this.deps.data.ended(entry, state === 'completed' ? 'done' : 'failed', item.getSavePath() || undefined); this.changed() })
    this.changed()
  }

  /** Things that happened besides the page itself, for the next tool result. */
  async news(signal: AbortSignal): Promise<string[]> {
    if (this.downloads.size) {
      const aborted = new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason), { once: true }))
      await Promise.race([Promise.all(this.downloads), aborted, new Promise((r) => setTimeout(r, 300_000))])
      if (this.downloads.size) this.notes.push('A download is still running.')
    }
    if (this.wasHeld && !this.held) {
      this.wasHeld = false
      this.notes.push('The user used the browser themselves and has handed it back; the page may have changed.')
    }
    return this.notes.splice(0)
  }
}
