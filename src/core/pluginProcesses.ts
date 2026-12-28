import { type ChildProcess, spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import type { ProcessInfo } from '../shared/types'
import { serverEnv } from './mcp'
import { type Plugin, type PluginProcess, dataOf } from './packs'
import { killTree } from './tools/sandbox'

interface Entry { key: string; plugin: string; name: string; child?: ChildProcess; log: string; starts: number[]; timer?: ReturnType<typeof setTimeout>; code?: number | null }

/** Programs that plugins keep running while they are switched on, with the rights of the user. */
export class PluginProcesses {
  private live = new Map<string, Entry>()

  /** Starts and stops them so that those of the given plugins run. */
  sync(plugins: Plugin[]) {
    const wanted = new Map<string, { plugin: Plugin; process: PluginProcess; key: string }>(plugins.flatMap((p) => (p.pack?.processes ?? []).map((x) => [`${p.id}/${x.name}`, { plugin: p, process: x, key: `${p.hash} ${x.command}` }] as const)))
    for (const [id, e] of this.live) if (wanted.get(id)?.key !== e.key) this.end(id)
    for (const [id, w] of wanted) if (!this.live.has(id)) {
      const e: Entry = { key: w.key, plugin: w.plugin.id, name: w.process.name, log: '', starts: [] }
      this.live.set(id, e)
      void this.start(id, e, w.plugin.dir, w.process.command, w.process.env)
    }
  }
  private async start(id: string, e: Entry, dir: string, command: string, env?: Record<string, string>) {
    const data = dataOf(dir)
    await mkdir(data, { recursive: true })
    if (this.live.get(id) !== e) return
    e.starts = [...e.starts.filter((t) => Date.now() - t < 10 * 60_000), Date.now()]
    const child = spawn(command, { shell: true, cwd: dir, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: { ...serverEnv({ name: id, enabled: true, type: 'stdio', env }), CLAUDE_PLUGIN_ROOT: dir, CODEX_PLUGIN_ROOT: dir, PLUGIN_ROOT: dir, CLAUDE_PLUGIN_DATA: data, PLUGIN_DATA: data } })
    e.child = child
    e.code = undefined
    const hear = (d: Buffer) => { e.log = (e.log + d.toString()).slice(-20_000) }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    let over = false
    const end = (code: number | null, why?: string) => {
      if (over) return
      over = true
      if (why) e.log += `${why}\n`
      e.child = undefined
      e.code = code
      // Started again a little later each time, and left alone when it keeps ending.
      if (this.live.get(id) === e && code !== 0 && e.starts.length < 6) { e.timer = setTimeout(() => void this.start(id, e, dir, command, env), 2 ** e.starts.length * 1000); e.timer.unref() }
    }
    child.on('error', (x) => end(1, x.message)).on('exit', (code) => end(code))
  }
  private end(id: string) {
    const e = this.live.get(id)
    this.live.delete(id)
    clearTimeout(e?.timer)
    if (e?.child?.pid) killTree(e.child.pid, 'SIGTERM')
  }
  list = (plugin: string): ProcessInfo[] => [...this.live.values()].filter((e) => e.plugin === plugin).map((e) => ({ name: e.name, running: !!e.child, code: e.code ?? undefined, log: e.log.slice(-4000) }))
  close() { for (const id of [...this.live.keys()]) this.end(id) }
}
