/**
 * Passes what the web view asks of a port on this phone on to the computer, each connection through a stream of its own.
 * `net` is that of Bare or of Node, so that tests can run it without a phone. `awake` holds connections back while the network sleeps.
 */
export default function relay({ net, dht, computer, keyPair, tell, awake = () => undefined }) {
  let up = 0
  return net.createServer(async (near) => {
    let far, open = false, over = false
    const close = () => { if (over) return; over = true; if (open && !--up) tell({ state: 'off' }); near.destroy(); far?.destroy() }
    near.on('error', close); near.on('close', close)
    await awake()
    if (over) return
    far = dht.connect(computer, { keyPair, reusableSocket: true })
    far.setKeepAlive(20000)
    far.on('open', () => { open = true; if (!over && !up++) tell({ state: 'on' }) })
    far.on('error', (e) => { if (!over && !up) tell({ state: 'off', why: e.code || e.message }); close() }); far.on('close', close)
    far.on('data', (b) => { if (!near.write(b)) far.pause() }); near.on('drain', () => far.resume())
    near.on('data', (b) => { if (!far.write(b)) near.pause() }); far.on('drain', () => near.resume())
    far.on('end', () => near.end()); near.on('end', () => far.end())
  })
}
