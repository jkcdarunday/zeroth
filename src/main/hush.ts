import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
interface Stream { index: number; volume: Record<string, { value: number }>; properties?: Record<string, string> }

/** Turns what other programs play down while the user speaks, and back up afterwards. Needs PulseAudio or PipeWire. */
export class Hush {
  private before = new Map<number, number[]>()
  private queue: Promise<void> = Promise.resolve()
  constructor(private own: (pid: number) => boolean) {}

  set(quiet: boolean): Promise<void> {
    return (this.queue = this.queue.then(() => (quiet ? this.down() : this.up())).catch(() => {}))
  }
  private async down() {
    if (this.before.size || process.platform !== 'linux') return
    const list = JSON.parse((await run('pactl', ['-f', 'json', 'list', 'sink-inputs'], { timeout: 3000 })).stdout) as Stream[]
    for (const s of list) {
      if (this.own(Number(s.properties?.['application.process.id']))) continue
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
