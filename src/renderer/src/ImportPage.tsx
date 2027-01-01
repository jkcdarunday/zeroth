import { useEffect, useState } from 'react'
import type { ImportItem, ImportSource, Settings } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { Row, Section, Switch } from './SettingsParts'

const KINDS: Record<ImportItem['kind'], string> = { instructions: 'Instructions', skill: 'Skills', command: 'Commands', agent: 'Subagents', mcp: 'MCP servers', hook: 'Hooks', project: 'Projects', memory: 'Notes', plugin: 'Plugins', setting: 'Settings', thread: 'Threads of the last 30 days' }
/** Those that come over without a click. */
const CALM = ['skill', 'command', 'agent', 'memory', 'thread'] as const
const SOURCES: ImportSource[] = ['Claude Code', 'Claude Cowork', 'Codex', 'Cursor', 'Gemini CLI', 'Antigravity']

/** What other agents on this computer have, to choose from. */
export function ImportPage({ draft, set }: { draft: Settings; set(p: Partial<Settings>): void }) {
  const [items, setItems] = useState<ImportItem[]>()
  const [on, setOn] = useState<Set<string>>(new Set())
  const [said, setSaid] = useState<string>()
  const [busy, setBusy] = useState(false)
  const load = () => api.importable().then(setItems, (e: Error) => { setItems([]); setSaid(e.message) })
  useEffect(() => { void load() }, [])
  const change = (ids: string[], add: boolean) => setOn((o) => { const n = new Set(o); for (const i of ids) if (add) n.add(i); else n.delete(i); return n })
  const take = async () => {
    setBusy(true)
    try {
      const r = await api.importItems([...on])
      setSaid([`${r.done.length} taken over.`, ...r.problems].join(' '))
      setOn(new Set())
      await load()
    } catch (e) { setSaid((e as Error).message) }
    setBusy(false)
  }
  const past = items?.filter((i) => i.taken) ?? []
  const there = SOURCES.filter((s) => items?.some((i) => i.source === s))
  return (
    <>
      <Section title="Keep in step" note="New skills, commands, subagents, notes and threads come over at every start. Servers, hooks and instructions only when you choose them below.">
        {SOURCES.map((source) => <Row key={source} label={source}>{draft.importFrom.includes(source) && <MenuButton arrow label={`What comes over from ${source}`} items={() => CALM.map((k) => { const not = draft.importNot[source] ?? [], off = not.includes(k); return { label: KINDS[k], on: !off, run: () => set({ importNot: { ...draft.importNot, [source]: off ? not.filter((x) => x !== k) : [...not, k] } }) } })}>{(draft.importNot[source] ?? []).length ? `${CALM.length - draft.importNot[source]!.length} kinds` : 'Everything'}</MenuButton>}<Switch label={`Take over new things of ${source} at every start`} on={draft.importFrom.includes(source)} onChange={(on) => set({ importFrom: on ? [...draft.importFrom, source] : draft.importFrom.filter((x) => x !== source) })} /></Row>)}
      </Section>
      <Section title="Choose what to take over" note="Copies are made; the other programs keep everything as it is. Servers can hold keys, which come along. Hooks arrive switched off, because they are given other input here."
        actions={<Button type="button" kind="primary" disabled={busy || !on.size} onClick={() => void take()}>{busy ? 'Taking over…' : `Take over ${on.size || ''}`}</Button>}>
        {said && <small role="status">{said}</small>}
        {!items ? <small className="nothing">Looking…</small> : !there.length && <small className="nothing">Nothing of these programs was found on this computer.</small>}
        {past.length > 0 && <details className="imports"><summary>Taken over before <small>{past.length}</small></summary><small>{there.flatMap((x) => { const n = past.filter((i) => i.source === x).length; return n ? [`${x}: ${n}`] : [] }).join(', ')}</small></details>}
        {items && there.map((source) => (
          <div key={source} className="imports"><h3>{source}</h3>
            {(Object.keys(KINDS) as ImportItem['kind'][]).map((kind) => {
              const list = items.filter((i) => i.source === source && i.kind === kind), open = list.filter((i) => !i.taken).map((i) => i.id)
              return list.length > 0 && <details key={kind}><summary><input type="checkbox" aria-label={`${KINDS[kind]} of ${source}`} disabled={!open.length} checked={open.length > 0 && open.every((i) => on.has(i))} onChange={(e) => change(open, e.target.checked)} /> {KINDS[kind]} <small>{list.length}{open.length < list.length ? `, ${list.length - open.length} already here` : ''}</small></summary>
                {list.map((i) => <label key={i.id} className="check"><input type="checkbox" disabled={i.taken} checked={!!i.taken || on.has(i.id)} onChange={(e) => change([i.id], e.target.checked)} /><span>{i.name} {i.detail && <small>{i.detail}</small>}</span></label>)}</details>
            })}
          </div>
        ))}
      </Section>
    </>
  )
}
