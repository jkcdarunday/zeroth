import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { NetProxy } from './netProxy'

export interface NetWishes { hosts: string[]; ports: number[]; /** Asks the user about a host that is on no list. */ ask?(host: string): Promise<boolean> }

/** One way out per thread, since each has its own hosts and its own user to ask. */
export class Nets {
  private open_ = new Map<string, NetProxy>()
  readonly usable = process.platform === 'linux' && (process.env.PATH ?? '').split(':').some((d) => d && existsSync(path.join(d, 'socat')))
  constructor(private dir: string) {}

  /** Path of the socket, or nothing where commands cannot be connected to one. */
  async open(threadId: string, wishes: NetWishes): Promise<string | undefined> {
    if (!this.usable) return undefined
    const socket = path.join(this.dir, `${threadId.slice(0, 8)}.sock`)
    let proxy = this.open_.get(threadId)
    if (!proxy) {
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      proxy = new NetProxy(socket)
      this.open_.set(threadId, proxy)
      await proxy.start()
    }
    Object.assign(proxy, { hosts: wishes.hosts, ports: [80, 443, ...wishes.ports], ask: wishes.ask })
    return socket
  }
  async close(threadId?: string) {
    for (const [id, p] of [...this.open_]) if (!threadId || id === threadId) { this.open_.delete(id); await p.stop() }
    if (!threadId) await rm(this.dir, { recursive: true, force: true })
  }
}
