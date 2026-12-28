import { execFile, spawn } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

export interface Program { name: string; /** What windows of it are usually called. */ app: string; /** Behind the user's window, where the system can do that. */ open(file?: string, behind?: boolean): void }
const start = (cmd: string, args: string[]) => { const p = spawn(cmd, args, { detached: true, stdio: 'ignore', cwd: homedir() }); p.on('error', () => {}); p.unref() }

/** Words of an Exec line, without the placeholders for files. */
export function execWords(line: string, file?: string): string[] {
  const words = [...line.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]!))
  const out = words.flatMap((w) => (/^%[fFuU]$/.test(w) ? (file ? [file] : []) : /^%[ick]$/.test(w) ? [] : [w.replace(/%%/g, '%')]))
  return file && !words.some((w) => /^%[fFuU]$/.test(w)) ? [...out, file] : out
}

let kept: { at: number; list: Program[] } | undefined
/** The programs with a window that are installed here. */
export async function programs(): Promise<Program[]> {
  if (kept && Date.now() - kept.at < 60_000) return kept.list
  const list = await (process.platform === 'win32' ? onWindows() : process.platform === 'darwin' ? onMac() : onLinux()).catch(() => [])
  list.sort((a, b) => a.name.localeCompare(b.name))
  kept = { at: Date.now(), list }
  return list
}
async function onLinux(): Promise<Program[]> {
  const dirs = [process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share'), ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':'), path.join(homedir(), '.local/share/flatpak/exports/share'), '/var/lib/flatpak/exports/share', '/var/lib/snapd/desktop']
  const found = new Map<string, Program>()
  for (const dir of new Set(dirs)) {
    for (const f of await readdir(path.join(dir, 'applications')).catch(() => [] as string[])) {
      if (!f.endsWith('.desktop') || found.has(f)) continue
      const main = (await readFile(path.join(dir, 'applications', f), 'utf8').catch(() => '')).split(/^\[/m).find((p) => p.startsWith('Desktop Entry]')) ?? ''
      const of = (k: string) => new RegExp(`^${k}\\s*=\\s*(.*)$`, 'm').exec(main)?.[1]?.trim()
      const name = of('Name'), exec = of('Exec')
      if (!name || !exec || of('Type') !== 'Application' || of('NoDisplay') === 'true' || of('Hidden') === 'true' || of('Terminal') === 'true') continue
      found.set(f, { name, app: of('StartupWMClass') ?? path.basename(execWords(exec)[0] ?? f), open: (file) => { const [cmd, ...args] = execWords(exec, file); if (cmd) start(cmd, args) } })
    }
  }
  return [...found.values()]
}
async function onWindows(): Promise<Program[]> {
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress'], { timeout: 20_000, windowsHide: true, maxBuffer: 5e6 })
  return ([] as { Name: string; AppID: string }[]).concat(JSON.parse(stdout)).filter((a) => !/^https?:|uninstall/i.test(`${a.AppID} ${a.Name}`)).map((a) => ({ name: a.Name, app: a.Name, open: () => start('explorer.exe', [`shell:AppsFolder\\${a.AppID}`]) }))
}
async function onMac(): Promise<Program[]> {
  const out: Program[] = []
  for (const dir of ['/Applications', '/System/Applications', path.join(homedir(), 'Applications')]) for (const f of await readdir(dir).catch(() => [] as string[])) if (f.endsWith('.app')) { const name = f.slice(0, -4); out.push({ name, app: name, open: (file, behind) => start('open', [...(behind ? ['-g'] : []), '-a', name, ...(file ? [file] : [])]) }) }
  return out
}
