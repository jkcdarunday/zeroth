import { Check, Code, MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ExtensionInfo, ImportItem, Settings, ShippedExtension } from '../../shared/types'
import { Mark } from './Mark'
import type { ModelsByProvider } from './App'
import { api } from './api'
import { Button } from './Button'
import { AddByAddress, FoundServers } from './FoundServers'
import { manageModels } from './Pickers'
import { Coming, RunHere } from './RunHere'

type Step = 'Your work' | 'Your models' | 'Your setup' | 'First task'
const TASKS: Record<Settings['layout'], [string, string][]> = {
  full: [['Explain a project to me', 'Read this project and explain to me what it does, how it is built up and where to begin.'], ['Find a bug', 'Look for a likely bug in this project. Show me where it is and how you would mend it, before you change anything.'], ['Write tests', 'Find an important part of this project that has no tests and write some for it.']],
  simple: [['Sum up documents', 'Read the documents in this folder and sum up each of them in a few lines.'], ['Plan something', 'Help me plan something. Ask me what it is about, one question at a time.'], ['Make a table', 'Make a spreadsheet from what is in this folder. Ask me first which columns I want.']],
}

/** The first minutes: what kind of work, whether a model answers, what to bring along. */
export function Welcome({ settings, models, extensions, shipped, away, onSave, onReload, onFolder, onChat, onError }: {
  settings: Settings; models: ModelsByProvider; extensions: ExtensionInfo[]; shipped: ShippedExtension[]; /** Another page is in front, and leads back here. */ away: boolean; onSave(p: Partial<Settings>): Promise<void>; onReload(): void
  onFolder(text?: string): void; onChat(text?: string): void; onError(e: unknown): void
}) {
  const [at, setAt] = useState<Step>('Your work'), [looks, setLooks] = useState(0), [items, setItems] = useState<ImportItem[]>(), [said, setSaid] = useState(''), [busy, setBusy] = useState(false), [typing, setTyping] = useState(false)
  useEffect(() => { api.importable().then(setItems, () => setItems([])) }, [])
  const done = (go?: () => void) => void onSave({ welcomed: true }).then(go, onError)
  // Hooks and servers run programs, so those are chosen one by one in the settings.
  const calm = (items ?? []).filter((i) => !i.taken && i.kind !== 'hook' && i.kind !== 'mcp')
  const sources = [...new Set(calm.map((i) => i.source))]
  // Most people have nothing to bring along, and are not asked.
  const steps: Step[] = ['Your work', 'Your models', ...(calm.length || said || at === 'Your setup' ? ['Your setup' as const] : []), 'First task'], place = steps.indexOf(at)
  const bring = async (source: string) => {
    setBusy(true)
    try { const r = await api.importItems(calm.filter((i) => i.source === source).map((i) => i.id)); setSaid([`${r.done.length} taken over.`, ...r.problems].join(' ')); setItems(await api.importable()) } catch (e) { onError(e) }
    setBusy(false)
  }
  // Those that do not answer are left out: most people have none.
  const servers = settings.providers.filter((p) => p.kind !== 'qvac' && p.options.run !== 'start' && models[p.id]?.models.length), found = settings.providers.some((p) => models[p.id]?.models.length)
  return (
    <div className="welcome" role="dialog" aria-label="Welcome" hidden={away}>
      <Mark /><ol className="welcome-steps">{steps.map((s, i) => <li key={s} className={i === place ? 'on' : i < place ? 'past' : ''} aria-current={i === place ? 'step' : undefined}>{s}</li>)}</ol>
      <div className="welcome-body">
      {at === 'Your work' && <><h1>What will you use Zeroth for?</h1>
        <div className="welcome-cards">{([['full', <Code />, 'Programming', 'Projects, changes, terminals and git at hand'], ['simple', <MessageCircle />, 'Everyday work', 'Documents, research and questions, with less around them']] as const).map(([k, icon, name, note]) =>
          <button key={k} aria-pressed={settings.layout === k} className={settings.layout === k ? 'on' : ''} onClick={() => void onSave({ layout: k }).catch(onError)}>{icon}<strong>{name}</strong><small>{note}</small></button>)}</div></>}
      {at === 'Your models' && <><h1>{found ? 'Your models are ready' : 'Let Zeroth run your models'}</h1><p>{found ? 'You can go on, or let Zeroth run models itself too.' : 'The models run on this computer, and no server is needed.'}</p>
        <RunHere {...{ settings, shipped, onSave }} onChoose={manageModels} />
        <div className="own-servers" role="group" aria-label="Your own servers">
          {servers.map((p) => <div key={p.id} className="row"><Check className="good" /><span className="grow"><strong translate="no">{p.name}</strong><small>{`${models[p.id]!.models.length} model${models[p.id]!.models.length > 1 ? 's' : ''}`}</small></span></div>)}
          <FoundServers key={looks} plain {...{ models, extensions }} providers={settings.providers} onSave={(providers) => void onSave({ providers }).then(onReload, onError)} onReload={onReload} />
          <p><span>Do you run a model server yourself?</span> <Button kind="link" onClick={() => { onReload(); setLooks(looks + 1) }}>Look again</Button> <Button kind="link" aria-expanded={typing} onClick={() => setTyping(!typing)}>Enter its address</Button></p>
          {typing && <AddByAddress {...{ extensions }} providers={settings.providers} onSave={(providers) => void onSave({ providers }).then(() => { setTyping(false); onReload() }, onError)} />}</div>
      </>}
      {at === 'Your setup' && <><h1>Bring your setup along</h1><p>Instructions, skills, agents, projects, notes and threads of other agents on this computer are copied. Nothing there is changed.</p>
        {!items ? <small>Looking…</small> : !sources.length ? <small>{said || 'Nothing of Claude Code, Codex or Cursor was found on this computer.'}</small> : <div className="found-servers">{sources.map((s) => <div key={s} className="row"><span className="grow"><strong>{s}</strong><small>{calm.filter((i) => i.source === s).length} things</small></span><Button disabled={busy} onClick={() => void bring(s)}>Bring over</Button></div>)}{said && <small role="status">{said}</small>}</div>}</>}
      {at === 'First task' && <><h1>What shall we start with?</h1>
        <div className="welcome-cards list">{TASKS[settings.layout].map(([name, text]) => <button key={name} onClick={() => done(() => onFolder(text))}><strong>{name}</strong><small>{text}</small></button>)}</div>
        <div className="row"><Button onClick={() => done(() => onFolder())}>Open a folder</Button><Button onClick={() => done(() => onChat())}>Just chat</Button></div></>}
      </div>
      {place > 1 && <Coming settings={settings} onChoose={() => setAt('Your models')} />}
      <footer className="row"><Button className="flat" onClick={() => done()}>Skip</Button><span className="grow" />{place > 0 && <Button onClick={() => setAt(steps[place - 1]!)}>Back</Button>}{place < steps.length - 1 && <Button kind="primary" onClick={() => setAt(steps[place + 1]!)}>Continue</Button>}</footer>
    </div>
  )
}
