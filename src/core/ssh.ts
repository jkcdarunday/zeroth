import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { type AskSsh, askpass } from './askpass'
import { Wire, type WireHandler } from './wire'

/** Also keeps a name from being read as an option of ssh. */
export const isHostName = (s: string) => /^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/.test(s)

/** Linux inside Windows counts as another computer, written wsl:Ubuntu. */
export const wslOf = (host: string) => /^wsl:([A-Za-z0-9_][A-Za-z0-9_.-]*)$/.exec(host)?.[1]
const wslNames = () => new Promise<string[]>((ok) => execFile('wsl.exe', ['--list', '--quiet'], { encoding: 'buffer', windowsHide: true, timeout: 10_000 }, (e, out) =>
  // It answers in UTF-16, also when it is not installed.
  ok(e ? [] : out.toString(out.includes(0) ? 'utf16le' : 'utf8').split(/\r?\n/).map((l) => `wsl:${l.trim()}`).filter((n) => wslOf(n) && !n.startsWith('wsl:docker-')))))

/** The lines of a configuration with those of the files it includes. */
async function configLines(file: string, depth = 0): Promise<string[]> {
  const out: string[] = []
  for (const line of (await readFile(file, 'utf8').catch(() => '')).split('\n')) {
    const more = /^\s*Include\s+(.+)$/i.exec(line)?.[1]
    if (!more || depth > 5) { out.push(line); continue }
    for (const word of more.match(/"[^"]+"|\S+/g) ?? []) {
      const at = path.resolve(path.join(homedir(), '.ssh'), word.replace(/"/g, '').replace(/^~(?=\/)/, homedir()))
      // Only names of files may hold wildcards here, which is how they are used.
      const like = new RegExp(`^${path.basename(at).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
      const names = /[*?]/.test(path.basename(at)) ? (await readdir(path.dirname(at)).catch(() => [] as string[])).filter((n) => like.test(n)).sort() : [path.basename(at)]
      for (const n of names) out.push(...await configLines(path.join(path.dirname(at), n), depth + 1))
    }
  }
  return out
}
/** Names from ~/.ssh/config, to choose from. */
export async function sshAliases(file = path.join(homedir(), '.ssh', 'config')): Promise<string[]> {
  const linux = process.platform === 'win32' ? await wslNames() : []
  return [...linux, ...new Set((await configLines(file)).flatMap((l) => /^\s*Host\s+(.+)$/i.exec(l)?.[1]?.split(/\s+/) ?? []).filter(isHostName))]
}

// Runs inside single quotes, so it may not contain any.
const starter = (hash: string, size: number) => `umask 077; d="$HOME/.zeroth/server"; f="$d/${hash}.mjs"
case "$(uname)" in Linux|Darwin) ;; MINGW*|MSYS*|CYGWIN*) echo zeroth:windows; exit 1;; *) echo zeroth:not-here; exit 1;; esac
n=$(command -v node || bash -lic "command -v node" </dev/null 2>/dev/null | tail -n1)
[ -n "$n" ] && "$n" -e "process.exit(parseInt(process.versions.node) < 22 ? 1 : 0)" </dev/null || { echo zeroth:no-node; exit 1; }
mkdir -p "$d" || exit 1
if [ ! -f "$f" ]; then echo zeroth:need; head -c ${size} >"$f.tmp" && mv "$f.tmp" "$f" || exit 1; fi; echo zeroth:have
for o in "$d"/*.mjs; do [ "$o" = "$f" ] || rm -f "$o"; done
exec "$n" "$f"`
// Takes the file on Windows, since PowerShell cannot read what comes in: it keeps the input to itself. Without double quotes and dollar signs.
const TAKER = `const fs=require('fs'),f=process.argv[2],n=+process.argv[3],say=s=>fs.writeSync(1,s+String.fromCharCode(10))
if(!fs.existsSync(f)){say('zeroth:need');const b=Buffer.alloc(n);let g=0;while(g<n){const k=fs.readSync(0,b,g,n-g);if(!k)process.exit(1);g+=k}
fs.writeFileSync(f+'.tmp',b);fs.renameSync(f+'.tmp',f)}
say('zeroth:have');process.argv=[process.argv[0],f];import(require('url').pathToFileURL(f).href)`
/** The same for Windows, where there is no sh. Its own streams are handed on untouched. */
const windowsStarter = (hash: string, size: number) => `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
$n=(Get-Command node -CommandType Application -ErrorAction SilentlyContinue|Select-Object -First 1).Source
if(!$n -and (Test-Path "$env:ProgramFiles\\nodejs\\node.exe")){$n="$env:ProgramFiles\\nodejs\\node.exe"}
if(!$n -or [int](& $n -p 'parseInt(process.versions.node)') -lt 22){$o=[Console]::OpenStandardOutput();$b=[Text.Encoding]::ASCII.GetBytes('zeroth:no-node'+[char]10);$o.Write($b,0,$b.Length);$o.Flush();exit 1}
$d=Join-Path $HOME '.zeroth\\server';$f=Join-Path $d '${hash}.mjs';$t=Join-Path $d 'start.cjs';New-Item -ItemType Directory -Force $d|Out-Null
[IO.File]::WriteAllText($t,"${TAKER}")
Get-ChildItem $d -Filter *.mjs|Where-Object{$_.FullName -ne $f}|Remove-Item -Force -ErrorAction SilentlyContinue
$p=New-Object Diagnostics.ProcessStartInfo $n,('"'+$t+'" "'+$f+'" ${size}');$p.UseShellExecute=$false;$q=[Diagnostics.Process]::Start($p);$q.WaitForExit();exit $q.ExitCode`

const SAID: Record<string, string> = {
  'zeroth:not-here': 'Only Linux, macOS and Windows computers can hold projects.',
  'zeroth:no-node': 'Node.js 22 or newer is needed there, and was not found.',
}

function explain(host: string, stderr: string): string {
  const last = stderr.trim().split('\n').pop()?.trim() ?? ''
  if (/Host key verification failed/i.test(stderr)) return `This computer does not know ${host} yet, or its key changed. Connect once with "ssh ${host}" in a terminal and check the key.`
  if (/Permission denied/i.test(stderr)) return `${host} refused to let us in. Check the name, the password or the key with "ssh ${host}" in a terminal.`
  return last ? `Could not connect to ${host}: ${last.slice(0, 300)}` : `The connection to ${host} was closed.`
}

export interface SshLink { wire: Wire; close(): void }
export interface SshOptions { /** Asks the user for passwords and codes. Without it, only keys work. */ ask?: AskSsh; windows?: boolean }

let sockets = ''
/** Not below the temporary folder of macOS, whose path is too long for a socket. */
const controlPath = () => { sockets ||= mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'hk-ssh-')); return `ControlPath=${sockets}/%C` }
/** The connection to a computer carries its ports too, so a password is asked for once. Not kept alive by ssh itself, which would hold on to our streams. */
const shared = () => (process.platform === 'win32' ? [] : ['-o', 'ControlMaster=auto', '-o', controlPath()])
const free = (want: number) => new Promise<number | undefined>((ok) => { const s = createServer(); s.once('error', () => ok(undefined)); s.listen(want, '127.0.0.1', () => { const { port: p } = s.address() as { port: number }; s.close(() => ok(p)) }) })
/** A connection of its own that carries nothing but these ports, each [here, there]. Only keys work, as nobody is asked. */
async function tunnel(host: string, pairs: [number, number][], onEnd: () => void): Promise<{ close(): void }> {
  const child = spawn('ssh', ['-N', '-T', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', ...pairs.flatMap(([a, b]) => ['-L', `127.0.0.1:${a}:127.0.0.1:${b}`]), '--', host], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
  const quit = () => child.kill()
  process.once('exit', quit)
  let stderr = '', over = false
  child.stderr.on('data', (d: Buffer) => { stderr = (stderr + d).slice(-2000) })
  const gone = new Promise<never>((_, no) => { child.on('error', (e) => no(e)); child.on('close', () => { over = true; process.off('exit', quit); onEnd(); no(new Error(explain(host, stderr))) }) })
  gone.catch(() => {})
  const answers = (p: number) => new Promise<boolean>((ok) => { const s = connect(p, '127.0.0.1', () => { s.destroy(); ok(true) }); s.once('error', () => ok(false)) })
  const up = (async () => { for (let i = 0; i < 80 && !over; i++) { if (await answers(pairs[0]![0])) return; await new Promise((r) => setTimeout(r, 250)) } child.kill(); throw new Error(`${host} did not answer in time.`) })()
  await Promise.race([up, gone])
  return { close: quit }
}
/** Ports of other computers that model servers are reached through. Each opens with the first use and closes when nobody used it for a while. */
const ways = new Map<string, { there: Promise<number>; close(): void; rest?: NodeJS.Timeout }>()
export async function wayTo(host: string, url: string): Promise<string> {
  if (!isHostName(host)) throw new Error(`"${host}" is not a name ssh would accept here.`)
  const to = new URL(url), port = Number(to.port) || (to.protocol === 'https:' ? 443 : 80), key = `${host} ${port}`
  let way = ways.get(key)
  if (!way) {
    let close = () => {}
    const made = { there: (async () => { const local = (await free(0))!, t = await tunnel(host, [[local, port]], () => { if (ways.get(key) === made) ways.delete(key) }); close = t.close; return local })(), close: () => close() }
    way = made
    ways.set(key, made)
    made.there.catch(() => { if (ways.get(key) === made) ways.delete(key) })
  }
  const local = await way.there
  clearTimeout(way.rest)
  const mine = way
  // Longer than any answer may take without a word.
  way.rest = setTimeout(() => { if (ways.get(key) === mine) ways.delete(key); mine.close() }, 3_600_000).unref()
  to.hostname = '127.0.0.1'; to.port = String(local)
  return to.href
}
/** Opens several ports at once for a moment, to see what is there. */
export async function peek<T>(host: string, ports: number[], look: (local: number, port: number) => Promise<T>): Promise<T[]> {
  if (!isHostName(host)) throw new Error(`"${host}" is not a name ssh would accept here.`)
  const pairs: [number, number][] = []
  for (const p of ports) pairs.push([(await free(0))!, p])
  const t = await tunnel(host, pairs, () => {})
  try { return await Promise.all(pairs.map(([a, b]) => look(a, b))) } finally { t.close() }
}
/** Makes a port of that computer reachable on this one. */
export async function forwardPort(host: string, port: number, onEnd: () => void): Promise<{ local: number; close(): void }> {
  if (!isHostName(host)) throw new Error('Ports can be reached only on computers over SSH.')
  // The same number, where it is free, keeps addresses in pages right.
  const local = (await free(port)) ?? (await free(0))!
  const spec = `127.0.0.1:${local}:127.0.0.1:${port}`
  if (process.platform !== 'win32') {
    // The connection that is there already takes it on.
    const tell = (what: 'forward' | 'cancel') => new Promise<void>((ok, no) => execFile('ssh', ['-O', what, '-o', controlPath(), '-L', spec, '--', host], { timeout: 15_000 }, (e, _, err) => (e ? no(new Error(explain(host, String(err) || e.message))) : ok())))
    await tell('forward')
    return { local, close: () => { void tell('cancel').catch(() => {}); onEnd() } }
  }
  return { local, ...(await tunnel(host, [[local, port]], onEnd)) }
}
export async function connectSsh(host: string, bundle: string, handler: WireHandler, opts: SshOptions = {}): Promise<SshLink> {
  const wsl = wslOf(host)
  if (!wsl && !isHostName(host)) throw new Error(`"${host}" is not a name ssh would accept here.`)
  const code = await readFile(bundle)
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 24)
  const script = starter(hash, code.length), helper = opts.ask && !wsl ? await askpass(host, async (h, p) => { clearTimeout(timer); try { return await opts.ask!(h, p) } finally { wait() } }) : undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  // The way through wsl.exe is rough on quotes and line breaks, so it gets a text without any.
  const child = wsl ? spawn('wsl.exe', ['--distribution', wsl, '--exec', 'sh', '-c', `set -f;IFS=;a=$(echo ${Buffer.from(`set +f; unset IFS\n${script}`).toString('base64')}|base64 -d);eval $a`], { stdio: 'pipe', windowsHide: true })
    : spawn('ssh', ['-T', ...(helper ? [] : ['-o', 'BatchMode=yes']), '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', ...shared(), '--', host, opts.windows ? `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${Buffer.from(windowsStarter(hash, code.length), 'utf16le').toString('base64')}` : `sh -c '${script}'`], { stdio: 'pipe', windowsHide: true, env: { ...process.env, ...helper?.env } })
  let stderr = ''
  child.stderr.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-4000) })
  child.stdin.on('error', () => {})
  const input = new PassThrough()
  let failure: string | undefined
  const wait = () => { timer = setTimeout(() => { failure = `${host} did not answer in time.`; child.kill() }, 90_000) }
  wait()
  return new Promise<SshLink>((ok, no) => {
    let up = false, said = '', other = false
    const wire: Wire = new Wire(input, child.stdin, {
      ...handler,
      event: (e) => {
        const { type, message } = e as { type: string; message?: string }
        if (type === 'failed') { failure = message; child.kill() }
        else if (type === 'ready') { up = true; clearTimeout(timer); ok({ wire, close: () => { child.stdin.end(); setTimeout(() => child.kill(), 6000).unref() } }) }
        else handler.event?.(e)
      },
    })
    const early = (d: Buffer) => {
      said += d.toString('latin1')
      const word = /zeroth:([a-z-]+)\n/.exec(said)
      if (!word) return
      const key = `zeroth:${word[1]}`
      if (key === 'zeroth:windows') { other = true; return }
      if (SAID[key]) { failure = SAID[key]; return }
      // Nothing more is sent until the file has arrived: head on macOS reads further than it is told, and would swallow it.
      if (key === 'zeroth:need') { said = said.slice(word.index + word[0].length); child.stdin.write(code); return }
      child.stdout.off('data', early)
      child.stdin.write('{"event":{"type":"hello"}}\n')
      input.write(Buffer.from(said.slice(word.index + word[0].length), 'latin1'))
      child.stdout.pipe(input)
    }
    child.stdout.on('data', early)
    child.on('error', () => { clearTimeout(timer); void helper?.close(); no(new Error(wsl ? 'WSL is not installed on this computer.' : 'The program "ssh" is missing on this computer.')) })
    child.on('close', (status) => {
      clearTimeout(timer)
      void helper?.close()
      input.end()
      // Windows: cmd.exe and PowerShell know no "sh", or take the one of Git and drop all but the first line. ssh itself ends with 255 when it could not connect.
      if (!up && !opts.windows && !wsl && !failure && (other || (status !== 255 && status !== null && !said.includes('zeroth:')))) {
        return connectSsh(host, bundle, handler, { ...opts, windows: true }).then(ok, (e: Error) => no(/powershell/i.test(e.message) ? new Error(explain(host, stderr)) : e))
      }
      if (!up) no(new Error(failure ?? explain(host, stderr)))
    })
  })
}
