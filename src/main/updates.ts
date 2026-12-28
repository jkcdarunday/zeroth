import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ID } from '../shared/brand'
import type { UpdateInfo } from '../shared/types'

type Kind = 'appimage' | 'deb' | 'rpm' | 'pacman' | 'exe' | 'zip'
/** What scripts/manifests.mjs writes as latest.json next to the packages. */
interface Latest { version: string; notes?: string; files: Record<string, { name: string; sha256: string; size: number }> }

export const newer = (a: string, b: string) => { const n = (v: string) => v.split(/[.-]/).map(Number), x = n(a), y = n(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false }
/** The kind of package this copy was most likely installed from. */
export const packageKind = (platform = process.platform, env = process.env, has = existsSync): Kind =>
  platform === 'win32' ? 'exe' : platform === 'darwin' ? 'zip' : env.APPIMAGE ? 'appimage' : has('/etc/arch-release') ? 'pacman' : has('/etc/debian_version') ? 'deb' : has('/etc/redhat-release') || has('/etc/SUSE-brand') ? 'rpm' : 'appimage'

/** The command that updates this copy, when the system knows our repository and does that with everything else. `root` is for tests. */
export function updatedBy(program = process.execPath, env = process.env, root = '/'): string | undefined {
  // An AppImage and a copy unpacked by hand stay as they are, whatever is installed next to them.
  if (process.platform !== 'linux' || env.APPIMAGE || !program.startsWith('/opt/')) return undefined
  const read = (f: string) => { try { return readFileSync(path.join(root, f), 'utf8') } catch { return '' } }
  const all = (dir: string) => { try { return readdirSync(path.join(root, dir)).map((f) => read(path.join(dir, f))).join('\n') } catch { return '' } }
  const section = new RegExp(`^\\s*\\[${ID}\\]`, 'm')
  if (section.test(read('etc/pacman.conf'))) return 'sudo pacman -Syu'
  if (new RegExp(`^[^#\\n]*/${ID}/releases/download/packages`, 'm').test(all('etc/apt/sources.list.d'))) return `sudo apt update && sudo apt install ${ID}`
  if (section.test(all('etc/yum.repos.d'))) return `sudo dnf upgrade ${ID}`
}

/** Looks for a newer version at an address the user gave. It downloads and checks, and never installs by itself. */
export class Updates {
  private latest?: Latest
  constructor(private o: { version: string; folder: string; url(): string; found(info: UpdateInfo): void }) {}

  private base() {
    const url = this.o.url().trim().replace(/\/+$/, '')
    if (!url) throw new Error('Give the address where new versions are published first.')
    // What comes from there gets installed, so nobody on the way may change it.
    if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(`${url}/`)) throw new Error('The address must begin with https://')
    return url
  }
  private mine = () => this.latest?.files[`${process.platform}-${process.arch}-${packageKind()}`]

  async check(): Promise<UpdateInfo> {
    const res = await fetch(`${this.base()}/latest.json`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    if (!res.ok) throw new Error(`Nothing was found there: ${res.status} for latest.json.`)
    const l = (await res.json()) as Latest
    if (typeof l?.version !== 'string' || !/^\d+\.\d+\.\d+/.test(l.version) || typeof l.files !== 'object') throw new Error('The answer from there is not a list of versions.')
    this.latest = l
    const file = this.mine(), is = newer(l.version, this.o.version)
    return { current: this.o.version, version: is ? l.version : undefined, notes: is ? String(l.notes ?? '').slice(0, 20_000) : undefined, size: is ? file?.size : undefined, available: is && !!file }
  }
  /** Once a day, and only when an address is set and the system does not see to it. */
  start() {
    const look = () => { if (this.o.url().trim() && !updatedBy()) void this.check().then((i) => { if (i.version && i.version !== this.told) { this.told = i.version; this.o.found(i) } }, () => {}) }
    setTimeout(look, 60_000).unref()
    setInterval(look, 86_400_000).unref()
  }
  private told?: string

  /** Gives the path of the checked file. */
  async download(progress: (done: number) => void): Promise<string> {
    if (!this.latest) await this.check()
    const file = this.mine()
    if (!file || !newer(this.latest!.version, this.o.version)) throw new Error('There is no newer package for this computer.')
    if (path.basename(file.name) !== file.name || !/^[\w.-]+$/.test(file.name)) throw new Error('The list names a file in a way that is not allowed.')
    await rm(this.o.folder, { recursive: true, force: true })
    await mkdir(this.o.folder, { recursive: true, mode: 0o700 })
    const res = await fetch(`${this.base()}/${file.name}`)
    if (!res.ok || !res.body) throw new Error(`The package could not be downloaded: ${res.status}.`)
    const to = path.join(this.o.folder, file.name), part = `${to}.part`
    let done = 0, said = 0
    await pipeline(Readable.fromWeb(res.body as never), new Transform({ transform(d: Buffer, _, next) { done += d.length; if (done > file.size) return next(new Error('The package is larger than announced.')); if (done - said > 2e6) { said = done; progress(done) } next(null, d) } }), createWriteStream(part, { mode: 0o700 }))
    const hash = createHash('sha256')
    await pipeline(createReadStream(part), hash)
    if (hash.digest('hex') !== file.sha256) { await rm(part, { force: true }); throw new Error('The package is not the one that was announced, so it was deleted.') }
    await rename(part, to)
    return to
  }
}
