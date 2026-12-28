import type { Api } from '../../shared/api'
import type { Settings, ThreadMeta } from '../../shared/types'

type Call = [method: 'updateThread' | 'setArchived', args: unknown[]]
export interface Step { what: string; at: number; back: Call[]; again: Call[]; before?: Partial<Settings>; after?: Partial<Settings> }
let done: Step[] = [], undone: Step[] = [], quiet = false
let metas: ThreadMeta[] = []
export const knowThreads = (all: ThreadMeta[]) => { metas = all }

function add(s: Omit<Step, 'at'>) {
  if (quiet) return
  undone = []
  const last = done.at(-1), at = Date.now()
  // Archiving a whole project, say, is one action.
  if (last && at - last.at < 400) Object.assign(last, { at, back: [...s.back, ...last.back], again: [...last.again, ...s.again], before: { ...s.before, ...last.before }, after: { ...last.after, ...s.after } })
  else done = [...done, { ...s, at }].slice(-50)
}
/** Sees every call of the window, and remembers how to take back those that arrange threads. */
export function note(method: keyof Api, args: unknown[]) {
  const t = metas.find((x) => x.id === args[0])
  if (!t) return
  if (method === 'setArchived' && !!t.archived !== args[1]) add({ what: args[1] ? 'archiving' : 'taking out of the archive', back: [['setArchived', [t.id, !args[1]]]], again: [['setArchived', [t.id, args[1]]]] })
  if (method !== 'updateThread') return
  const p = args[1] as { title?: string; pinned?: boolean }
  for (const [k, what] of [['title', 'renaming'], ['pinned', p.pinned ? 'pinning' : 'unpinning']] as const)
    if (k in p && (p[k] ?? false) !== (t[k] ?? false)) add({ what, back: [['updateThread', [t.id, { [k]: t[k] ?? false }]]], again: [['updateThread', [t.id, { [k]: p[k] }]]] })
}
const KEYS = ['sidebar', 'projects', 'recentWorkspaces'] as const
export function noteSettings(before: Settings, patch: Partial<Settings>) {
  const keys = KEYS.filter((k) => k in patch)
  if (keys.length) add({ what: keys.includes('recentWorkspaces') ? 'the change to the projects' : keys.includes('projects') ? 'the change to the project' : 'the change to the sidebar', back: [], again: [], before: Object.fromEntries(keys.map((k) => [k, before[k]])), after: Object.fromEntries(keys.map((k) => [k, patch[k]])) })
}
/** Takes the last action back, or with `again` does it once more. Returns what it was. */
export async function step(again: boolean, call: (c: Call) => Promise<unknown>, save: (p: Partial<Settings>) => Promise<void>): Promise<string | undefined> {
  const s = (again ? undone : done).at(-1)
  if (!s) return
  quiet = true
  try {
    for (const c of again ? s.again : s.back) await call(c)
    const p = again ? s.after : s.before
    if (p && Object.keys(p).length) await save(p)
  } finally { quiet = false }
  if (again) { undone = undone.slice(0, -1); done = [...done, { ...s, at: 0 }] } else { done = done.slice(0, -1); undone = [...undone, s] }
  return s.what
}
