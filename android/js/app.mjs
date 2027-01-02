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
  for (const c of computers) listen(c, port, keyPair)
}
function listen({ key, host }, port, keyPair) {
  // Only what this app holds itself is open: another app on that port would be given the cookie.
  if (open.has(key)) { if (open.get(key).held) tell({ open: key }); return }
  const s = relay({ net, dht, computer: Buffer.from(key, 'hex'), keyPair, tell: (x) => tell({ ...x, of: key }), awake: () => awake })
  open.set(key, s)
  s.on('listening', () => { s.held = true; tell({ open: key }) })
  s.on('error', (e) => {
    if (s.held || open.get(key) !== s) return
    tell({ problem: e.message, of: key })
    setTimeout(() => { if (open.get(key) === s) { open.delete(key); listen({ key, host }, port, keyPair) } }, 3000)
  })
  s.listen(port, host)
}
ipc.on('data', (b) => {
  rest += b.toString()
  const lines = rest.split('\n'); rest = lines.pop()
  for (const l of lines) try { const o = JSON.parse(l); if (o.moved) for (const s of open.values()) s.moved(); else serve(o) } catch (e) { tell({ problem: e.message }) }
})
// One after the other: a resume during a suspend would be forgotten.
let turn = Promise.resolve()
Bare.on('suspend', () => { if (!wake) awake = new Promise((r) => { wake = r }); turn = turn.then(() => dht?.suspend()).catch(() => {}) })
Bare.on('resume', () => { const go = wake; wake = undefined; turn = turn.then(() => dht?.resume()).catch((e) => tell({ problem: e.message })).then(() => go?.()) })
Bare.on('uncaughtException', (e) => tell({ problem: String(e?.stack ?? e) })); Bare.on('unhandledRejection', (e) => tell({ problem: String(e?.stack ?? e) }))
tell({ ready: true })
