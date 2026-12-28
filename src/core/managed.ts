import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Settings } from '../shared/types'

/** Where an administrator can put settings that hold for everyone on this computer. */
export const managedFile = () => (process.platform === 'win32' ? path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'zeroth', 'managed.json') : process.platform === 'darwin' ? '/Library/Application Support/zeroth/managed.json' : '/etc/zeroth/managed.json')

export type Managed = Partial<Settings>
export async function loadManaged(file = managedFile()): Promise<Managed> {
  const text = await readFile(file, 'utf8').catch(() => undefined)
  if (text === undefined) return {}
  const all = JSON.parse(text) as unknown
  if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error(`${file} must hold a JSON object.`)
  return all as Managed
}
const isGroup = (v: unknown): v is object => !!v && typeof v === 'object' && !Array.isArray(v)
/** Lays them over the user's own. Lists replace the user's list; groups are joined one level deep. */
export const withManaged = (s: Settings, managed: Managed): Settings =>
  ({ ...s, ...Object.fromEntries(Object.entries(managed).map(([k, v]) => [k, isGroup(v) && isGroup(s[k as keyof Settings]) ? { ...(s[k as keyof Settings] as object), ...v } : v])) })
