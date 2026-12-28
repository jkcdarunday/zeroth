import { lookup } from 'node:dns/promises'
import { rm } from 'node:fs/promises'
import { type IncomingMessage, type Server, createServer, request } from 'node:http'
import { BlockList, type Server as NetServer, type Socket, connect, createServer as listen, isIP } from 'node:net'
import type { Duplex } from 'node:stream'
import { hostMatches } from './hosts'

const local = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const) local.addSubnet(net, bits)
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) local.addSubnet(net, bits, 'ipv6')
export const isLocalAddress = (ip: string) => { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1] ?? ip; return local.check(v4, isIP(v4) === 6 ? 'ipv6' : 'ipv4') }

type Resolve = (host: string) => Promise<string>
const resolveHost: Resolve = async (host) => (await lookup(host)).address

/**
 * The only way out for sandboxed commands: a proxy on a Unix socket that connects to hosts the user
 * allowed, on the ports of the web. A public name that points into the local network is refused.
 */
export class NetProxy {
  /** A leading ! closes a host that another entry would open. */
  hosts: string[] = []
  ask?: (host: string) => Promise<boolean>
  private asked = new Map<string, Promise<boolean>>()
  private server?: Server
  private door?: NetServer
  private open = new Set<Duplex>()
  constructor(private socket: string, private resolve: Resolve = resolveHost, public ports = [80, 443]) {}

  async start() {
    if (this.server) return
    await rm(this.socket, { force: true })
    const server = createServer((req, res) => {
      void (async () => {
        const url = new URL(req.url ?? '')
        if (url.protocol !== 'http:') throw new Error('Only http addresses can be requested this way.')
        const at = await this.check(url.hostname, Number(url.port || 80))
        const { 'proxy-connection': _, 'proxy-authorization': __, ...headers } = req.headers
        const out = request({ host: at.address, port: at.port, method: req.method, path: url.pathname + url.search, headers: { ...headers, host: url.host } }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res) })
        out.on('error', () => res.destroy())
        req.pipe(out)
      })().catch((e: Error) => { res.writeHead(403, { 'content-type': 'text/plain' }).end(`${e.message}\n`) })
    })
    server.on('connect', (req: IncomingMessage, client: Duplex, head: Buffer) => {
      this.open.add(client)
      client.on('close', () => this.open.delete(client)).on('error', () => {})
      void (async () => {
        const url = new URL(`http://${req.url}`)
        const at = await this.check(url.hostname, Number(url.port || 80))
        const out: Socket = connect(at.port, at.address, () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); out.write(head); out.pipe(client); client.pipe(out) })
        out.on('error', () => client.destroy()).on('close', () => client.destroy())
        client.on('close', () => out.destroy())
      })().catch((e: Error) => client.end(`HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\n\r\n${e.message}\n`))
    })
    // Programs that do not speak http come in through the same door with SOCKS, which begins with a 5.
    const door = listen((client) => {
      this.open.add(client)
      client.on('close', () => this.open.delete(client)).on('error', () => {})
      client.once('readable', () => {
        const first = client.read(1) as Buffer | null
        if (!first) return
        client.unshift(first)
        if (first[0] === 5) void this.socks(client).catch(() => client.destroy())
        else server.emit('connection', client)
      })
    })
    await new Promise<void>((ok, no) => door.once('error', no).listen(this.socket, ok))
    this.server = server
    this.door = door
  }
  async stop() {
    const { server, door } = this
    this.server = this.door = undefined
    if (!server || !door) return
    for (const s of this.open) s.destroy()
    server.closeAllConnections()
    await new Promise((done) => door.close(done))
  }

  /** SOCKS version 5: connecting by name or address, without a password. */
  private async socks(client: Socket) {
    const take = async (n: number): Promise<Buffer> => {
      for (;;) {
        const b = client.read(n) as Buffer | null
        if (b) return b
        if (client.destroyed || client.readableEnded) throw new Error('gone')
        await new Promise<void>((r) => { const on = () => { client.off('readable', on).off('close', on); r() }; client.on('readable', on).on('close', on) })
      }
    }
    const [, methods] = await take(2)
    await take(methods!)
    client.write(Buffer.from([5, 0]))
    const [, command, , kind] = await take(4)
    const host = kind === 1 ? [...await take(4)].join('.') : kind === 4 ? (await take(16)).toString('hex').match(/.{4}/g)!.join(':') : (await take((await take(1))[0]!)).toString('latin1')
    const port = (await take(2)).readUInt16BE()
    const say = (code: number) => client.write(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]))
    if (command !== 1) { say(7); return void client.end() }
    const at = await this.check(host, port).catch(() => undefined)
    if (!at) { say(2); return void client.end() }
    const out = connect(at.port, at.address, () => { say(0); out.pipe(client); client.pipe(out) })
    out.on('error', () => client.destroy()).on('close', () => client.destroy())
    client.on('close', () => out.destroy())
  }

  /** Asks once per host; many connections often want the same one at the same time. */
  private question(host: string): Promise<boolean> {
    if (!this.ask) return Promise.resolve(false)
    let q = this.asked.get(host)
    if (!q) {
      this.asked.set(host, (q = this.ask(host).catch(() => false)))
      // A no holds for a while, so that a program that tries again does not ask again.
      void q.then(() => setTimeout(() => this.asked.delete(host), 120_000).unref())
    }
    return q
  }

  private async check(host: string, port: number) {
    const name = host.replace(/^\[|\]$/g, '')
    const closed = hostMatches(this.hosts.filter((h) => h.startsWith('!')).map((h) => h.slice(1)), name)
    if (!closed && !this.ports.includes(port)) throw new Error(`Zeroth: port ${port} is not allowed.`)
    if (closed || !(hostMatches(this.hosts, name) || (await this.question(name)))) throw new Error(`Zeroth: ${name} is not a host the user allows for commands.`)
    const address = isIP(name) ? name : await this.resolve(name)
    if (!isIP(name) && name !== 'localhost' && isLocalAddress(address)) throw new Error(`Zeroth: ${name} points into the local network.`)
    return { address, port }
  }
}
