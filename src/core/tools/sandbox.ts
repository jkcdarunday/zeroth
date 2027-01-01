import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { withHelpers } from '../helpers'
import type { Settings } from '../../shared/types'
import { type Box, places } from '../access'
import { endJob } from '../containers'
import { findPrivate } from '../privateFiles'
import { gitTool, windowsRunner } from '../windows'

/** Places with keys and passwords, which commands in the sandbox see as empty. */
const SECRETS = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.config/gcloud', '.config/gh', '.local/share/keyrings', '.password-store', '.mozilla', '.config/google-chrome', '.config/chromium',
  '.git-credentials', '.netrc', '.npmrc', '.pypirc']
let extraSecrets: string[] = []
/** Adds places to hide, such as the app's own data folder. */
export const hideFromSandbox = (paths: string[]) => { extraSecrets = paths }

/** Which variables of the environment commands get: what does not look like a password, everything, or next to nothing. */
let env: Settings['commandEnv'] = { pass: 'safe', keep: [], drop: [], set: {} }
export const setSandboxEnv = (e: typeof env) => { env = e }

export type SandboxLevel = 'read-only' | 'workspace-write' | 'none'

let supported: Promise<boolean> | undefined
/** On Windows, when the user wants it: commands may write in the project only. Reading and the network stay open there. */
let writesOnly = false
export const setWindowsSandbox = (on: boolean) => { if (process.platform === 'win32' && on !== writesOnly) { writesOnly = on; supported = undefined } }
export const onlyWrites = () => writesOnly
/** Runs commands: bash, or on Windows without Git for Windows, PowerShell. */
export function shellArgv(command: string): [string, string[]] {
  if (process.platform !== 'win32') return ['bash', ['-c', command]]
  const bash = gitTool('bash'), run = windowsRunner()
  const argv = bash !== 'bash' ? [bash, '-c', command] : powershell(command)
  return run ? [run, argv] : [argv[0]!, argv.slice(1)]
}

const powershell = (command: string) => ['powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command]
/** What the agent's own commands run in. Git Bash cannot start with the limits of the sandbox, and one shell for all is less confusing. */
const agentArgv = (command: string): [string, string[]] => { const run = writesOnly && windowsRunner(); return run ? [run, powershell(command)] : shellArgv(command) }
export const agentShell = () => (/powershell/i.test([agentArgv('')[0], ...agentArgv('')[1]].join(' ')) ? 'PowerShell' : 'bash')

/** The arguments of native/run-windows.c. */
function windowsBox(level: SandboxLevel, workspace: string, command: string, folders: string[], box?: Box): [string, string[]] {
  const run = windowsRunner()
  if (!run) throw new Error('The program that limits commands is missing. Install Zeroth again.')
  const roots = level === 'workspace-write' ? [workspace, ...folders.filter((f) => existsSync(f))] : [], rules = box ? places(box.files, workspace, [workspace, ...folders]).filter((p) => existsSync(p.path)) : []
  const keep = [...roots.map((r) => path.join(r, '.git')).filter((p) => existsSync(p)), ...rules.filter((p) => p.access !== 'write').map((p) => p.path)]
  return [run, ['--sandbox', '--temp', path.join(tmpdir(), 'zeroth-sandbox'), ...[...roots, ...(level === 'workspace-write' ? rules.filter((p) => p.access === 'write').map((p) => p.path) : [])].flatMap((r) => ['--write', r]), ...keep.flatMap((k) => ['--keep', k]), '--', ...powershell(command)]]
}
/** Only trusted after it was seen to hold back a write. */
async function windowsWorks(): Promise<boolean> {
  const inside = mkdtempSync(path.join(homedir(), '.zeroth-probe-')), outside = mkdtempSync(path.join(homedir(), '.zeroth-probe-'))
  const tried = (dir: string) => new Promise<number>((r) => { const [file, args] = windowsBox('workspace-write', inside, `Set-Content -LiteralPath '${path.join(dir, 'a').replaceAll("'", "''")}' x -ErrorAction Stop`, []); spawn(file, args, { stdio: 'ignore', windowsHide: true }).on('error', () => r(-1)).on('close', (c) => r(c ?? -1)) })
  try { return (await tried(inside)) === 0 && existsSync(path.join(inside, 'a')) && (await tried(outside)) !== 0 && !existsSync(path.join(outside, 'a')) }
  finally { for (const d of [inside, outside]) rmSync(d, { recursive: true, force: true }) }
}

/** Stops a program and everything it started. It must have been started detached, except on Windows. */
export function killTree(pid: number | undefined, signal: NodeJS.Signals = 'SIGKILL') {
  if (!pid) return
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => {})
  else try { process.kill(-pid, signal) } catch {}
}

/** Rules for macOS' own sandbox. Like ours on Linux: read most, write in the project, no network. */
export function seatbelt(level: SandboxLevel, roots: string[], hidden: string[], temp = tmpdir(), rules: { path: string; access: string }[] = [], net = false): string {
  const real = (p: string) => { try { return realpathSync(p) } catch { return p } }
  const q = (p: string) => JSON.stringify(real(p))
  const sub = (list: string[]) => list.map((p) => `(subpath ${q(p)})`).join(' ')
  const writable = level === 'workspace-write' ? [...roots, temp, '/tmp', '/var/tmp'] : [temp, '/tmp']
  // Later rules win. A project inside a hidden folder stays visible, a hidden folder inside a project hidden.
  const around = hidden.filter((h) => roots.some((r) => contains(real(h), real(r)))), rest = hidden.filter((h) => !around.includes(h))
  return ['(version 1)', '(deny default)', '(allow process-exec process-fork)', '(allow signal (target same-sandbox))', '(allow process-info* (target same-sandbox))', '(allow sysctl-read)', '(allow pseudo-tty)',
    '(allow file-read* file-ioctl)', `(allow file-write* ${sub(writable)} (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+$"))`,
    '(allow ipc-posix-sem)', '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.logger") (global-name "com.apple.trustd.agent"))',
    ...(around.length ? [`(deny file-read* file-write* ${sub(around)})`, `(allow file-read* ${sub(roots)})`, ...(level === 'workspace-write' ? [`(allow file-write* ${sub(roots)})`] : [])] : []),
    // Hooks in .git run outside the sandbox later.
    `(deny file-write* ${sub(roots.map((r) => path.join(real(r), '.git')))})`,
    ...(rest.length ? [`(deny file-read* file-write* ${sub(rest)})`] : []),
    ...rules.map((r) => (r.access === 'none' ? `(deny file-read* file-write* ${sub([r.path])})` : r.access === 'read' ? `(deny file-write* ${sub([r.path])})` : level === 'workspace-write' ? `(allow file-read* file-write* ${sub([r.path])})` : `(allow file-read* ${sub([r.path])})`)),
    ...(net ? ['(allow network*)', '(allow system-socket)'] : [])].join('\n')
}

/** Only trusted after it was seen to hold back a write outside the project and a connection. */
async function seatbeltWorks(): Promise<boolean> {
  const inside = mkdtempSync(path.join(homedir(), '.zeroth-probe-')), outside = mkdtempSync(path.join(homedir(), '.zeroth-probe-'))
  const tried = (command: string) => new Promise<number>((r) => spawn('/usr/bin/sandbox-exec', ['-p', seatbelt('workspace-write', [inside], []), 'bash', '-c', command], { stdio: 'ignore' }).on('error', () => r(-1)).on('close', (c) => r(c ?? -1)))
  try {
    return (await tried(`echo x >'${inside}/a' && cat '${inside}/a'`)) === 0 && (await tried(`echo x >'${outside}/a'`)) > 0 && !existsSync(path.join(outside, 'a')) && (await tried('exec 3<>/dev/tcp/1.1.1.1/443')) > 0
  } finally { for (const d of [inside, outside]) rmSync(d, { recursive: true, force: true }) }
}

/** True when bubblewrap exists and this kernel lets us create namespaces, or macOS' sandbox holds. */
export function sandboxAvailable(): Promise<boolean> {
  return (supported ??= new Promise((resolve) => {
    if (process.platform === 'darwin') return resolve(seatbeltWorks().catch(() => false))
    if (process.platform === 'win32') return resolve(writesOnly ? windowsWorks().catch(() => false) : false)
    if (process.platform !== 'linux') return resolve(false)
    const p = spawn('bwrap', [...baseArgs(), '--', 'true'], { stdio: 'ignore' })
    p.on('error', () => resolve(false))
    p.on('close', (code) => resolve(code === 0))
  }))
}

function baseArgs(net = false): string[] {
  // Sockets keep working through a read-only mount and without a network. Those in /run lead to the
  // user's session bus, Docker and key agents, any of which would run commands outside.
  const run = ['--tmpfs', '/run']
  if (existsSync('/run/current-system')) run.push('--ro-bind', '/run/current-system', '/run/current-system') // NixOS keeps its programs there
  if (net) {
    // The names of hosts are looked up through a file that often lies in /run.
    try { const at = path.dirname(realpathSync('/etc/resolv.conf')); if (at.startsWith('/run/')) run.push('--ro-bind', at, at) } catch {}
  }
  return ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', ...run,
    '--unshare-pid', '--unshare-ipc', ...(net ? [] : ['--unshare-net']), '--die-with-parent', '--new-session']
}

const contains = (outer: string, inner: string) => inner === outer || inner.startsWith(outer + path.sep)

/** `folders` are further project folders, treated like the workspace. */
export function sandboxArgv(level: SandboxLevel, workspace: string, command: string, folders: string[] = [], box?: Box): [string, string[]] {
  if (level === 'none') return agentArgv(command)
  if (box?.inside && level === 'workspace-write') return box.inside.argv(command, false, box.vars)
  if (box?.container) return container(level, workspace, command, folders, box)
  if (process.platform === 'win32') return windowsBox(level, workspace, command, folders, box)
  const net = level === 'workspace-write' ? box?.net : undefined
  const shell = ['bash', '-c', command]
  if (process.platform === 'darwin') {
    const roots = [workspace, ...folders.filter((f) => existsSync(f))]
    const hidden = [...SECRETS.map((x) => path.join(homedir(), x)), path.join(homedir(), 'Library/Keychains'), ...extraSecrets, ...roots.flatMap((r) => findPrivate(r))]
    return ['/usr/bin/sandbox-exec', ['-p', seatbelt(level, roots, hidden, undefined, box ? places(box.files, workspace, roots) : [], net === 'all'), ...shell]]
  }
  const args = baseArgs(net === 'all')
  const roots = [workspace, ...folders.filter((f) => existsSync(f))]
  const hide = (p: string) => {
    const info = statSync(p, { throwIfNoEntry: false })
    if (info) args.push(...(info.isDirectory() ? ['--tmpfs', p] : ['--ro-bind', '/dev/null', p]))
  }
  const secrets = [...SECRETS.map((x) => path.join(homedir(), x)), ...extraSecrets]
  // Later mounts cover earlier ones. A project inside a hidden folder has to stay visible, and a
  // hidden folder inside a project (such as the home folder itself) has to stay hidden.
  const around = secrets.filter((p) => roots.some((r) => contains(p, r)))
  around.forEach(hide)
  for (const root of roots) {
    args.push(level === 'workspace-write' ? '--bind' : '--ro-bind', root, root)
    // Hooks in .git run outside the sandbox later, so the agent may not edit it unasked.
    const git = path.join(root, '.git')
    if (level === 'workspace-write' && existsSync(git)) args.push('--ro-bind', git, git)
  }
  secrets.filter((p) => !around.includes(p)).forEach(hide)
  roots.flatMap((r) => findPrivate(r)).forEach(hide)
  for (const p of box ? places(box.files, workspace, roots) : []) {
    if (p.access === 'none') hide(p.path)
    else if (existsSync(p.path)) args.push(p.access === 'write' && level === 'workspace-write' ? '--bind' : '--ro-bind', p.path, p.path)
  }
  if (net && net !== 'all') {
    args.push('--ro-bind', net.socket, '/run/zeroth-net.sock')
    for (const name of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY']) args.push('--setenv', name, 'http://127.0.0.1:47699')
    // Only when ports beside those of the web are open: some programs stop when they see a kind of proxy they do not know.
    if (net.socks) for (const name of ['all_proxy', 'ALL_PROXY']) args.push('--setenv', name, 'socks5h://127.0.0.1:47699')
    args.push('--setenv', 'no_proxy', 'localhost,127.0.0.1', '--setenv', 'NO_PROXY', 'localhost,127.0.0.1', '--setenv', 'NODE_USE_ENV_PROXY', '1')
    shell.splice(0, 3, 'bash', '-c', `socat TCP-LISTEN:47699,fork,bind=127.0.0.1 UNIX-CONNECT:/run/zeroth-net.sock </dev/null >/dev/null 2>&1 &
for _ in {1..50}; do (exec 3<>/dev/tcp/127.0.0.1/47699) 2>/dev/null && break; sleep 0.02; done
exec bash -c "$1"`, 'bash', command)
  }
  args.push('--chdir', workspace, '--', ...shell)
  return ['bwrap', args]
}

/** What a command is started with. The programs for containers need all of it, and pass on only the variables that are meant. */
export const commandEnv = (level: SandboxLevel, box: Box): NodeJS.ProcessEnv => (box.inside && level === 'workspace-write' ? { ...process.env, ...box.vars } : sandboxEnv(level, box.vars))
const PRIVATE_NAME = /KEY|TOKEN|SECRET|PASSW|CREDENTIAL|_AUTH|SOCK|DBUS/i
/** Environment for sandboxed commands, without variables that look like passwords or lead to other programs. */
export const sandboxEnv = (level: SandboxLevel, vars?: Record<string, string>): NodeJS.ProcessEnv => ({ ...envFor(level), ...vars })
function envFor(level: SandboxLevel): NodeJS.ProcessEnv {
  if (level === 'none') return withHelpers({ ...process.env, ...env.set })
  const named = (list: string[], name: string) => list.some((p) => new RegExp(`^${p.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`, 'i').test(name))
  const passes = (name: string) => !named(env.drop, name) && (named(env.keep, name) || (env.pass === 'none' ? /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_.*|TERM|TZ|TMPDIR)$/.test(name) : env.pass === 'all' || !PRIVATE_NAME.test(name)))
  return withHelpers({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => passes(name))), ...env.set })
}

/** The same limits with a container: the project, no more of the disk, and the network only when everything is open. */
function container(level: SandboxLevel, workspace: string, command: string, folders: string[], box: Box): [string, string[]] {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean), program = ['podman', 'docker'].find((p) => dirs.some((d) => existsSync(path.join(d, p))))
  if (!program) throw new Error('This project runs commands in a container, but neither podman nor docker is installed here.')
  if (box.container!.startsWith('./')) throw new Error(`${box.container} is only used for the lasting container of the project, not for threads that only read.`)
  const mode = level === 'workspace-write' ? '' : ':ro', user = process.getuid && program === 'docker' ? ['--user', `${process.getuid()}:${process.getgid!()}`] : program === 'podman' ? ['--userns=keep-id'] : []
  const mounts = [workspace, ...folders].flatMap((d) => ['-v', `${d}:${d}${mode}`])
  const covers = places(box.files, workspace, [workspace, ...folders]).filter((p) => existsSync(p.path)).flatMap((p) => (p.access === 'none' ? (statSync(p.path).isDirectory() ? ['--tmpfs', p.path] : ['-v', `/dev/null:${p.path}:ro`]) : p.access === 'read' ? ['-v', `${p.path}:${p.path}:ro`] : []))
  const git = existsSync(path.join(workspace, '.git')) && mode === '' ? ['-v', `${path.join(workspace, '.git')}:${path.join(workspace, '.git')}:ro`] : []
  return [program, ['run', '--rm', '-i', '--init', '--cap-drop=ALL', '--security-opt', 'no-new-privileges', '--network', level === 'workspace-write' && box.net === 'all' ? 'bridge' : 'none', ...user, ...mounts, ...git, ...covers, '-w', workspace, ...Object.keys(box.vars ?? {}).flatMap((k) => ['-e', k]), box.container!, 'sh', '-c', command]]
}

/** A command that nobody waits for any more. Whoever takes it gets its further output, and has to stop it. */
export interface Left { pid?: number; argv: [string, string[]]; onOutput(take: (text: string) => void): void; exited: Promise<number> }
export interface ExecResult { output: string; code: number | null; timedOut: boolean; left?: Left }
/** What is nearly done is still waited for when the user writes. */
const NEARLY = 1000

export function exec(
  argv: [string, string[]],
  opts: { cwd: string; signal: AbortSignal; timeoutMs: number; maxBytes?: number; env?: NodeJS.ProcessEnv; /** Ends the waiting, but not the command. */ leave?: AbortSignal },
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    // Own process group, so stopping also kills grandchildren.
    const child = spawn(argv[0], argv[1], { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true })
    const max = opts.maxBytes ?? 200_000
    let output = ''
    let timedOut = false
    const onData = (text: string) => {
      output += text
      if (output.length > 2 * max) output = output.slice(0, max / 2) + '\n[...]\n' + output.slice(-max / 2)
    }
    let take = (text: string) => onData(text)
    const hear = (d: Buffer) => take(d.toString())
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    const kill = () => { killTree(child.pid); endJob(argv) }
    const timer = setTimeout(() => { timedOut = true; kill() }, opts.timeoutMs)
    opts.signal.addEventListener('abort', kill, { once: true })
    let soon: ReturnType<typeof setTimeout> | undefined
    const leave = () => { soon = setTimeout(() => {
      if (opts.signal.aborted || timedOut) return
      cleanup()
      resolve({ output, code: null, timedOut: false, left: { pid: child.pid, argv, onOutput: (f) => { take = f }, exited: new Promise((done) => child.on('close', (code) => done(code ?? 1))) } })
    }, NEARLY) }
    const cleanup = () => { clearTimeout(timer); clearTimeout(soon); opts.signal.removeEventListener('abort', kill); opts.leave?.removeEventListener('abort', leave) }
    if (opts.leave?.aborted) leave()
    else opts.leave?.addEventListener('abort', leave, { once: true })
    child.on('error', (e) => { cleanup(); reject(e) })
    child.on('close', (code) => { cleanup(); resolve({ output, code, timedOut }) })
    if (opts.signal.aborted) kill()
  })
}
