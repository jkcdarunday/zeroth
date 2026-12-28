import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { CommandRule, FileRule, ProjectSettings } from '../shared/types'

const MODES = ['read-only', 'ask', 'auto', 'never'], EFFORTS = ['default', 'low', 'high', 'xhigh']
type Own = Pick<ProjectSettings, 'approvalMode' | 'effort'> & { rules: CommandRule[]; files: FileRule[] }

/**
 * `.agents/settings.json` of a trusted project. It can only make things stricter: anyone who can change
 * the repository, the agent among them, could otherwise give the agent more than the user did.
 */
export function projectFile(project: string): Own {
  const own: Own = { rules: [], files: [] }
  let all: Record<string, unknown>
  try { all = JSON.parse(readFileSync(path.join(project, '.agents', 'settings.json'), 'utf8')) } catch { return own }
  if (!all || typeof all !== 'object') return own
  if (MODES.includes(all.permissions as string)) own.approvalMode = all.permissions as Own['approvalMode']
  if (EFFORTS.includes(all.effort as string)) own.effort = all.effort as Own['effort']
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').slice(0, 200) : [])
  for (const r of list(all.rules)) {
    const prefix = typeof r.command === 'string' ? r.command.trim().split(/\s+/).filter(Boolean) : []
    if (prefix.length && (r.action === 'ask' || r.action === 'deny')) own.rules.push({ action: r.action, prefix, project, ...(typeof r.reason === 'string' && { reason: r.reason.slice(0, 300) }) })
  }
  for (const f of list(all.files)) if (typeof f.path === 'string' && f.path.trim() && !path.isAbsolute(f.path) && !f.path.startsWith('~') && (f.access === 'read' || f.access === 'none')) own.files.push({ path: f.path.trim(), access: f.access })
  return own
}
