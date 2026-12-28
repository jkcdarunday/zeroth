import { existsSync } from 'node:fs'
import path from 'node:path'

const folder = process.platform !== 'win32' ? undefined
  : [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
      .flatMap((d) => (d ? [path.join(d, 'Git')] : [])).find((d) => existsSync(d))

/** A program of Git for Windows, which is not always on the path. Elsewhere, and without it, just the name. */
export function gitTool(name: 'git' | 'bash' | 'grep'): string {
  const file = folder && path.join(folder, { git: 'cmd/git.exe', bash: 'bin/bash.exe', grep: 'usr/bin/grep.exe' }[name])
  return file && existsSync(file) ? file : name
}

let brought: string | undefined
/** On computers reached over SSH the helper comes along in the file of the server. */
export const setWindowsRunner = (file: string) => { brought = file }
/** Runs a command so that ending it also ends what it started; see native/run-windows.c. Undefined outside the Windows package. */
export const windowsRunner = (): string | undefined => {
  const file = process.platform === 'win32' && process.resourcesPath ? path.join(process.resourcesPath, 'zeroth-run.exe') : brought
  return file && existsSync(file) ? file : undefined
}

/** What a new terminal starts. SHELL is no help on Windows: Git Bash sets it to a path that only it understands. */
export function userShell(): string {
  if (process.platform !== 'win32') return process.env.SHELL || 'bash'
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(powershell) ? powershell : process.env.ComSpec ?? 'cmd.exe'
}
