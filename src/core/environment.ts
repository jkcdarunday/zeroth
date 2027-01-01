import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { ProjectAction, ProjectEnvironment } from '../shared/types'

/** What `.agents/environment.json` of a project suggests. It is only shown; the user takes it over in the settings, as it runs programs. */
export function suggestedEnvironment(project: string): (ProjectEnvironment & { actions?: ProjectAction[] }) | undefined {
  let all: Record<string, any>
  try { all = JSON.parse(readFileSync(path.join(project, '.agents', 'environment.json'), 'utf8')) } catch { return undefined }
  if (!all || typeof all !== 'object') return undefined
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.slice(0, 10_000) : undefined)
  const system = { win32: 'windows', darwin: 'macos' }[process.platform as 'win32'] ?? 'linux'
  const command = (a: any) => text(a?.command) ?? text(a?.command?.[system]) ?? text(a?.command?.default)
  return {
    name: text(all.name) ?? 'From the project', setup: text(all.setup) ?? text(all.setup?.[system]) ?? text(all.setup?.default), container: text(all.container),
    vars: all.variables && typeof all.variables === 'object' ? Object.fromEntries(Object.entries(all.variables).filter((e): e is [string, string] => /^[A-Za-z_]\w*$/.test(e[0]) && typeof e[1] === 'string')) : undefined,
    actions: Array.isArray(all.actions) ? all.actions.filter((a: any) => text(a?.name) && command(a)).slice(0, 20).map((a: any) => ({ name: a.name, command: command(a)!, ...(text(a.icon) && { icon: a.icon }) })) : undefined,
  }
}
