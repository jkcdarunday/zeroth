import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { SearchServer } from '../shared/types'
import { containerProgram, runContainer } from './containers'

/** The project's own image. Always the newest, since search engines change and an old one soon finds nothing. */
const IMAGE = 'docker.io/searxng/searxng:latest'
const START = (secret: string) => `# Made by Zeroth for its web search, and not touched again. See https://docs.searxng.org/admin/settings
use_default_settings: true
server:
  secret_key: "${secret}"
  # Only programs of this computer reach it.
  limiter: false
search:
  # Zeroth reads json.
  formats: [html, json]
`

/** A SearXNG server that Zeroth fetches, starts at the first search and stops when it closes. */
export class Searx {
  private making?: Promise<string>
  private quit = new AbortController()
  private used = false
  private problem?: string
  private step?: string
  private name: string
  constructor(private folder: string, /** Tells apart several Zeroth on one computer. */ id: string, private emit: (s: SearchServer) => void) { this.name = `zeroth-search-${id}` }

  private run(args: string[], timeout?: number, onLine?: (l: string) => void, signal?: AbortSignal) {
    const program = containerProgram()
    if (!program) throw new Error('SearXNG runs in a container, but neither Podman nor Docker is installed here.')
    return runContainer(program, args, { timeout, onLine, signal })
  }
  private tell(step?: string) { this.step = step; void this.state().then(this.emit) }
  private address = async () => {
    if ((await this.run(['container', 'inspect', '--format', '{{.State.Running}}', this.name], 10_000).catch((e: Error) => { if (/not running|let this user in/.test(e.message)) throw e; return '' })) !== 'true') return undefined
    const at = /127\.0\.0\.1:\d+/.exec(await this.run(['port', this.name, '8080'], 10_000))?.[0]
    return at && `http://${at}`
  }

  async state(): Promise<SearchServer> {
    const program = containerProgram()
    if (!program) return { state: 'none' }
    if (this.making) return { program, state: 'making', note: this.step }
    return { program, state: (await this.address().catch(() => undefined)) ? 'running' : 'stopped', note: this.problem }
  }

  /** Where it answers. Whatever is missing for that is done first. */
  start(): Promise<string> {
    this.used = true
    return (this.making ??= this.make().then((at) => { this.problem = undefined; return at }, (e: Error) => { this.problem = this.quit.signal.aborted ? undefined : e.message; throw e }).finally(() => { this.making = undefined; this.tell() }))
  }
  private async make() {
    const { signal } = (this.quit = new AbortController()), there = await this.address()
    if (there) return there
    const file = path.join(this.folder, 'settings.yml')
    this.tell('Starting')
    if (!existsSync(file)) { await mkdir(this.folder, { recursive: true }); await writeFile(file, START(randomBytes(24).toString('hex'))) }
    if (!(await this.run(['image', 'inspect', '--format', 'x', IMAGE], 15_000).catch(() => ''))) await this.fetch(signal)
    this.tell('Starting')
    await this.clear()
    await this.run(['run', '-d', '--name', this.name, '--security-opt', 'no-new-privileges', '--security-opt', 'label=disable', '--cap-drop', 'ALL', ...['CHOWN', 'SETUID', 'SETGID', 'DAC_OVERRIDE'].flatMap((c) => ['--cap-add', c]),
      '-p', '127.0.0.1::8080', '-v', `${file}:/etc/searxng/settings.yml:ro`, IMAGE], 120_000, undefined, signal)
    for (let i = 0; i < 120; i++) {
      signal.throwIfAborted()
      const at = await this.address()
      if (!at) break
      if (await fetch(`${at}/healthz`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)) return at
      await pause(500)
    }
    const said = await runContainer(containerProgram()!, ['logs', '--tail', '4', this.name], { timeout: 10_000, both: true }).catch(() => '')
    await this.clear()
    throw new Error(`SearXNG did not start. ${said}`.trim())
  }
  /** What was here before may belong to the user, so only what Zeroth fetched is removed later. */
  private async fetch(signal: AbortSignal) {
    this.tell('Downloading SearXNG, about 100 MB')
    await this.run(['pull', IMAGE], 1_800_000, (l) => { this.step = `Downloading SearXNG: ${l.slice(0, 80)}`; this.emit({ program: containerProgram(), state: 'making', note: this.step }) }, signal)
    await writeFile(path.join(this.folder, 'fetched'), '')
  }
  private clear = () => this.run(['rm', '-f', '-v', this.name], 30_000).catch(() => {})

  async stop() {
    this.quit.abort()
    await this.making?.catch(() => {})
    this.problem = undefined
    if (containerProgram()) await this.clear()
    this.used = false
    this.tell()
  }
  async update() {
    await this.stop()
    this.used = true
    const id = () => this.run(['image', 'inspect', '--format', '{{.Id}}', IMAGE], 15_000).catch(() => ''), was = await id(), own = existsSync(path.join(this.folder, 'fetched'))
    this.quit = new AbortController()
    const work = this.fetch(this.quit.signal).then(() => '')
    this.making = work
    try { await work } catch (e) { if (this.quit.signal.aborted) return; this.problem = (e as Error).message; throw e } finally { this.making = undefined; this.tell() }
    if (!own && was) await rm(path.join(this.folder, 'fetched'), { force: true })
    else if (was && was !== (await id())) await this.run(['rmi', was], 60_000).catch(() => {})
    await this.start()
  }
  /** Everything of it, unless the user had the image already. */
  async remove() {
    await this.stop()
    if (existsSync(path.join(this.folder, 'fetched'))) await this.run(['rmi', IMAGE], 60_000).catch(() => {})
    await rm(this.folder, { recursive: true, force: true })
    this.tell()
  }
  async close() { this.quit.abort(); if (this.used) await this.clear() }
}
