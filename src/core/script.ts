import { spawn } from 'node:child_process'
import { killTree, sandboxArgv, sandboxAvailable, sandboxEnv } from './tools/sandbox'

/** What a workflow script can ask of the engine. */
export interface ScriptHost {
  agent(prompt: string, opts: { role?: string; label?: string; phase?: string; model?: string; schema?: object }): Promise<unknown>
  phase(name: string): void
  log(text: string): void
}

// The program around the script. It has no network and cannot write to the project: work is done by agents only.
const BOOT = `
const { createInterface } = await import('node:readline')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const open = new Map(); let next = 1, phaseNow
const show = (x) => (typeof x === 'string' ? x : JSON.stringify(x))
const agent = (prompt, opts = {}) => new Promise((ok, no) => { const id = next++; open.set(id, { ok, no }); out({ agent: id, prompt: String(prompt), opts: { phase: phaseNow, ...opts } }) })
const parallel = (jobs) => Promise.all(jobs.map((j) => Promise.resolve().then(typeof j === 'function' ? j : () => j).catch((e) => { log('One of them failed: ' + e.message); return null })))
const pipeline = (items, ...stages) => parallel(items.map((item, i) => async () => { let v = item; for (const s of stages) v = await s(v, item, i); return v }))
const phase = (name) => { phaseNow = String(name); out({ phase: phaseNow }) }
const log = (...a) => out({ log: a.map(show).join(' ') })
console.log = console.info = console.warn = console.error = log
const lines = createInterface({ input: process.stdin })
lines.on('line', async (l) => {
  const m = JSON.parse(l)
  if (m.script === undefined) { const w = open.get(m.agent); open.delete(m.agent); return m.error === undefined ? w?.ok(m.value) : w?.no(new Error(m.error)) }
  try {
    const run = new (Object.getPrototypeOf(async () => {}).constructor)('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', m.script.replace(/^export\\s+(?=const|let|var|async|function)/gm, ''))
    out({ done: (await run(agent, parallel, pipeline, phase, log, m.args)) ?? null })
  } catch (e) { out({ failed: String(e?.stack ?? e).split('\\n').slice(0, 4).join('\\n') }) }
  process.exitCode = 0; lines.close(); process.stdout.write('', () => process.exit())
})`

const MAX_AGENTS = 200, AT_ONCE = 8

/** Runs a workflow script to its end and returns what it returned. */
export async function runScript(script: string, args: unknown, workspace: string, host: ScriptHost, signal: AbortSignal): Promise<unknown> {
  const boxed = await sandboxAvailable()
  const [file, argv] = boxed ? sandboxArgv('read-only', workspace, 'exec "$HK_NODE" --input-type=module -e "$HK_BOOT"') : [process.execPath, ['--input-type=module', '-e', BOOT]]
  const env = { ...sandboxEnv('read-only'), HK_NODE: process.execPath, HK_BOOT: BOOT, ELECTRON_RUN_AS_NODE: '1' }
  const child = spawn(file!, argv as string[], { cwd: workspace, env, detached: process.platform !== 'win32', windowsHide: true, stdio: 'pipe' })
  return new Promise((ok, no) => {
    let rest = '', errors = '', count = 0, running = 0, over = false
    const waiting: (() => void)[] = []
    const end = (f: () => void) => { if (over) return; over = true; signal.removeEventListener('abort', stop); killTree(child.pid); f() }
    const stop = () => end(() => no(signal.reason as Error))
    signal.addEventListener('abort', stop, { once: true })
    const answer = (o: object) => { if (!over) child.stdin.write(`${JSON.stringify(o)}\n`) }
    const work = async (id: number, prompt: string, opts: Parameters<ScriptHost['agent']>[1]) => {
      if (++count > MAX_AGENTS) return answer({ agent: id, error: `A workflow can start ${MAX_AGENTS} agents at most.` })
      if (running >= AT_ONCE) await new Promise<void>((r) => waiting.push(r))
      if (over) return
      running++
      try { answer({ agent: id, value: await host.agent(prompt, opts) ?? null }) } catch (e) { answer({ agent: id, error: (e as Error).message }) } finally { running--; waiting.shift()?.() }
    }
    child.stdin.on('error', () => {})
    child.stderr.on('data', (d) => { errors = (errors + d).slice(-3000) })
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split('\n')
      rest = lines.pop()!
      for (const l of lines) {
        let m: any
        try { m = JSON.parse(l) } catch { continue }
        if (m.agent) void work(m.agent, m.prompt, m.opts ?? {})
        else if (m.phase) host.phase(String(m.phase))
        else if (m.log !== undefined) host.log(String(m.log))
        else if ('done' in m) end(() => ok(m.done))
        else if (m.failed) end(() => no(new Error(`The workflow script failed: ${m.failed}`)))
      }
    })
    child.on('error', (e) => end(() => no(e)))
    child.on('close', (code) => end(() => no(new Error(`The workflow script ended early (${code}): ${errors.trim()}`))))
    answer({ script, args })
  })
}
