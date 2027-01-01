import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Duplex } from 'node:stream'

/** What is used of a connection of HyperDHT. Encrypted, and the other side has proved its key. */
interface Link { remotePublicKey: Buffer; write(b: Buffer): boolean; end(): void; destroy(e?: Error): void; pause(): void; resume(): void; setKeepAlive(ms: number): void; on(what: string, fn: (x: any) => void): void }

/** Node's web server wants a stream of its own kind. */
function asNode(link: Link): Duplex {
  let wrote: (() => void) | undefined
  const go = () => { const w = wrote; wrote = undefined; w?.() }
  const d = new Duplex({
    read() { link.resume() },
    write(b: Buffer, _, done) { if (link.write(b)) done(); else wrote = done },
    final(done) { link.end(); done() },
    destroy(e, done) { link.destroy(); go(); done(e) },
  })
  link.on('data', (b: Buffer) => { if (!d.push(b)) link.pause() })
  link.on('end', () => d.push(null)); link.on('drain', go)
  link.on('error', () => d.destroy()); link.on('close', () => d.destroy())
  d.on('error', () => {})
  return d
}

export interface AnywhereOptions {
  /** Where the key of this computer is kept. Who has it can pass for this computer. */
  file: string
  /** Whether a key may connect at all. */
  allowed(peer: string): boolean
  take(stream: Duplex, peer: string): void
  /** Other meeting points than the public ones, for tests. */
  bootstrap?: unknown[]
}

/** Lets paired phones reach this computer through most routers, by its key instead of an address. */
export class Anywhere {
  private dht?: { destroy(): Promise<void> }
  private links = new Map<Link, string>()
  key?: string
  constructor(private o: AnywhereOptions) {}

  private async seed(): Promise<Buffer> {
    const old = await readFile(this.o.file).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e })
    if (old?.length === 32) return old
    const made = randomBytes(32)
    await mkdir(path.dirname(this.o.file), { recursive: true }); await writeFile(this.o.file, made, { mode: 0o600 })
    return made
  }

  async start() {
    if (this.dht) return
    // Has native parts, so it is loaded only where this is switched on.
    const { default: DHT } = await import('hyperdht'), pair = DHT.keyPair(await this.seed()), dht = new DHT(this.o.bootstrap ? { bootstrap: this.o.bootstrap } : {})
    this.dht = dht
    const server = dht.createServer({ firewall: (key: Buffer) => !this.o.allowed(key.toString('hex')) }, (link: Link) => {
      const peer = link.remotePublicKey.toString('hex')
      if (!this.o.allowed(peer)) return link.destroy()
      this.links.set(link, peer); link.on('close', () => this.links.delete(link)); link.setKeepAlive(20_000)
      this.o.take(asNode(link), peer)
    })
    try { await server.listen(pair) } catch (e) { await this.stop(); throw e }
    this.key = pair.publicKey.toString('hex')
  }

  /** Ends the connections of those that may no longer connect. */
  check() { for (const [link, peer] of this.links) if (!this.o.allowed(peer)) link.destroy() }
  async stop() { const d = this.dht; this.dht = this.key = undefined; this.links.clear(); await d?.destroy() }
}
