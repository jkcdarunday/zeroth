import { spawn as start } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { windowsRunner } from '../core/windows'

export interface IPty {
  pid: number
  onData(fn: (d: string) => void): void
  onExit(fn: (e: { exitCode: number }) => void): void
  write(d: string): void
  resize(cols: number, rows: number): void
}

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

const mac = process.platform === 'darwin'

/** Stands in for node-pty on other machines, where nothing can be compiled: `script` is part of every Linux and of macOS, with other options there. */
export function spawn(file: string, args: string[], o: { cwd: string; cols: number; rows: number; env: Record<string, string> }): IPty {
  if (process.platform === 'win32') return windows(file, args, o)
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-tty-')), name = path.join(dir, 'tty')
  const command = `tty >${quote(name)}; stty rows ${o.rows} cols ${o.cols}; exec ${[file, ...args].map(quote).join(' ')}`
  // `script` runs its command with $SHELL, which need not understand this syntax.
  // What Node calls a pipe is a socket, which script refuses on macOS, so cat stands between them there.
  const [run, how] = mac ? ['/bin/bash', ['-c', 'exec script -q /dev/null /bin/sh -c "$1" < <(cat 2>/dev/null)', 'bash', command]] as const : ['script', ['-qefc', command, '/dev/null']] as const
  const child = start(run, how, { cwd: o.cwd, env: { ...o.env, SHELL: '/bin/sh' }, stdio: 'pipe', detached: true })
  child.stdin.on('error', () => {})
  return {
    pid: child.pid ?? -1,
    onData(fn) {
      for (const s of [child.stdout, child.stderr]) {
        const d = new StringDecoder('utf8')
        s.on('data', (b: Buffer) => fn(d.write(b)))
      }
      child.on('error', () => fn('The program "script" is missing on that computer.\r\n'))
    },
    onExit(fn) {
      let over = false
      const done = (exitCode: number) => { if (over) return; over = true; rmSync(dir, { recursive: true, force: true }); fn({ exitCode }) }
      child.on('close', (code) => done(code ?? 1))
      child.on('error', () => done(127))
    },
    write: (d) => void child.stdin.write(d),
    resize(cols, rows) {
      let tty = ''
      try { tty = readFileSync(name, 'utf8').trim() } catch {}
      if (tty.startsWith('/dev/')) start('stty', [mac ? '-f' : '-F', tty, 'rows', String(rows), 'cols', String(cols)], { stdio: 'ignore' }).on('error', () => {})
    },
  }
}

/** There our own helper makes the terminal; see native/run-windows.c for the form of what it reads. */
function windows(file: string, args: string[], o: { cwd: string; cols: number; rows: number; env: Record<string, string> }): IPty {
  const helper = windowsRunner()
  const child = start(helper ?? 'zeroth-run.exe', ['--terminal', `${o.cols}x${o.rows}`, '--', file, ...args], { cwd: o.cwd, env: o.env, stdio: 'pipe', windowsHide: true })
  const parcel = (kind: 'd' | 'r', text: string) => { const body = Buffer.from(text), head = Buffer.alloc(5); head.write(kind); head.writeUInt32LE(body.length, 1); if (body.length) child.stdin.write(Buffer.concat([head, body])) }
  child.stdin.on('error', () => {})
  return {
    pid: child.pid ?? -1,
    onData(fn) {
      const d = new StringDecoder('utf8')
      child.stdout.on('data', (b: Buffer) => fn(d.write(b)))
      child.stderr.on('data', (b: Buffer) => fn(b.toString().replaceAll('\n', '\r\n')))
      child.on('error', () => fn('The helper for terminals could not be started on that computer.\r\n'))
    },
    onExit(fn) {
      let over = false
      const done = (exitCode: number) => { if (!over) { over = true; fn({ exitCode }) } }
      child.on('close', (code) => done(code ?? 1))
      child.on('error', () => done(127))
    },
    write: (d) => parcel('d', d),
    resize: (cols, rows) => parcel('r', `${cols}x${rows}`),
  }
}
