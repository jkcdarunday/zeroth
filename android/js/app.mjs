/* global Bare, BareKit */
import net from 'bare-tcp'
import DHT from 'hyperdht'
import relay from './relay.mjs'

// Java and this talk in lines of JSON.
const ipc = BareKit.IPC, tell = (x) => ipc.write(JSON.stringify(x) + '\n')
/** `awake` is over once the network may be used. Requests wait for it while the app is out of sight. */
let dht, rest = '', awake = Promise.resolve(), wake
/** Computers by key. Each has an address of its own on this phone, so that none sees the cookies of another. */
const open = new Map()

/** Opens what is missing and closes what is gone. `computers` are `{key, host}`. */
function serve({ seed, port, computers }) {
  dht ??= new DHT()
  const keyPair = DHT.keyPair(Buffer.from(seed, 'hex'))
  for (const [key, s] of open) if (!computers.some((c) => c.key === key)) { s.stop(); open.delete(key) }
  for (const { key, host } of computers) {
    if (open.has(key)) { tell({ open: key }); continue }
    const s = relay({ net, dht, computer: Buffer.from(key, 'hex'), keyPair, tell: (x) => tell({ ...x, of: key }), awake: () => awake })
    open.set(key, s)
    s.on('listening', () => tell({ open: key })); s.on('error', (e) => tell({ problem: e.message, of: key }))
    s.listen(port, host)
  }
}
ipc.on('data', (b) => {
  rest += b.toString()
  const lines = rest.split('\n'); rest = lines.pop()
  for (const l of lines) try { serve(JSON.parse(l)) } catch (e) { tell({ problem: e.message }) }
})
Bare.on('suspend', () => { if (!wake) awake = new Promise((r) => { wake = r }); dht?.suspend().catch(() => {}) })
Bare.on('resume', async () => { await dht?.resume().catch((e) => tell({ problem: e.message })); wake?.(); wake = undefined })
Bare.on('uncaughtException', (e) => tell({ problem: String(e?.stack ?? e) })); Bare.on('unhandledRejection', (e) => tell({ problem: String(e?.stack ?? e) }))
tell({ ready: true })
