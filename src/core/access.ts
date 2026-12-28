import { type Dirent, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { FileRule } from '../shared/types'
import type { Inside } from './containers'

/** What commands in the sandbox get besides the project. */
export interface Box {
  files: FileRule[]
  /** Folders outside the project that may be read by the agent's tools. Commands can read most of the disk anyway. */
  reads: string[]
  vars?: Record<string, string>
  /** Commands run in a container of this image instead of the sandbox. */
  container?: string
  /** The lasting container of the project, where commands run that do not leave it. */
  inside?: Inside
  /** Everything, or what the proxy behind this socket lets through; nothing when left out. */
  net?: 'all' | { socket: string; hosts: string[]; socks: boolean }
}

const escape = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&')
/** `*` stays within a folder, `**` does not. */
const glob = (p: string) => escape(p).replace(/\*\*\/?|\*|\?/g, (m) => (m === '*' ? '[^/]*' : m === '?' ? '[^/]' : m === '**' ? '.*' : '(?:.*/)?'))
const full = (p: string, workspace: string) => path.resolve(workspace, p.replace(/^~(?=$|\/)/, homedir()))
const slashes = (p: string) => p.replaceAll('\\', '/')
const isGlob = (p: string) => /[*?]/.test(p)

/** A rule without a slash is about names anywhere in the project; others are about a path and what is below it. */
const regexOf = (rule: FileRule, workspace: string) => (rule.path.includes('/') || rule.path.startsWith('~')
  ? new RegExp(`^${glob(slashes(isGlob(rule.path) ? rule.path.startsWith('/') || rule.path.startsWith('~') ? rule.path.replace(/^~/, homedir()) : `${workspace}/${rule.path}` : full(rule.path, workspace)))}(?:/|$)`)
  : new RegExp(`(?:^|/)${glob(rule.path)}(?:/|$)`))

/** The last rule that fits decides. */
export function accessOf(rules: FileRule[], workspace: string, abs: string): FileRule['access'] | undefined {
  const at = slashes(abs)
  return rules.findLast((r) => r.path.trim() && regexOf(r, slashes(workspace)).test(at))?.access
}

/** Whole folders that a rule opens for writing, which then count as part of the project. */
export const opened = (rules: FileRule[], workspace: string) => rules.filter((r) => r.access === 'write' && !isGlob(r.path) && (r.path.includes('/') || r.path.startsWith('~'))).map((r) => full(r.path, workspace))

/** The places where rules hold, for mounts: each with its access, outer ones first. */
export function places(rules: FileRule[], workspace: string, roots: string[], depth = 5): { path: string; access: FileRule['access'] }[] {
  const out = new Map<string, FileRule['access']>()
  for (const r of rules) if (r.path.trim() && !isGlob(r.path) && (r.path.includes('/') || r.path.startsWith('~'))) out.set(full(r.path, workspace), r.access)
  const names = rules.filter((r) => r.path.trim() && (isGlob(r.path) || !(r.path.includes('/') || r.path.startsWith('~'))))
  if (names.length) {
    const walk = (dir: string, left: number) => {
      let entries: Dirent[]
      try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        if (out.size > 300 || e.name === 'node_modules' || e.name === '.git' || e.isSymbolicLink()) continue
        const abs = path.join(dir, e.name), own = accessOf(names, workspace, abs)
        if (own) out.set(abs, own)
        else if (e.isDirectory() && left) walk(abs, left - 1)
      }
    }
    for (const r of roots) walk(r, depth)
  }
  return [...out].map(([p, access]) => ({ path: p, access })).sort((a, b) => a.path.length - b.path.length)
}
