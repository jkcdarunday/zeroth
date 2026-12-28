import { existsSync } from 'node:fs'
import path from 'node:path'
import type { Options, Program, ProviderHost } from '../../extension-api'
import { freePort, nap, tail, words } from '../../extension-api/programs'

const keepAlive = (o: Options) => { const n = Number(o.idle ?? 15); return n > 0 ? `${n}m` : '-1m' }

/** What `ollama serve` is told. Its settings are all variables of the environment. */
export function serveEnv(options: Options, port: number): Record<string, string> {
  const folder = String(options.folder ?? '').trim()
  const own = words(String(options.env ?? '')).map((w) => /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w) ?? (() => { throw new Error(`"${w}" is not a variable. Write NAME=value.`) })())
  return {
    OLLAMA_KEEP_ALIVE: keepAlive(options),
    // Another Ollama may use the same folder, and what looks unused could be its download.
    OLLAMA_NOPRUNE: '1',
    ...(folder ? { OLLAMA_MODELS: folder } : {}),
    ...Object.fromEntries(own.map((m) => [m[1]!, m[2]!])),
    OLLAMA_HOST: `127.0.0.1:${port}`,
  }
}

/** An Ollama that Zeroth starts, such as a build of the user's own. */
export class OwnOllama {
  private going?: Promise<{ base: string; program: Program }>
  private last?: Program
  private shut = false
  readonly keep: string
  constructor(private options: Options, private host: ProviderHost) { this.keep = keepAlive(options) }

  async ready(): Promise<string> {
    if (this.shut) throw new Error('This server was closed.')
    const now = await (this.going ??= this.start())
    if (now.program.running) return now.base
    this.going = undefined
    return (await (this.going = this.start())).base
  }
  private start() {
    const job = (async () => {
      const program = String(this.options.program ?? '').trim() || this.host.which('ollama')
      if (!program) throw new Error('Ollama was not found. Name the program in the settings of this server.')
      if (path.isAbsolute(program) && !existsSync(program)) throw new Error(`${program} does not exist.`)
      const port = await freePort(), run = this.host.run(program, ['serve'], serveEnv(this.options, port)), base = `http://127.0.0.1:${port}`
      this.last = run
      for (const until = Date.now() + 30_000; ;) {
        if (!run.running) throw new Error(`Ollama did not start. ${tail(run.log())}`)
        if (await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)) return { base, program: run }
        if (Date.now() > until) { await run.stop(); throw new Error(`Ollama does not answer. ${tail(run.log())}`) }
        await nap(100)
      }
    })()
    job.catch(() => { this.going = undefined })
    return job
  }
  log = () => this.last?.log() ?? ''
  async stop() { this.shut = true; await this.going?.then((x) => x.program.stop(), () => {}) }
}
