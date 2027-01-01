import { execFile, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, readdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Program } from '../../extension-api'
import { TOOLS } from '../helpers'

const win = process.platform === 'win32'
/** Apps opened from the Finder do not get the path of the shell, so Docker, Podman, gh and the like would seem to be missing. */
export function widenPath(platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  if (platform !== 'darwin') return
  const has = (env.PATH ?? '').split(':').filter(Boolean)
  env.PATH = [...has, ...['/opt/homebrew/bin', '/usr/local/bin', '/opt/podman/bin', path.join(homedir(), '.docker', 'bin')].filter((d) => !has.includes(d))].join(':')
}
/** Programs of the user go before those that Zeroth fetched. */
export function findProgram(name: string): string | undefined {
  const exe = win ? `${name}.exe` : name, dirs = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean)
  return [...dirs, path.join(TOOLS, 'llama.cpp')].map((d) => path.join(d, exe)).find((f) => existsSync(f))
}

export const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }
/** Without a console on Windows there is no polite way, and the models of llama-server end with it. */
const end = (pid: number, hard: boolean) => { try { if (win) execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); else process.kill(pid, hard ? 'SIGKILL' : 'SIGTERM') } catch { /* it is gone already */ } }

/** Runs a program for as long as Zeroth runs. A note about it lets the next start end what a crash left behind. */
export function runProgram(notes: string, file: string, args: string[], env: Record<string, string> = {}, /** How long it may take to end. */ patience = 4000, onLine?: (line: string) => void): Program & { kill(): void } {
  // Scripts such as npx are started by the command prompt on Windows.
  const script = win && !!onLine && !/\.exe$/i.test(file), options = { env: { ...process.env, ...env }, stdio: [onLine ? 'pipe' : 'ignore', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'], windowsHide: true }
  const child = script ? spawn('cmd.exe', ['/d', '/s', '/c', `"${[file, ...args].map((a) => `"${a}"`).join(' ')}"`], { ...options, windowsVerbatimArguments: true }) : spawn(file, args, options)
  let text = '', running = true
  const note = path.join(notes, `program-${child.pid}.json`), hear = (b: Buffer) => { text = (text + b.toString()).slice(-60_000) }
  if (onLine) {
    createInterface({ input: child.stdout }).on('line', onLine)
    // Its end is told below.
    child.stdin.on('error', () => {})
  } else child.stdout.on('data', hear)
  child.stderr.on('data', hear)
  if (child.pid) try { mkdirSync(notes, { recursive: true }); writeFileSync(note, JSON.stringify({ pid: child.pid, owner: process.pid, file })) } catch { /* only matters after a crash */ }
  const leave = () => { if (child.pid && running) end(child.pid, true); rmSync(note, { force: true }) }
  process.once('exit', leave)
  const ended = new Promise<void>((done) => {
    const over = (why?: string) => { if (!running) return; running = false; if (why) text += `\n${why}`; process.off('exit', leave); rmSync(note, { force: true }); done() }
    child.once('error', (e) => over(e.message)); child.once('exit', (code, signal) => over(code || signal ? `It ended with ${signal ?? `code ${code}`}.` : undefined))
  })
  return {
    get running() { return running },
    log: () => text, ended,
    ...(onLine && { write: (line: string) => { if (running) child.stdin.write(`${line}\n`) } }),
    /** At once, for one that has nothing left to do. */
    kill() { if (running && child.pid) end(child.pid, true) },
    async stop() {
      if (!running || !child.pid) return
      end(child.pid, false)
      const timer = setTimeout(() => end(child.pid!, true), patience)
      await ended
      clearTimeout(timer)
    },
  }
}

/** Ends programs whose Zeroth is gone. The number may belong to something else by now, so the name has to fit too. */
export async function endLeftovers(notes: string) {
  for (const f of (await readdir(notes).catch(() => [])).filter((n) => /^program-\d+\.json$/.test(n))) {
    try {
      const { pid, owner, file } = JSON.parse(await readFile(path.join(notes, f), 'utf8')) as { pid: number; owner: number; file: string }
      if (alive(owner)) continue
      if (alive(pid) && (await commandOf(pid)).includes(path.basename(file))) {
        // Asked nicely first: Ollama ends the programs under it only then.
        end(pid, false)
        for (let i = 0; i < 30 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100))
        if (alive(pid)) end(pid, true)
      }
    } catch { /* unreadable, so of no use */ }
    await rm(path.join(notes, f), { force: true })
  }
}
const commandOf = (pid: number) => new Promise<string>((done) => (win
  ? execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (e, out) => done(e ? '' : out))
  : execFile('ps', ['-p', String(pid), '-o', 'command='], (e, out) => done(e ? '' : out))))
