import { Check, GripVertical } from 'lucide-react'
import { useRef } from 'react'
import type { AppState } from '../../shared/api'
import type { Settings, StatusItem, Thread } from '../../shared/types'
import { type PageProps, Row, Section, Switch, Text } from './SettingsParts'
import { STATUS_ITEMS, StatusLine } from './StatusLine'

/** Something of everything, so that each choice can be seen. */
const SAMPLE = {
  workspace: '/home/me/shop', project: '/home/me/shop', model: { providerId: '', model: 'qwen4-35b' }, effort: 'high', approvalMode: 'auto', took: 94_000, messages: [],
  usage: { promptTokens: 47_300, outputTokens: 820, cached: 45_900, speed: 92 }, goal: { condition: 'The tests pass', status: 'active', turns: 3, maxTurns: 25 },
  plan: [{ step: '', status: 'completed' }, { step: '', status: 'completed' }, { step: '', status: 'pending' }],
} as unknown as Thread

export function LinePage({ draft, set, state }: PageProps & { state: AppState }) {
  const line = draft.statusLine, put = (patch: Partial<Settings['statusLine']>) => set({ statusLine: { ...line, ...patch } })
  // A command of the user's own is shown with what it says about the latest thread here.
  const latest = state.threads.filter((t) => !t.parentId && !t.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0]
  return (
    <>
      <Section>
        <Row label="Show the status line" note="/statusline in the message box does the same"><Switch on={line.on} onChange={(on) => put({ on })} /></Row>
        <Row below label="Preview" note={line.command ? 'For your latest thread' : 'With made-up figures. In a thread, items with nothing to show are left out.'}>
          <div className="line-preview">{(!line.command || latest) && <StatusLine thread={line.command ? { ...SAMPLE, id: latest!.id } : SAMPLE} run={{ status: 'idle' }} window={131_072} sample={{ branch: 'main', files: 3, plus: 48, minus: 12 }} />}</div></Row>
      </Section>
      <Section title="What it shows" note="Drag to change the order, or use the arrow keys on a handle"><LineItems items={line.items} onChange={(items) => put({ items })} /></Section>
      <Section title="Own command">
        <Row below label="Command" note="Writes the line instead of the items above. It gets the facts as JSON on its input, in the same words as in Claude Code, and may use colours and links. It runs with your rights, not in the sandbox."><Text value={line.command} placeholder="~/bin/statusline.sh" onChange={(command) => put({ command: command.trim() })} /></Row>
      </Section>
    </>
  )
}

function LineItems({ items, onChange }: { items: StatusItem[]; onChange(items: StatusItem[]): void }) {
  const dragged = useRef<StatusItem>(undefined), all = [...items, ...(Object.keys(STATUS_ITEMS) as StatusItem[]).filter((k) => !items.includes(k))]
  const move = (k: StatusItem, to: number) => { if (!items.includes(k)) return; const rest = items.filter((x) => x !== k); rest.splice(to, 0, k); onChange(rest) }
  return (
    <div className="customize line-items" role="group" aria-label="What the status line shows">
      {all.map((k, i) => { const [name, note] = STATUS_ITEMS[k], on = items.includes(k); return (
        <div key={k} className="entry" draggable={on} onDragStart={() => { dragged.current = k }} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragged.current && dragged.current !== k) move(dragged.current, Math.min(i, items.length - 1)) }}>
          <button type="button" role="checkbox" aria-checked={on} aria-label={name} className={`round-check ${on ? 'on' : ''}`} onClick={() => onChange(on ? items.filter((x) => x !== k) : [...items, k])}>{on && <Check />}</button><span>{name}</span><small className="grow">{note}</small>
          {on && <button type="button" className="icon" aria-label={`Move ${name}`} title="Drag, or press the arrow keys" onKeyDown={(e) => { const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (by) { e.preventDefault(); move(k, Math.max(0, i + by)) } }}><GripVertical /></button>}
        </div>
      ) })}
    </div>
  )
}
