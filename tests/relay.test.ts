import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import DHT from 'hyperdht'
import testnet from 'hyperdht/testnet'
import { expect, it } from 'vitest'
import { Anywhere } from '../src/core/anywhere'
import { startRelay } from '../src/core/relay'

it('connects through a relay, which keeps its key', async () => {
  const points = await testnet(3), dir = mkdtempSync(path.join(tmpdir(), 'hk-relay-')), file = path.join(dir, 'relay.key')
  const first = await startRelay({ file, bootstrap: points.bootstrap }); await first.stop()
  let paired = 0
  const relay = await startRelay({ file, bootstrap: points.bootstrap, onPair: () => paired++ }); expect(relay.key).toBe(first.key)
  const computer = new Anywhere({ file: path.join(dir, 'computer.key'), bootstrap: points.bootstrap, allowed: () => true, take: () => {}, relay: () => relay.key }); await computer.start(); await computer.ready
  const phone = new DHT({ bootstrap: points.bootstrap }), link = phone.connect(Buffer.from(computer.key!, 'hex'))
  try { await new Promise((ok, no) => { link.on('open', ok); link.on('error', no) }); await expect.poll(() => paired, { timeout: 10_000 }).toBeGreaterThan(0) } finally { await phone.destroy(); await computer.stop(); await relay.stop(); await points.destroy() }
}, 30_000)
