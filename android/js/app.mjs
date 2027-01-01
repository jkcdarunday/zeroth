/* global Bare, BareKit */
import net from 'bare-tcp'
import DHT from 'hyperdht'
import relay from './relay.mjs'

// Java and this talk in lines of JSON.
const ipc = BareKit.IPC, tell = (x) => ipc.write(JSON.stringify(x) + '\n')
/** Over once the network may be used. Requests wait for it while the app is out of sight. */
let dht, server, rest = '', awake = Promise.resolve(), wake

async function start({ computer, seed, port }) {
  server?.close(); await dht?.destroy()
  dht = new DHT()
  const keyPair = DHT.keyPair(seed ? Buffer.from(seed, 'hex') : undefined), links = relay({ net, dht, computer: Buffer.from(computer, 'hex'), keyPair, tell, awake: () => awake })
  server = links
  links.on('listening', () => tell({ port: links.address().port }))
  // The same port each time, since what the page remembers belongs to its address.
  links.on('error', (e) => { if (e.code === 'EADDRINUSE') links.listen(0, '127.0.0.1'); else tell({ state: 'off', why: e.message }) })
  links.listen(port, '127.0.0.1')
}
ipc.on('data', (b) => {
  rest += b.toString()
  const lines = rest.split('\n'); rest = lines.pop()
  for (const l of lines) start(JSON.parse(l)).catch((e) => tell({ state: 'off', why: e.message }))
})
Bare.on('suspend', () => { if (!wake) awake = new Promise((r) => { wake = r }); dht?.suspend().catch(() => {}) })
Bare.on('resume', async () => { await dht?.resume().catch((e) => tell({ why: e.message })); wake?.(); wake = undefined })
Bare.on('uncaughtException', (e) => tell({ state: 'off', why: String(e?.stack ?? e) })); Bare.on('unhandledRejection', (e) => tell({ state: 'off', why: String(e?.stack ?? e) }))
tell({ ready: true })
