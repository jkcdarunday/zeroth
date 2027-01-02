import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** A key of 32 random bytes that stays the same once it was made. */
export async function lastingSeed(file: string): Promise<Buffer> {
  const old = await readFile(file).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e })
  if (old?.length === 32) return old
  const made = randomBytes(32)
  await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, made, { mode: 0o600 })
  return made
}

/** Passes on what phones and computers send each other when no direct way opens. It cannot read any of it. Runs on a computer with a public address. */
export async function startRelay(o: { file: string; port?: number; bootstrap?: unknown[]; onPair?(): void }): Promise<{ key: string; stop(): Promise<void> }> {
  const { default: DHT } = await import('hyperdht'), { default: relay } = await import('blind-relay')
  const dht = new DHT({ ...(o.port && { port: o.port, anyPort: false }), ...(o.bootstrap && { bootstrap: o.bootstrap }) }), pair = DHT.keyPair(await lastingSeed(o.file))
  const both = new relay.Server({ createStream: (x) => dht.createRawStream({ ...x, framed: true }) })
  const server = dht.createServer({}, (link) => {
    link.setKeepAlive(5000); link.on('error', () => {})
    const session = both.accept(link, { id: link.remotePublicKey })
    session.on('error', () => {}); session.on('pair', () => o.onPair?.())
  })
  await server.listen(pair)
  return { key: pair.publicKey.toString('hex'), stop: () => dht.destroy() }
}
