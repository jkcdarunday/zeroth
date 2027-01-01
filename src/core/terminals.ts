import { randomUUID } from 'node:crypto'
import { stripVTControlCharacters } from 'node:util'
import { type IPty, spawn } from 'node-pty'
import type { EngineEvent, TerminalInfo } from '../shared/types'
import { userShell } from './windows'
import type { Box } from './access'
import { endJob } from './containers'
import { type Left, type SandboxLevel, commandEnv, killTree, sandboxArgv, sandboxEnv } from './tools/sandbox'

interface Entry { info: TerminalInfo; pty?: Pick<IPty, 'pid' | 'write' | 'resize'>; argv: [string, string[]]; buffer: string; pendingOut: string; /** Characters sent to the UI so far. */ sent: number; timer?: ReturnType<typeof setTimeout>; watchers: Set<() => void>; exited: Promise<number> }
const MAX_BUFFER = 400_000

/** Terminals of all threads. The agent's long-running commands are terminals too, so the user can watch and stop them. */
export class Terminals {
  private all = new Map<string, Entry>()
  constructor(private emit: (e: EngineEvent) => void) {}

  start(threadId: string, cwd: string, opts: { name?: string; command?: string; level?: SandboxLevel; agent?: boolean; folders?: string[]; box?: Box; /** Instead of the system's own. */ shell?: string; /** A program that is a shell of somewhere else. */ far?: { argv: [string, string[]]; env: Record<string, string> } } = {}): { info: TerminalInfo; exited: Promise<number> } {
    const level = opts.level ?? 'none'
    const inside = level === 'workspace-write' ? opts.box?.inside : undefined
    const argv: [string, string[]] = opts.far ? opts.far.argv : inside ? inside.argv(opts.command, true, opts.box?.vars) : opts.command === undefined ? [opts.shell?.trim() || userShell(), []] : sandboxArgv(level, cwd, opts.command, opts.folders, opts.box)
    const pty = spawn(...argv, { name: 'xterm-256color', cols: 100, rows: 30, cwd, env: { ...(opts.box ? commandEnv(level, opts.box) : sandboxEnv(level)), TERM: 'xterm-256color', GIT_TERMINAL_PROMPT: '1', ...opts.far?.env } as Record<string, string> })
    const mine = this.list(threadId)
    const info: TerminalInfo = {
      id: randomUUID().slice(0, 8), threadId, name: opts.name || opts.command?.slice(0, 30) || `Shell ${mine.filter((t) => !t.command).length + 1}`,
      command: opts.command, agent: opts.agent ?? false, sandboxed: level !== 'none', ...(inside && { inside: true }),
    }
    let done!: (code: number) => void
    const entry: Entry = { info, pty, argv, buffer: '', pendingOut: '', sent: 0, watchers: new Set(), exited: new Promise((r) => (done = r)) }
    this.all.set(info.id, entry)
    pty.onData((d) => this.output(entry, d))
    pty.onExit(({ exitCode }) => {
      this.ended(entry, exitCode)
      done(exitCode)
    })
    this.changed(threadId)
    return { info, exited: entry.exited }
  }

  /** Takes over a command that the agent no longer waits for, with what it has said so far. */
  adopt(threadId: string, left: Left, said: string, opts: { command: string; sandboxed: boolean; inside?: boolean }): TerminalInfo {
    const info: TerminalInfo = { id: randomUUID().slice(0, 8), threadId, name: opts.command.slice(0, 30), command: opts.command, agent: true, sandboxed: opts.sandboxed, ...(opts.inside && { inside: true }) }
    const pty = { pid: left.pid!, write: () => { throw new Error('This command takes no input.') }, resize: () => {} }
    const entry: Entry = { info, pty, argv: left.argv, buffer: '', pendingOut: '', sent: 0, watchers: new Set(), exited: left.exited }
    this.all.set(info.id, entry)
    // It writes into a pipe, where lines end without going back to the left.
    const show = (text: string) => this.output(entry, text.replace(/\r?\n/g, '\r\n'))
    if (said) show(said)
    left.onOutput(show)
    void left.exited.then((code) => this.ended(entry, code))
    this.changed(threadId)
    return info
  }

  private ended(e: Entry, code: number) {
    e.pty = undefined
    e.info.exitCode = code
    this.output(e, `\r\n[ended with exit code ${code}]\r\n`)
    this.changed(e.info.threadId)
  }
  private output(e: Entry, data: string) {
    e.buffer += data
    if (e.buffer.length > MAX_BUFFER * 1.25) e.buffer = e.buffer.slice(-MAX_BUFFER)
    e.pendingOut += data
    // Programs can print thousands of small pieces a second; the UI gets them in batches.
    e.timer ??= setTimeout(() => {
      e.timer = undefined
      e.sent += e.pendingOut.length
      this.emit({ type: 'terminal-data', threadId: e.info.threadId, id: e.info.id, data: e.pendingOut, end: e.sent })
      e.pendingOut = ''
    }, 16)
    for (const w of [...e.watchers]) w()
  }
  private changed(threadId: string) { this.emit({ type: 'terminals', threadId, terminals: this.list(threadId) }) }

  list = (threadId: string) => [...this.all.values()].filter((e) => e.info.threadId === threadId).map((e) => ({ ...e.info }))
  private get(id: string, threadId?: string): Entry {
    const e = this.all.get(id)
    if (!e || (threadId && e.info.threadId !== threadId)) throw new Error(`There is no terminal "${id}".`)
    return e
  }
  /** How many programs run in them, other than a shell that waits for the user. */
  programs = () => [...this.all.values()].filter((e) => e.info.command && e.info.exitCode === undefined).length
  info = (id: string, threadId: string) => ({ ...this.get(id, threadId).info })
  /** Raw output, to fill a newly opened view. `end` tells which data events it already includes. */
  replay(id: string) { const e = this.get(id); return { text: e.pendingOut ? e.buffer.slice(0, -e.pendingOut.length) : e.buffer, end: e.sent } }
  write(id: string, data: string) { this.get(id).pty?.write(data) }
  resize(id: string, cols: number, rows: number) { this.get(id).pty?.resize(Math.max(2, Math.floor(cols)), Math.max(2, Math.floor(rows))) }

  /** Output as plain text, optionally after waiting for something new to happen. */
  async read(id: string, threadId: string, opts: { waitMs?: number; signal: AbortSignal }): Promise<string> {
    const e = this.get(id, threadId)
    if (opts.waitMs && e.pty) {
      await new Promise<void>((resolve) => {
        let quiet: ReturnType<typeof setTimeout> | undefined
        const finish = () => { clearTimeout(limit); clearTimeout(quiet); e.watchers.delete(seen); opts.signal.removeEventListener('abort', finish); resolve() }
        // Half a second without output usually means the program finished what it was saying.
        const seen = () => { clearTimeout(quiet); quiet = setTimeout(finish, 500) }
        const limit = setTimeout(finish, opts.waitMs)
        e.watchers.add(seen)
        opts.signal.addEventListener('abort', finish, { once: true })
      })
    }
    return plainText(e.buffer)
  }

  async stop(id: string) {
    const e = this.get(id)
    if (!e.pty) return
    const { pid } = e.pty
    // The program leads its own process group. Ask first, then insist.
    const signal = (s: NodeJS.Signals) => killTree(pid, s)
    signal('SIGHUP'); signal('SIGTERM')
    endJob(e.argv)
    const timer = setTimeout(() => signal('SIGKILL'), 1500)
    await e.exited
    clearTimeout(timer)
  }
  async close(id: string) {
    await this.stop(id)
    const { threadId } = this.get(id).info
    this.all.delete(id)
    this.changed(threadId)
  }
  async closeThread(threadId: string) { await Promise.all(this.list(threadId).map((t) => this.close(t.id))) }
  async closeAll() { await Promise.all([...this.all.keys()].map((id) => this.stop(id))) }
}

/** Drops colours and cursor movement; of a line redrawn in place, only the last state counts. */
export function plainText(raw: string): string {
  return stripVTControlCharacters(raw).split(/\r?\n/).map((l) => l.replace(/\r+$/, '').split('\r').pop()!.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
