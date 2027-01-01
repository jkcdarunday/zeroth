import { Mux } from './mux.mjs'

/**
 * Passes what the web view asks of a port on this phone on to the computer, all of it through one lasting connection.
 * `net` is that of Bare or of Node, so that tests can run it without a phone. `awake` holds requests back while the network sleeps.
 */
export default function relay({ net, dht, computer, keyPair, tell, awake = () => undefined, tries = 6 }) {
  let now, last = 0
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const dial = () => new Promise((ok, no) => {
    const link = dht.connect(computer, { keyPair })
    let open = false
    link.setKeepAlive(20000)
    link.on('error', (e) => { if (!open) no(e) }); link.on('close', () => { if (!open) no(new Error('closed')) })
    link.on('open', () => { open = true; tell({ state: 'on' }); ok(new Mux(link, { closed: (why) => { now = undefined; last = Date.now(); tell({ state: 'off', why }) } })) })
  })
  /** The connection there is, or a new one. Several that ask meanwhile wait for the same. */
  const connection = () => now ??= (async () => {
    for (let i = 0; ; i++) {
      await awake()
      // HyperDHT tries the hard routers, as of mobile networks, only once in 20 seconds. The pauses add up to that.
      if (i || Date.now() - last < 500) await wait(Math.min(500 * 2 ** i, 8000))
      try { return await dial() } catch (e) { last = Date.now(); tell({ state: 'off', why: e.code || e.message }); if (i + 1 >= tries) { now = undefined; throw e } }
    }
  })()
  const server = net.createServer(async (near) => {
    let far, over = false
    const close = () => { if (over) return; over = true; near.destroy(); far?.close() }
    near.on('error', close); near.on('close', close)
    let mux
    try { mux = await connection() } catch { return close() }
    if (over) return
    far = mux.open({ data: (b) => { const n = b.length; if (near.write(b)) far.used(n); else near.once('drain', () => far.used(n)) }, end: () => near.end(), drain: () => near.resume(), close })
    near.on('data', (b) => { if (!far.write(b)) near.pause() }); near.on('end', () => far.end())
  })
  /** Ends the connection as well. */
  server.stop = () => { server.close(); tries = 0; now?.then((m) => m.destroy(), () => {}) }
  return server
}
