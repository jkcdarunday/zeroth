import type { InstalledInfo } from '../shared/types'

/** Reads files as they are. Electron's own `fs` answers from the archive it opened at the start, which is the old one. */
type Fs = Pick<typeof import('node:fs').promises, 'open' | 'stat'>

/** The version in an archive of the app. Its head is a list of files, with their places counted from the end of that head. */
export async function versionIn(file: string, fs: Fs): Promise<string | undefined> {
  const f = await fs.open(file, 'r')
  try {
    const read = async (at: number, length: number) => { const { buffer, bytesRead } = await f.read(Buffer.alloc(length), 0, length, at); if (bytesRead < length) throw new Error('The archive ends too early.'); return buffer }
    const head = await read(0, 16), size = head.readUInt32LE(12)
    if (head.readUInt32LE(0) !== 4 || size > 50e6) return undefined
    const entry = JSON.parse((await read(16, size)).toString('utf8')).files?.['package.json']
    return entry && String(JSON.parse((await read(8 + head.readUInt32LE(4) + Number(entry.offset), entry.size)).toString('utf8')).version)
  } finally { await f.close() }
}

interface Deps {
  /** The archive this copy was started from. */
  file: string; version: string; fs: Fs
  found(): void
  /** Threads at work, and programs that run in terminals. */
  working(): { threads: number; names?: string[]; programs: number }
  /** Nobody is in the middle of something in the window. */
  unwatched(): boolean
  restart(): void
}

/**
 * Notices that the system has put another version in the place of this one. The running copy goes on as it was,
 * since it holds its archive open, but it would stay the old version until somebody quits it.
 */
export class Installed {
  private seen?: string
  private read?: string
  private version?: string
  private waiting = false
  private quiet = 0
  constructor(private d: Deps) {}

  /** Starts with what is there now. */
  async start(every = 15_000) {
    this.read = this.seen = await this.mark()
    setInterval(() => void this.look(), every).unref()
    setInterval(() => this.rest(), 3000).unref()
  }
  private mark = () => this.d.fs.stat(this.d.file).then((s) => `${s.ino} ${s.mtimeMs} ${s.size}`, () => undefined)

  async look() {
    const now = await this.mark(), same = now === this.seen
    this.seen = now
    // Only once it stays as it is: an installation may still be writing.
    if (!same || !now || now === this.read) return
    const version = await versionIn(this.d.file, this.d.fs).catch(() => undefined)
    if (!version) return
    this.read = now
    const next = version === this.d.version ? undefined : version
    if (next === this.version) return
    this.version = next
    this.d.found()
  }
  info = (): InstalledInfo => ({ version: this.version, waiting: this.waiting, ...this.d.working() })

  restart(when: 'now' | 'idle' | 'never') {
    if (when === 'now') return this.d.restart()
    this.waiting = when === 'idle'
    this.quiet = 0
    this.d.found()
  }
  /** Between two messages of a queue there is a moment without work, so one look is not enough. */
  rest() {
    if (!this.waiting) return
    this.quiet = this.d.working().threads || !this.d.unwatched() ? 0 : this.quiet + 1
    if (this.quiet < 3) return
    this.waiting = false
    this.d.restart()
  }
}
