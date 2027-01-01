import { execFile, execFileSync } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { helperProgram } from './desktopHelper'

const run = promisify(execFile)
interface Stream { index: number; volume: Record<string, { value: number }>; properties?: Record<string, string> }

/** Turns what other programs play down while the user speaks, and back up afterwards. On Linux this needs PulseAudio or PipeWire. */
export class Hush {
  private before = new Map<number, number[]>()
  private queue: Promise<void> = Promise.resolve()
  /** Windows lets its helper do it, which remembers how loud each program was. */
  private windows?: ReturnType<typeof helperProgram>
  /** A Mac has one volume for everything. */
  private mac?: number
  constructor(private own: () => number[]) {}

  /** Puts everything back before Zeroth ends. The helper for Windows does that by itself. */
  end() {
    const now = (program: string, args: string[]) => { try { execFileSync(program, args, { timeout: 2000, stdio: 'ignore' }) } catch { /* it has ended, or there is no sound any more */ } }
    if (this.mac !== undefined) now('osascript', ['-e', `set volume output volume ${this.mac}`])
    for (const [index, volumes] of this.before) now('pactl', ['set-sink-input-volume', String(index), ...volumes.map(String)])
  }
  set(quiet: boolean, spoken = false): Promise<void> {
    return (this.queue = this.queue.then(() => (process.platform === 'win32' ? this.onWindows(quiet) : process.platform === 'darwin' ? this.onMac(quiet, spoken) : quiet ? this.down() : this.up())).catch(() => {}))
  }
  private async onWindows(quiet: boolean) {
    if (!quiet && !this.windows) return
    this.windows ??= helperProgram(path.join(process.resourcesPath, 'desktop-windows.exe'))
    await this.windows(quiet ? `hush ${this.own().slice(0, 60).join(' ')}` : 'loud')
  }
  private async onMac(quiet: boolean, spoken: boolean) {
    const script = async (s: string) => (await run('osascript', ['-e', s], { timeout: 3000 })).stdout.trim()
    if (quiet && !spoken && this.mac === undefined) {
      const now = Number(await script('output volume of (get volume settings)'))
      if (!(now > 0)) return
      this.mac = now
      await script(`set volume output volume ${Math.round(now / 4)}`)
    } else if (!quiet && this.mac !== undefined) { const was = this.mac; this.mac = undefined; await script(`set volume output volume ${was}`) }
  }
  private async down() {
    if (this.before.size) return
    const list = JSON.parse((await run('pactl', ['-f', 'json', 'list', 'sink-inputs'], { timeout: 3000 })).stdout) as Stream[]
    for (const s of list) {
      if (this.own().includes(Number(s.properties?.['application.process.id']))) continue
      const volumes = Object.values(s.volume).map((v) => v.value)
      this.before.set(s.index, volumes)
      await this.volume(s.index, volumes.map((v) => Math.round(v * 0.25)))
    }
  }
  private async up() {
    const all = [...this.before]
    this.before.clear()
    // One that ended in the meantime is not there any more.
    for (const [index, volumes] of all) await this.volume(index, volumes).catch(() => {})
  }
  private volume = (index: number, volumes: number[]) => run('pactl', ['set-sink-input-volume', String(index), ...volumes.map(String)], { timeout: 3000 })
}
