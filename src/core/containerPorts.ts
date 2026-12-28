import { spawn } from 'node:child_process'
import { type AddressInfo, createServer, type Server, type Socket } from 'node:net'

/** Carries one connection. It ends when either side does; what the server still says after the last word of the page gets some time. */
const BRIDGE = `if command -v bash >/dev/null 2>&1; then exec bash -c '
exec 3<>"/dev/tcp/$1/$2" 4<&0 || exit 1
cat <&3 & r=$!
cat <&4 >&3 & w=$!
wait -n
if kill -0 $w 2>/dev/null; then kill $w; else (sleep 10; kill $r) >/dev/null 2>&1 & t=$!; wait $r; kill $t; fi 2>/dev/null' bash "$1" "$2"
elif command -v nc >/dev/null 2>&1; then
  exec 4<&0
  nc "$1" "$2" <&4 & p=$!
  # The small nc of Alpine does not end when the server has closed the connection (state 08, nothing left to read).
  while sleep 0.2; kill -0 $p 2>/dev/null; do
    i=$(ls -l /proc/$p/fd 2>/dev/null | sed -n 's/.*socket:.\\([0-9]*\\).*/\\1/p' | head -n 1)
    [ -z "$i" ] || cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | grep " $i " | grep -qv " 08 [0-9A-F]*:00000000 " || { sleep 0.1; kill $p 2>/dev/null; exit 0; }
  done
  wait $p
else exit 127; fi`

/** Ports that something listens on, from /proc/net/tcp and tcp6, with the address to use. */
export function listening(table: string): Map<number, string> {
  const out = new Map<number, string>()
  for (const l of table.split('\n')) {
    const m = /^\s*\d+: ([\dA-F]{8}|[\dA-F]{32}):([\dA-F]{4}) \S+ 0A /i.exec(l)
    if (!m) continue
    const [, at, hex] = m, port = parseInt(hex!, 16), six = at!.toUpperCase() === '00000000000000000000000001000000'
    if (/^0+$/.test(at!) || at!.toUpperCase() === '0100007F') out.set(port, '127.0.0.1')
    else if (six && !out.has(port)) out.set(port, '::1')
  }
  return out
}

interface Open { local: number; close(): void }
/** Servers in containers, reachable as localhost on this computer, and from this computer only. */
export class ContainerPorts {
  private open = new Map<string, Map<number, Open | Promise<Open>>>()
  private seen = new Map<string, { at: number; ports: Promise<Map<number, string>> }>()
  constructor(private deps: {
    /** The arguments to run something in the container of a folder, or nothing when it does not run. */
    argv(folder: string, script: string, args: string[]): [string, string[]] | undefined
    run(argv: [string, string[]]): Promise<string>
    /** Ports that belong to servers of the user. A container that took one could pass for that server. */
    reserved(): Set<number>
  }) {}

  /** What listens there. What was found less than `age` ms ago is good enough. */
  listening(folder: string, age = 1000): Promise<Map<number, string>> {
    const was = this.seen.get(folder)
    if (was && Date.now() - was.at < age) return was.ports
    const argv = this.deps.argv(folder, 'cat /proc/net/tcp /proc/net/tcp6 2>/dev/null; true', [])
    if (!argv) return Promise.resolve(new Map())
    const ports = this.deps.run(argv).then(listening, () => new Map<number, string>())
    this.seen.set(folder, { at: Date.now(), ports })
    return ports
  }

  /** The port on this computer that leads to one in the container, if something listens there. */
  async reach(folder: string, port: number): Promise<number | undefined> {
    const mine = this.open.get(folder) ?? new Map<number, Open | Promise<Open>>()
    const there = await mine.get(port)
    if (there) return there.local
    // Already led here.
    for (const o of await Promise.all(mine.values())) if (o.local === port) return port
    let at = (await this.listening(folder)).get(port)
    // What is remembered can be from just before the server began, and somebody else's may have the port here.
    if (!at) at = (await this.listening(folder, 100)).get(port)
    if (!at) return undefined
    this.open.set(folder, mine)
    const again = mine.get(port)
    if (again) return (await again).local
    const work = this.serve(folder, port, at)
    mine.set(port, work)
    try { const o = await work; if (mine.get(port) === work) mine.set(port, o); else o.close(); return o.local } catch (e) { mine.delete(port); throw e }
  }

  private async serve(folder: string, port: number, at: string): Promise<Open> {
    const sockets = new Set<Socket>(), servers: Server[] = []
    const drop = () => { this.open.get(folder)?.delete(port); this.seen.delete(folder); close() }
    const close = () => { for (const s of servers) s.close(); for (const s of sockets) s.destroy() }
    const carry = (socket: Socket) => {
      const argv = this.deps.argv(folder, BRIDGE, [at, String(port)])
      if (!argv) return void socket.destroy()
      sockets.add(socket)
      const child = spawn(argv[0], argv[1], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
      let said = false
      child.stdout.once('data', () => { said = true })
      socket.pipe(child.stdin); child.stdout.pipe(socket)
      child.stdin.on('error', () => {}); socket.on('error', () => {}); child.on('error', () => socket.destroy())
      socket.on('close', () => { sockets.delete(socket); child.stdin.end() })
      // A server that is gone leaves the port to others.
      child.on('close', (code) => { socket.end(); if (code && !said) void this.listening(folder).then((l) => { if (!l.has(port)) drop() }) })
    }
    const listen = async (want: number): Promise<number | undefined> => {
      let got = want
      for (const host of ['127.0.0.1', '::1']) {
        // Open for what the server still has to say after the page has said its last word.
        const s = createServer({ allowHalfOpen: true }, carry)
        const problem = await new Promise<string | undefined>((ok) => { s.once('error', (e: NodeJS.ErrnoException) => ok(e.code ?? 'error')); s.listen({ port: got, host, ipv6Only: host === '::1' }, () => ok(undefined)) })
        if (!problem) { servers.push(s); s.on('error', () => {}); got = (s.address() as AddressInfo).port } else if (host === '127.0.0.1' || problem === 'EADDRINUSE') { for (const x of servers.splice(0)) x.close(); return undefined }
      }
      return got
    }
    const local = (this.deps.reserved().has(port) ? undefined : await listen(port)) ?? (await listen(0)) ?? (await listen(0))
    if (!local) throw new Error(`Port ${port} of the container cannot be reached: no free port here.`)
    return { local, close }
  }

  /** Ports here that lead into a container. */
  locals = () => [...this.open.values()].flatMap((m) => [...m.values()]).flatMap((o) => ('local' in o ? [o.local] : []))
  close(folder?: string) {
    for (const [f, all] of this.open) if (!folder || f === folder) { this.open.delete(f); this.seen.delete(f); for (const o of all.values()) void Promise.resolve(o).then((x) => x.close(), () => {}) }
  }
  /** Something is being used there. */
  busy = (folder: string) => !!this.open.get(folder)?.size
}

export const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/
/** Ports that settings name on this computer: model servers, speech, search and the like. */
export const portsIn = (settings: unknown) => new Set([9222, ...[...JSON.stringify(settings).matchAll(/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|host\.docker\.internal):(\d{1,5})/g)].map((m) => Number(m[1]))])
