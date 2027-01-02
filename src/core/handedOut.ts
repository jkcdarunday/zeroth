import { randomBytes } from 'node:crypto'
import type { PageHosts } from '../shared/types'

/** What a page written by an agent may do: run scripts, but have no origin of its own and no network. `library` is where it gets its charts. */
export function pagePolicy(library: string, hosts?: PageHosts): string {
  const list = (h: string[] | undefined) => (h ?? []).join(' ')
  return `sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' ${library} ${list(hosts?.resource)}; style-src 'unsafe-inline' ${list(hosts?.resource)}; img-src data: blob: ${list(hosts?.resource)}; font-src data: ${list(hosts?.resource)}; media-src data: blob: ${list(hosts?.resource)}; connect-src ${list(hosts?.connect) || "'none'"}; frame-src ${list(hosts?.frame) || "'none'"}; form-action 'none'`
}

interface Thing { data: Buffer; /** Its name, for what is saved. Pages to show have none. */ name?: string }
/** Pages and files that a paired device gave here, to get them back from an address of their own. Kept in memory, and only the latest. */
export class HandedOut {
  private things = new Map<string, Thing>()
  constructor(private most = 30, private bytes = 120_000_000) {}
  put(t: Thing): string {
    const id = randomBytes(24).toString('base64url')
    this.things.set(id, t)
    for (let size = [...this.things.values()].reduce((n, x) => n + x.data.length, 0); this.things.size > 1 && (this.things.size > this.most || size > this.bytes);) {
      const [first, old] = this.things.entries().next().value!
      this.things.delete(first); size -= old.data.length
    }
    return id
  }
  get = (id: string) => this.things.get(id)
  clear() { this.things.clear() }
}
