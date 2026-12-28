import { ownFolder } from '../core/folder'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { type Socket, connect, createServer } from 'node:net'
import { homedir, userInfo } from 'node:os'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import type { ModelInfo, ProviderExtension, StreamEvent } from '../extension-api'
import { type CoreApi, createHost } from '../core/host'
import { type Parcel, type RepoFacts, repoFacts } from '../core/move'
import type { RemoteSettings } from '../core/remotes'
import { setWindowsRunner } from '../core/windows'
import { Wire } from '../core/wire'
import type { RunStatus } from '../shared/types'

/**
 * Runs on the user's other machine, started over SSH. One process stays there and does the work;
 * each connection starts a small one that only passes the talk on, so work survives a lost line.
 * Models stay with the app at the other end: this side only asks it, and waits while nobody is there.
 */
const data = ownFolder(homedir(), 'server.log', '.'), version = path.basename(process.argv[1] ?? '')
const door = process.platform === 'win32' ? `\\\\.\\pipe\\zeroth-${userInfo().username.replace(/[^\w.-]/g, '_')}` : path.join(data, 'server.sock')
const IDLE = 10 * 60_000, LONGEST = 24 * 3_600_000
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

const knock = () => new Promise<Socket | undefined>((ok) => { const s = connect(door); s.once('connect', () => { s.removeAllListeners('error'); ok(s) }); s.once('error', () => ok(undefined)) })
/** What stands before the first message tells which version answers. */
const greeting = (s: Socket) => new Promise<{ name: string; rest: Buffer }>((ok, no) => {
  let got = Buffer.alloc(0)
  const timer = setTimeout(() => no(new Error('zeroth runs there but does not answer.')), 10_000)
  const read = (d: Buffer) => {
    got = Buffer.concat([got, d])
    const at = got.indexOf(10)
    if (at < 0) return
    clearTimeout(timer)
    s.off('data', read)
    s.pause()
    ok({ name: got.subarray(0, at).toString().replace(/^zeroth /, ''), rest: got.subarray(at + 1) })
  }
  s.on('data', read)
})

/** Joins the connection to the process that does the work, starting it where needed. */
export async function serveRemote() {
  mkdirSync(data, { recursive: true, mode: 0o700 })
  const fail = (message: string) => { process.stdout.write(`${JSON.stringify({ event: { type: 'failed', message } })}\n`); setTimeout(() => process.exit(1), 200) }
  try {
    let started = false
    for (let i = 0; i < 200; i++) {
      const s = await knock()
      if (!s) {
        if (!started) {
          started = true
          const log = openSync(path.join(data, 'server.log'), 'w', 0o600)
          spawn(process.execPath, [process.argv[1]!, '--stay'], { detached: true, stdio: ['ignore', log, log], windowsHide: true }).unref()
        }
        await pause(100)
        continue
      }
      const { name, rest } = await greeting(s)
      if (name !== version) {
        // An older or newer one: its work ends, as two must not share the data.
        s.end(`${JSON.stringify({ event: { type: 'quit' } })}\n`)
        for (let n = 0; n < 60 && (await knock().then((x) => { x?.destroy(); return !!x })); n++) await pause(100)
        started = false
        continue
      }
      process.stdout.write(rest)
      s.pipe(process.stdout)
      process.stdin.pipe(s)
      const end = () => process.exit(0)
      s.on('close', end).on('error', end)
      process.stdin.on('error', end)
      return
    }
    fail(`zeroth did not start there. ${readFileSync(path.join(data, 'server.log'), 'utf8').trim().slice(-300)}`)
  } catch (e) { fail((e as Error).message) }
}

declare const __RUNNER__: string
/** Unpacks the helper for Windows, under a name of its content, since one in use cannot be replaced. */
function bringRunner() {
  if (process.platform !== 'win32' || !__RUNNER__) return
  const code = inflateRawSync(Buffer.from(__RUNNER__, 'base64')), folder = path.join(data, 'server')
  const file = path.join(folder, `run-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.exe`)
  for (const f of readdirSync(folder)) if (/^run-.*\.exe$/.test(f) && path.join(folder, f) !== file) try { unlinkSync(path.join(folder, f)) } catch {}
  if (!existsSync(file)) writeFileSync(file, code)
  setWindowsRunner(file)
}

export async function stay() {
  try { bringRunner() } catch (e) { console.error('helper', (e as Error).message) }
  console.log = console.info = console.error
  let wire: Wire | undefined, since = Date.now(), closing = false
  const waiting = new Set<() => void>(), statuses = new Map<string, RunStatus>(), shells = new Set<string>()
  const linked = async (signal?: AbortSignal): Promise<Wire> => {
    while (!wire || wire.ended) {
      signal?.throwIfAborted()
      await new Promise<void>((ok) => { const done = () => { waiting.delete(done); signal?.removeEventListener('abort', done); ok() }; waiting.add(done); signal?.addEventListener('abort', done, { once: true }) })
    }
    signal?.throwIfAborted()
    return wire
  }
  const relay: ProviderExtension = {
    apiVersion: 1, id: 'relay', name: 'The app at the other end', options: [],
    create: (options) => ({
      // The app keeps the queue of each model server.
      queueKey: `relay ${options.provider}`, concurrency: 16,
      listModels: async () => (await linked(AbortSignal.timeout(20_000))).call<ModelInfo[]>('models', [options.provider]),
      async *chat(req, signal) {
        const w = await linked(signal)
        // Worded so that the engine asks again, which then waits for the next connection.
        try { yield* w.stream<StreamEvent>('chat', [options.provider, req], signal) } catch (e) { throw w.ended && !signal.aborted ? new Error('The app went away (socket hang up)') : e }
      },
    }),
  }
  const host = await createHost(data, {
    emit: (e) => {
      if (e.type === 'status') { if (e.status === 'idle') statuses.delete(e.threadId); else statuses.set(e.threadId, e.status) }
      if (e.type === 'terminals') for (const t of e.terminals) if (t.exitCode === undefined) shells.add(t.id); else shells.delete(t.id)
      if (wire && !wire.ended) wire.event(e)
    },
    openUrl: () => {}, extensions: [relay],
  })
  const quit = () => {
    if (closing) return
    closing = true
    setTimeout(() => process.exit(0), 4000).unref()
    server.close()
    void host.close().catch(() => {}).finally(() => { if (process.platform !== 'win32') rmSync(door, { force: true }); process.exit(0) })
  }
  const server = createServer((s) => {
    s.write(`zeroth ${version}\n`)
    s.on('error', () => {})
    const mine: Wire = new Wire(s, s, {
      call: async (method, args) => {
        if (method === 'configure') {
          await host.api.saveSettings({ ...host.engine.settings, ...(args[0] as RemoteSettings) })
          // The other side knows nothing of what went on in the meantime.
          for (const [threadId, status] of statuses) mine.event({ type: 'status', threadId, status })
          return
        }
        if (method === 'moveFacts') return repoFacts(args[0] as string)
        if (method === 'movePack') return host.engine.pack(args[0] as string, args[1] as RepoFacts | undefined)
        if (method === 'moveReceive') return host.engine.receive(args[0] as string, args[1] as Parcel)
        if (!Object.hasOwn(host.api, method)) throw new Error(`Unknown request: ${method}`)
        return (host.api[method as keyof CoreApi] as (...a: unknown[]) => Promise<unknown>)(...args)
      },
      event: (e) => {
        if ((e as { type?: string }).type === 'quit') return quit()
        if ((e as { type?: string }).type !== 'hello') return
        // The newest connection counts; an earlier one may only look alive.
        wire?.close()
        wire = mine
        mine.event({ type: 'ready' })
        for (const w of [...waiting]) w()
      },
      end: () => { since = Date.now(); s.destroy() },
    })
  })
  if (process.platform !== 'win32') rmSync(door, { force: true })
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(door, ok) })
  writeFileSync(path.join(data, 'server.pid'), String(process.pid))
  setInterval(() => {
    const away = Date.now() - since
    if ((!wire || wire.ended) && ((away > IDLE && !statuses.size && !shells.size) || away > LONGEST)) quit()
  }, 30_000)
  process.on('SIGTERM', quit)
  process.on('SIGINT', quit)
}
