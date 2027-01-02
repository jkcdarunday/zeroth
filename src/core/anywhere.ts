import { Duplex } from 'node:stream'
import { type Line, type Link, Mux } from '../../android/js/mux.mjs'
import { lastingSeed } from './relay'

/** A connection of HyperDHT. Encrypted, and the other side has proved its key. */
interface Peer extends Link { remotePublicKey: Buffer; setKeepAlive(ms: number): void }

/** Node's web server wants a stream of its own kind. */
function asNode(line: Line): Duplex {
  let wrote: (() => void) | undefined, held = 0
  const go = () => { const w = wrote; wrote = undefined; w?.() }
  const d = new Duplex({
    read() { if (held) { line.used(held); held = 0 } },
    write(b: Buffer, _, done) { if (line.write(b)) done(); else wrote = done },
    final(done) { line.end(); done() },
    destroy(e, done) { line.close(); go(); done(e) },
  })
  line.on = { data: (b) => { if (d.push(Buffer.from(b))) line.used(b.length); else held += b.length }, end: () => d.push(null), drain: go, close: () => d.destroy() }
  d.on('error', () => {})
  return d
}

export interface AnywhereOptions {
  /** Where the key of this computer is kept. Who has it can pass for this computer. */
  file: string
  /** Whether a key may connect at all. */
  allowed(peer: string): boolean
  take(stream: Duplex, peer: string): void
  /** Key of a relay that helps where no direct way opens. */
  relay?(): string
  /** Other meeting points than the public ones, for tests. */
  bootstrap?: unknown[]
}

/** Lets paired phones reach this computer through most routers, by its key instead of an address. */
export class Anywhere {
  private dht?: { destroy(): Promise<void> }
  private links = new Map<Peer, string>()
  key?: string
  /** Over once this computer can be found, or why it cannot. */
  ready: Promise<void> = Promise.resolve()
  /** Counts starts and stops, so that one which was overtaken does nothing more. */
  private turn = 0
  constructor(private o: AnywhereOptions) {}

  async start() {
    if (this.dht) return
    const turn = ++this.turn
    // Has native parts, so it is loaded only where this is switched on.
    const { default: DHT } = await import('hyperdht'), pair = DHT.keyPair(await lastingSeed(this.o.file))
    if (turn !== this.turn) return
    const dht = new DHT(this.o.bootstrap ? { bootstrap: this.o.bootstrap } : {})
    this.dht = dht
    const server = dht.createServer({ relayThrough: () => { const r = this.o.relay?.(); return r ? Buffer.from(r, 'hex') : null }, firewall: (key: Buffer) => !this.o.allowed(key.toString('hex')) }, (link: Peer) => {
      const peer = link.remotePublicKey.toString('hex')
      if (!this.o.allowed(peer)) return link.destroy()
      this.links.set(link, peer); link.on('close', () => this.links.delete(link)); link.setKeepAlive(20_000)
      new Mux(link, { take: (line) => this.o.take(asNode(line), peer) })
    })
    this.key = pair.publicKey.toString('hex')
    // Becoming known takes seconds, and without a network much longer. Nothing waits for that.
    this.ready = server.listen(pair).catch(async (e: Error) => { if (turn !== this.turn) return; await this.stop(); throw e })
    this.ready.catch(() => {})
  }

  /** Ends the connections of those that may no longer connect. */
  check() { for (const [link, peer] of this.links) if (!this.o.allowed(peer)) link.destroy() }
  async stop() { this.turn++; const d = this.dht; this.dht = this.key = undefined; this.links.clear(); await d?.destroy() }
}
