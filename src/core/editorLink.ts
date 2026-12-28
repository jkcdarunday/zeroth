import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { type Server, type Socket, createServer } from 'node:net'
import path from 'node:path'
import type { Api, AppState } from '../shared/api'
import type { EditorContext, EditorInfo, EngineEvent } from '../shared/types'
import { Wire } from './wire'

/** Where an editor finds the app. Only the user can read it, and commands in the sandbox do not see it. */
export const LINK_FILE = 'editor.json'
export interface LinkAddress { address: string; token: string }

interface Options {
  /** The data folder of the app. */
  data: string
  /** What the page in the editor asks for, with the same limits as a paired phone. */
  request(method: keyof Api, args: unknown[], folders: string[]): Promise<unknown>
  filter(e: EngineEvent): EngineEvent | undefined
  changed(list: EditorInfo[]): void
  /** The user asked to see a thread in the app. */
  show(threadId: string): void
}
interface Peer { info: EditorInfo; wire: Wire; watching: boolean }

const inside = (outer: string, file: string) => { const r = path.relative(outer, file); return !r || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)) }
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined)
function contextOf(raw: any): EditorContext {
  const s = raw?.selection
  return {
    file: text(raw?.file, 1000), open: (Array.isArray(raw?.open) ? raw.open : []).slice(0, 30).map((f: unknown) => String(f).slice(0, 1000)),
    selection: s && text(s.text, 1) ? { from: Number(s.from), to: Number(s.to), text: text(s.text, 20_000)! } : undefined,
  }
}

/** Editors of the user on this computer, joined through a socket that no other user can open. */
export class EditorLink {
  private server?: Server
  private peers = new Map<string, Peer>()
  constructor(private o: Options) {}

  list = (): EditorInfo[] => [...this.peers.values()].map((p) => p.info)

  async start() {
    const dir = path.join(this.o.data, 'editor')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const address = process.platform === 'win32' ? `\\\\.\\pipe\\zeroth-${randomBytes(12).toString('hex')}` : path.join(dir, 'link.sock')
    if (process.platform !== 'win32') { chmodSync(dir, 0o700); rmSync(address, { force: true }) }
    const token = randomBytes(32).toString('base64url')
    const server = createServer((socket) => this.join(socket, token))
    await new Promise<void>((ok, no) => { server.once('error', no); server.listen(address, ok) })
    server.on('error', () => {})
    this.server = server
    const file = path.join(this.o.data, LINK_FILE)
    rmSync(file, { force: true })
    writeFileSync(file, JSON.stringify({ address, token } satisfies LinkAddress), { mode: 0o600 })
  }

  private join(socket: Socket, token: string) {
    let peer: Peer | undefined
    const id = randomBytes(6).toString('hex')
    const late = setTimeout(() => { if (!peer) socket.destroy() }, 5000)
    const wire = new Wire(socket, socket, {
      call: async (method, args) => {
        if (!peer) {
          const [hello] = args as [{ token?: string; name?: string; folders?: string[] }]
          if (method !== 'hello' || hello?.token !== token) { setTimeout(() => socket.destroy(), 50); throw new Error('Not allowed') }
          peer = { info: { id, name: text(hello.name, 60) || 'Editor', folders: (hello.folders ?? []).map(String).filter((f) => path.isAbsolute(f)) }, wire, watching: false }
          this.peers.set(id, peer)
          return this.changed()
        }
        switch (method) {
          case 'folders': peer.info = { ...peer.info, folders: (args[0] as string[]).map(String).filter((f) => path.isAbsolute(f)) }; return this.changed()
          case 'context': peer.info = { ...peer.info, context: contextOf(args[0]) }; return this.changed()
          case 'watch': peer.watching = args[0] === true; return
          case 'show': return this.o.show(String(args[0]))
          case 'api': {
            const value = await this.o.request(args[0] as keyof Api, args[1] as unknown[], peer.info.folders)
            return args[0] === 'getState' ? { ...(value as AppState), editors: this.list() } : value
          }
        }
        throw new Error(`Unknown request: ${method}`)
      },
      end: () => { clearTimeout(late); socket.destroy(); if (this.peers.delete(id)) this.changed() },
    })
    socket.on('error', () => socket.destroy())
  }
  private changed() { this.o.changed(this.list()) }

  emit(e: EngineEvent) {
    const watching = [...this.peers.values()].filter((p) => p.watching)
    const allowed = watching.length ? this.o.filter(e) : undefined
    if (allowed) for (const p of watching) p.wire.event(allowed)
  }

  private holding = (file: string) => [...this.peers.values()].filter((p) => p.info.folders.some((f) => inside(f, file)))
  /** Shows a file in an editor that has its folder open. False when there is none. */
  async open(file: string, line: number): Promise<boolean> {
    const [p] = this.holding(file)
    return !!p && p.wire.call('open', [file, line]).then(() => true, () => false)
  }
  /** Shows a thread in the side bar of an editor. */
  async showThread(threadId: string, workspace: string) {
    const p = this.holding(workspace)[0] ?? this.peers.values().next().value
    if (!p) throw new Error('No editor is connected. Install the Zeroth extension in your editor and open it.')
    await p.wire.call('thread', [threadId])
  }

  stop() {
    if (!this.server) return
    rmSync(path.join(this.o.data, LINK_FILE), { force: true })
    this.server.close()
    for (const p of this.peers.values()) p.wire.close()
    this.server = undefined
  }
}
