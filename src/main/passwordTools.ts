import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { PasswordTool, SavedLogin } from '../shared/types'

type Id = PasswordTool['id']
const NAMES: Record<Id, string> = { op: '1Password', bw: 'Bitwarden', pass: 'pass' }
/** One that takes its time asks its owner something, such as for a fingerprint. */
const run = (cmd: string, args: string[], env: Record<string, string> = {}) => new Promise<string>((ok, no) => {
  execFile(cmd, args, { timeout: 60_000, maxBuffer: 50e6, env: { ...process.env, ...env } }, (e, out, err) => (e ? no(Object.assign(new Error((err || e.message).trim().split('\n').at(-1)!.slice(0, 300)), { code: (e as NodeJS.ErrnoException).code })) : ok(out)))
})
interface Entry { id: string; host: string; username: string }
const hostOf = (url: string) => { try { return new URL(/:\/\//.test(url) ? url : `https://${url}`).hostname.toLowerCase() } catch { return '' } }
/** An entry for example.com is good for login.example.com, but never the other way round. */
const fits = (entry: string, page: string) => { const h = entry.replace(/^www\./, ''); return h.includes('.') && (page === h || page.endsWith(`.${h}`)) }

/** Looks up logins in the password managers the user already has, through their own commands. Nothing of them is stored here. */
export class PasswordTools {
  private session?: string
  private lists = new Map<Id, { at: number; entries: Entry[] }>()
  private problems = new Map<Id, string>()
  private given = new Map<string, string>()
  constructor(private wanted: () => Id[]) {}

  async all(): Promise<PasswordTool[]> {
    return Promise.all((Object.keys(NAMES) as Id[]).map(async (id) => ({
      id, name: NAMES[id], locked: id === 'bw' && !this.session, problem: this.problems.get(id),
      found: await run(id, ['--version']).then(() => true, (e: { code?: string }) => e.code !== 'ENOENT'),
    })))
  }
  /** Bitwarden needs its main password once; the key it answers with stays in memory. */
  async unlock(secret: string) {
    this.session = (await run('bw', ['unlock', '--raw', '--passwordenv', 'HK_SECRET'], { HK_SECRET: secret })).trim()
    this.lists.delete('bw')
    this.problems.delete('bw')
  }
  lock() { this.session = undefined; this.lists.clear() }

  private async entries(id: Id): Promise<Entry[]> {
    const kept = this.lists.get(id)
    if (kept && Date.now() - kept.at < 10 * 60_000) return kept.entries
    let entries: Entry[] = []
    if (id === 'op') {
      type Item = { id: string; additional_information?: string; urls?: { href: string }[] }
      entries = (JSON.parse(await run('op', ['item', 'list', '--categories', 'Login', '--format', 'json'])) as Item[]).flatMap((i) => (i.urls ?? []).map((u) => ({ id: i.id, host: hostOf(u.href), username: i.additional_information ?? '' })))
    } else if (id === 'bw') {
      if (!this.session) throw new Error('Bitwarden is locked. Unlock it in the settings under Passwords.')
      type Item = { id: string; login?: { username?: string; uris?: { uri: string }[] } }
      entries = (JSON.parse(await run('bw', ['list', 'items'], { BW_SESSION: this.session })) as Item[]).flatMap((i) => (i.login?.uris ?? []).map((u) => ({ id: i.id, host: hostOf(u.uri), username: i.login?.username ?? '' })))
    } else {
      const root = process.env.PASSWORD_STORE_DIR || path.join(homedir(), '.password-store')
      for (const f of await readdir(root, { recursive: true })) {
        if (!f.endsWith('.gpg')) continue
        const parts = f.slice(0, -4).split(path.sep), at = parts.findLastIndex((p) => /^[\w-]+(\.[\w-]+)+$/.test(p.split('@').at(-1)!))
        if (at >= 0) entries.push({ id: parts.join('/'), host: parts[at]!.split('@').at(-1)!.toLowerCase(), username: parts[at]!.includes('@') ? parts[at]!.split('@')[0]! : parts.slice(at + 1).join('/') })
      }
    }
    this.lists.set(id, { at: Date.now(), entries })
    return entries
  }

  async logins(origin: string): Promise<SavedLogin[]> {
    const host = new URL(origin).hostname, out: SavedLogin[] = []
    if (!origin.startsWith('https:') && host !== 'localhost') return out
    for (const id of this.wanted()) {
      try {
        for (const e of await this.entries(id)) if (fits(e.host, host) && !out.some((x) => x.id === `${id}:${e.id}`)) { out.push({ id: `${id}:${e.id}`, origin, username: `${e.username || e.id} (${NAMES[id]})`, at: 0 }); this.given.set(`${id}:${e.id}`, origin) }
        this.problems.delete(id)
      } catch (e) { this.problems.set(id, (e as Error).message); this.lists.set(id, { at: Date.now() - 9 * 60_000, entries: [] }) }
    }
    return out
  }
  /** The secret itself, only for one that was offered for a page. */
  async password(key: string): Promise<{ origin: string; username: string; password: string }> {
    const origin = this.given.get(key), id = key.split(':')[0] as Id, item = key.slice(id.length + 1)
    if (!origin || !(id in NAMES) || item.startsWith('-')) throw new Error('That password is no longer there.')
    if (id === 'op') {
      const fields = JSON.parse(await run('op', ['item', 'get', item, '--reveal', '--format', 'json', '--fields', 'label=username,label=password'])) as { label?: string; id?: string; value?: string }[]
      const of = (n: string) => fields.find((f) => f.id === n || f.label === n)?.value ?? ''
      return { origin, username: of('username'), password: of('password') }
    }
    if (id === 'bw') {
      const { login } = JSON.parse(await run('bw', ['get', 'item', item], { BW_SESSION: this.session ?? '' })) as { login: { username?: string; password?: string } }
      return { origin, username: login.username ?? '', password: login.password ?? '' }
    }
    const [password = '', ...rest] = (await run('pass', ['show', item])).split('\n')
    const said = rest.map((l) => /^(?:user(?:name)?|login|email):\s*(.+)$/i.exec(l)?.[1]).find(Boolean)
    return { origin, password, username: said ?? this.lists.get('pass')?.entries.find((e) => e.id === item)?.username ?? '' }
  }
}
