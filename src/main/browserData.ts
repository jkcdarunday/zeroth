import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ChromeCookie } from './chrome'
import { type Session, safeStorage } from 'electron'
import type { Bookmark, BrowserDownload, BrowserVisit, ClearBrowserData, Contact, SavedLogin } from '../shared/types'
import type { PasswordTools } from './passwordTools'

/** What the built-in browser remembers, apart from what Chromium keeps itself. */

const MAX_VISITS = 10_000, MAX_DOWNLOADS = 200
interface Secret extends SavedLogin { password: string }
interface Vault { logins: Secret[]; never: string[] }

/** The part of a host name that a website owns, roughly: cookies of a.example.com and example.com belong together. */
export function siteOf(host: string): string {
  const parts = host.replace(/^\./, '').toLowerCase().split('.')
  if (parts.length <= 2 || /^[\d.]+$/.test(host) || host.includes(':')) return parts.join('.')
  const twoPart = parts.at(-1)!.length === 2 && /^(co|com|org|net|gov|edu|ac|or|ne|go|gob|nom)$/.test(parts.at(-2)!)
  return parts.slice(twoPart ? -3 : -2).join('.')
}

/** Rows of a password file as Chrome, Edge, Brave and Firefox write them. */
export function readPasswordCsv(text: string): { origin: string; username: string; password: string }[] {
  const rows: string[][] = [[]]
  let cell = '', quoted = false
  const end = () => { rows.at(-1)!.push(cell); cell = '' }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (c === '"') quoted = true
    else if (c === ',') end()
    else if (c === '\n') { end(); rows.push([]) }
    else if (c !== '\r') cell += c
  }
  end()
  const head = rows.shift()!.map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase())
  const at = (...names: string[]) => head.findIndex((h) => names.includes(h))
  const url = at('url', 'login_uri', 'website'), user = at('username', 'login_username', 'user'), pass = at('password', 'login_password')
  if (url < 0 || pass < 0) throw new Error('That file has no columns named "url" and "password".')
  return rows.flatMap((r) => (r[pass] && URL.canParse(r[url] ?? '') && /^https?:/.test(r[url]!) ? [{ origin: new URL(r[url]!).origin, username: r[user] ?? '', password: r[pass]! }] : []))
}

export class BrowserData {
  private visits: BrowserVisit[] = []
  private downloads: BrowserDownload[] = []
  private vault?: Vault
  private timer?: ReturnType<typeof setTimeout>
  private writes: Promise<unknown> = Promise.resolve()

  bookmarks: Bookmark[] = []
  contacts: Contact[] = []
  /** Open tabs by thread, to bring them back after a restart. */
  private openTabs: Record<string, { url: string; title: string }[]> = {}
  constructor(private dir: string, /** All that the user can be signed in with, the shared one first. */ private sessions: () => Session[], private others?: PasswordTools) {
    try {
      const kept = JSON.parse(readFileSync(path.join(dir, 'browser.json'), 'utf8')) as { visits?: BrowserVisit[]; downloads?: BrowserDownload[]; bookmarks?: Bookmark[]; contacts?: Contact[]; tabs?: Record<string, { url: string; title: string }[]> }
      this.visits = kept.visits ?? []
      this.bookmarks = kept.bookmarks ?? []
      this.contacts = kept.contacts ?? []
      this.openTabs = kept.tabs ?? {}
      this.downloads = (kept.downloads ?? []).map((d) => (d.state === 'running' ? { ...d, state: 'failed' } : d))
    } catch {}
  }

  private write(name: string, body: string | Buffer) {
    const job = this.writes.then(async () => {
      const file = path.join(this.dir, name)
      await mkdir(this.dir, { recursive: true })
      await writeFile(`${file}.tmp`, body, { mode: 0o600 })
      await rename(`${file}.tmp`, file)
    })
    this.writes = job.catch((e) => console.error('browser data was not written', e))
    return job
  }
  private save() {
    this.timer ??= setTimeout(() => void this.flush(), 1000)
  }
  async flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    await this.write('browser.json', JSON.stringify({ visits: this.visits, downloads: this.downloads, bookmarks: this.bookmarks, contacts: this.contacts, tabs: this.openTabs })).catch(() => {})
  }

  // --- history ---

  visited(url: string, title: string) {
    if (!/^https?:/.test(url)) return
    const last = this.visits[0]
    if (last?.url === url) last.title = title || last.title
    else this.visits.unshift({ url, title, at: Date.now() })
    this.visits.length = Math.min(this.visits.length, MAX_VISITS)
    this.save()
  }
  /** Newest first, each address once. */
  history(query: string, max: number): BrowserVisit[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean), seen = new Set<string>()
    const found: BrowserVisit[] = []
    for (const v of this.visits) {
      if (found.length >= max) break
      const text = `${v.url} ${v.title}`.toLowerCase()
      if (seen.has(v.url) || !words.every((w) => text.includes(w))) continue
      seen.add(v.url)
      found.push(v)
    }
    return found
  }
  forget(url: string) { this.visits = this.visits.filter((v) => v.url !== url); this.save() }

  tabsOf = (thread: string) => this.openTabs[thread] ?? []
  keepTabs(thread: string, tabs: { url: string; title: string }[]) {
    if (JSON.stringify(tabs) === JSON.stringify(this.tabsOf(thread))) return
    if (tabs.length) this.openTabs[thread] = tabs; else delete this.openTabs[thread]
    this.save()
  }

  // --- bookmarks and contact details ---

  /** Adds, or removes one that is there. */
  bookmark(url: string, title: string) {
    this.bookmarks = this.bookmarks.some((b) => b.url === url) ? this.bookmarks.filter((b) => b.url !== url) : [{ url, title: title || url, at: Date.now() }, ...this.bookmarks]
    this.save()
  }
  renameBookmark(url: string, title: string) { this.bookmarks = this.bookmarks.map((b) => (b.url === url ? { ...b, title: title.trim() || b.url } : b)); this.save() }
  /** From the file that every browser can export. Returns how many were new. */
  importBookmarks(html: string): number {
    const found = [...html.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>([^<]*)/gi)].map((m) => ({ url: m[1]!.replaceAll('&amp;', '&'), title: m[2]!.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&#39;', "'").replaceAll('&quot;', '"').trim(), at: Date.now() }))
    const fresh = found.filter((b, i) => !this.bookmarks.some((x) => x.url === b.url) && found.findIndex((x) => x.url === b.url) === i)
    this.bookmarks = [...this.bookmarks, ...fresh]
    this.save()
    return fresh.length
  }
  saveContacts(list: Contact[]) { this.contacts = list; return this.flush() }

  // --- cookies and the rest ---

  async cookies(of = this.sessions()): Promise<{ site: string; count: number }[]> {
    const count = new Map<string, number>()
    for (const ses of of) for (const c of await ses.cookies.get({})) { const s = siteOf(c.domain ?? ''); count.set(s, (count.get(s) ?? 0) + 1) }
    return [...count].map(([site, n]) => ({ site, count: n })).sort((a, b) => a.site.localeCompare(b.site))
  }
  /** Puts cookies of the user's own Chrome into the browser that all share. Returns how many it accepted. */
  async takeCookies(list: ChromeCookie[]): Promise<number> {
    const ses = this.sessions()[0]!
    const done = await Promise.allSettled(list.map((c) => ses.cookies.set({
      url: `http${c.secure ? 's' : ''}://${c.domain.replace(/^\./, '')}${c.path}`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
      // Without a leading dot the cookie belongs to that one host, which is said by leaving the domain out.
      ...(c.domain.startsWith('.') ? { domain: c.domain } : {}), ...(c.session ? {} : { expirationDate: c.expires }),
      sameSite: ({ Strict: 'strict', Lax: 'lax', None: 'no_restriction' } as const)[c.sameSite!] ?? 'unspecified',
    })))
    await ses.cookies.flushStore()
    return done.filter((d) => d.status === 'fulfilled').length
  }
  async clearSite(site: string, of = this.sessions()) { for (const ses of of) await this.clearIn(ses, site) }
  private async clearIn(ses: Session, site: string) {
    const origins = new Set<string>()
    for (const c of await ses.cookies.get({})) {
      const domain = c.domain!.replace(/^\./, '')
      if (siteOf(domain) !== site) continue
      origins.add(`https://${domain}`).add(`http://${domain}`)
      await ses.cookies.remove(`http${c.secure ? 's' : ''}://${domain}${c.path}`, c.name)
    }
    for (const v of this.visits) if (siteOf(new URL(v.url).hostname) === site) origins.add(new URL(v.url).origin)
    for (const origin of origins.add(`https://${site}`).add(`http://${site}`)) await ses.clearStorageData({ origin })
  }
  async clear(what: ClearBrowserData) {
    const from = what.since ? Date.now() - what.since : 0
    const recent = this.visits.filter((v) => v.at >= from)
    if (what.cookies) {
      // Chromium does not tell when a cookie was made, so "the last hour" means the sites used in it.
      if (!what.since) await Promise.all(this.sessions().map((s) => s.clearStorageData()))
      else for (const site of new Set(recent.map((v) => siteOf(new URL(v.url).hostname)))) await this.clearSite(site)
    }
    if (what.cache) await Promise.all(this.sessions().map((s) => s.clearCache()))
    if (what.history) this.visits = this.visits.filter((v) => v.at < from)
    if (what.downloads) this.downloads = this.downloads.filter((d) => d.at < from || d.state === 'running')
    await this.flush()
  }

  // --- downloads ---

  /** `unkept` ones belong to private chats and come on no list. */
  started(name: string, url: string, size: number, unkept = false): BrowserDownload {
    const d: BrowserDownload = { id: randomUUID(), name, url, size, at: Date.now(), state: 'running' }
    if (unkept) return d
    this.downloads = [d, ...this.downloads].slice(0, MAX_DOWNLOADS)
    this.save()
    return d
  }
  ended(d: BrowserDownload, state: BrowserDownload['state'], file?: string) {
    d.state = state
    if (file) { d.path = file; d.name = path.basename(file) }
    this.save()
  }
  downloaded = (): BrowserDownload[] => this.downloads.map((d) => ({ ...d, gone: !!d.path && !existsSync(d.path) }))

  // --- passwords ---

  /** Why passwords cannot be kept. Without a keyring Electron would "encrypt" with a key that everybody knows. */
  noPasswords(): string | undefined {
    if (process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())) return 'No keyring was found on this system, such as KWallet or GNOME Keyring, so passwords cannot be kept safely.'
    return safeStorage.isEncryptionAvailable() ? undefined : 'The keyring of this system cannot be used, so passwords cannot be kept safely.'
  }
  private async open(): Promise<Vault> {
    const no = this.noPasswords()
    if (no) throw new Error(no)
    if (this.vault) return this.vault
    const file = await readFile(path.join(this.dir, 'passwords.bin')).catch(() => undefined)
    // A file that cannot be read is not replaced with an empty one.
    try { return (this.vault = file ? JSON.parse(safeStorage.decryptString(file)) as Vault : { logins: [], never: [] }) } catch { throw new Error('The saved passwords cannot be opened with the keyring of this system. They are in passwords.bin in the data folder.') }
  }
  private async keep(v: Vault) {
    await this.write('passwords.bin', safeStorage.encryptString(JSON.stringify(v)))
    this.vault = v
  }
  async logins(origin?: string): Promise<SavedLogin[]> {
    const others = origin && this.others ? await this.others.logins(origin) : []
    if (this.noPasswords()) return others
    return [...(await this.open()).logins.filter((l) => !origin || l.origin === origin).map(({ password: _, ...l }) => l), ...others]
  }
  async password(id: string): Promise<Pick<Secret, 'origin' | 'username' | 'password'>> {
    if (this.others && /^(op|bw|pass):/.test(id)) return this.others.password(id)
    const l = (await this.open()).logins.find((x) => x.id === id)
    if (!l) throw new Error('That password is no longer saved.')
    return l
  }
  /** Whether saving this would change anything, and is wanted. */
  async isNew(origin: string, username: string, password: string): Promise<boolean> {
    if (this.noPasswords()) return false
    const v = await this.open()
    return !v.never.includes(origin) && !v.logins.some((l) => l.origin === origin && l.username === username && l.password === password)
  }
  async remember(list: { origin: string; username: string; password: string }[]) {
    const v = await this.open(), logins = [...v.logins]
    for (const { origin, username, password } of list) {
      const at = logins.findIndex((l) => l.origin === origin && l.username === username)
      const login = { id: at < 0 ? randomUUID() : logins[at]!.id, origin, username, password, at: Date.now() }
      if (at < 0) logins.push(login); else logins[at] = login
    }
    await this.keep({ ...v, logins })
  }
  async never(origin: string) { const v = await this.open(); await this.keep({ ...v, never: [...new Set([...v.never, origin])] }) }
  async neverList() { return this.noPasswords() ? [] : (await this.open()).never }
  async allowAgain(origin: string) { const v = await this.open(); await this.keep({ ...v, never: v.never.filter((o) => o !== origin) }) }
  async remove(id: string) { const v = await this.open(); await this.keep({ ...v, logins: v.logins.filter((l) => l.id !== id) }) }
}
