import { Check, CircleDashed, Code, MessageCircle, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ExtensionInfo, ImportItem, Settings, ShippedExtension } from '../../shared/types'
import { Mark } from './Mark'
import type { ModelsByProvider } from './App'
import { api } from './api'
import { FoundServers } from './FoundServers'
import { manageModels } from './Pickers'
import { RunHere } from './RunHere'

const STEPS = ['Your work', 'Your models', 'Your setup', 'First task'] as const
const TASKS: Record<Settings['layout'], [string, string][]> = {
  full: [['Explain a project to me', 'Read this project and explain to me what it does, how it is built up and where to begin.'], ['Find a bug', 'Look for a likely bug in this project. Show me where it is and how you would mend it, before you change anything.'], ['Write tests', 'Find an important part of this project that has no tests and write some for it.']],
  simple: [['Sum up documents', 'Read the documents in this folder and sum up each of them in a few lines.'], ['Plan something', 'Help me plan something. Ask me what it is about, one question at a time.'], ['Make a table', 'Make a spreadsheet from what is in this folder. Ask me first which columns I want.']],
}

/** The first minutes: what kind of work, whether a model answers, what to bring along. */
export function Welcome({ settings, models, extensions, shipped, onSave, onReload, onModels, onFolder, onChat, onError }: {
  settings: Settings; models: ModelsByProvider; extensions: ExtensionInfo[]; shipped: ShippedExtension[]; onSave(p: Partial<Settings>): Promise<void>; onReload(): void; onModels(): void
  onFolder(text?: string): void; onChat(text?: string): void; onError(e: unknown): void
}) {
  const [at, setAt] = useState(0), [looks, setLooks] = useState(0), [items, setItems] = useState<ImportItem[]>(), [said, setSaid] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { if (at === 2 && !items) api.importable().then(setItems, () => setItems([])) }, [at, items])
  const done = (go?: () => void) => void onSave({ welcomed: true }).then(go, onError)
  // Hooks and servers run programs, so those are chosen one by one in the settings.
  const calm = (items ?? []).filter((i) => !i.taken && i.kind !== 'hook' && i.kind !== 'mcp')
  const sources = [...new Set(calm.map((i) => i.source))]
  const bring = async (source: string) => {
    setBusy(true)
    try { const r = await api.importItems(calm.filter((i) => i.source === source).map((i) => i.id)); setSaid([`${r.done.length} taken over.`, ...r.problems].join(' ')); setItems(await api.importable()) } catch (e) { onError(e) }
    setBusy(false)
  }
  const servers = settings.providers.filter((p) => p.kind !== 'qvac' && p.options.run !== 'start'), found = settings.providers.some((p) => models[p.id]?.models.length)
  return (
    <div className="welcome" role="dialog" aria-label="Welcome">
      <Mark /><ol className="welcome-steps">{STEPS.map((s, i) => <li key={s} className={i === at ? 'on' : i < at ? 'past' : ''} aria-current={i === at ? 'step' : undefined}>{s}</li>)}</ol>
      {at === 0 && <><h1>What will you use Zeroth for?</h1>
        <div className="welcome-cards">{([['full', <Code />, 'Programming', 'Projects, changes, terminals and git at hand'], ['simple', <MessageCircle />, 'Everyday work', 'Documents, research and questions, with less around them']] as const).map(([k, icon, name, note]) =>
          <button key={k} aria-pressed={settings.layout === k} className={settings.layout === k ? 'on' : ''} onClick={() => void onSave({ layout: k }).catch(onError)}>{icon}<strong>{name}</strong><small>{note}</small></button>)}</div></>}
      {at === 1 && <><h1>{found ? 'Your models are ready' : 'Let Zeroth run your models'}</h1><p>{found ? 'Zeroth can also run models itself, without a server.' : 'The models run on this computer, and no server is needed.'}</p>
        <RunHere {...{ settings, shipped, onSave }} onChoose={(id) => done(() => manageModels(id))} />
        <h2>Or use a server of yours</h2>
        <FoundServers key={looks} plain {...{ models, extensions }} providers={settings.providers} onSave={(providers) => void onSave({ providers }).then(onReload, onError)} onReload={onReload} />
        {servers.length > 0 && <div className="found-servers">{servers.map((p) => { const m = models[p.id]; return <div key={p.id} className="row">{m?.models.length ? <Check className="good" /> : <CircleDashed />}<span className="grow"><strong translate="no">{p.name}</strong><small>{!m ? 'Looking…' : m.models.length ? `${m.models.length} model${m.models.length > 1 ? 's' : ''}` : `No answer from ${String(p.options.baseUrl ?? 'its address')}`}</small></span></div> })}</div>}
        <div className="row"><button onClick={() => { onReload(); setLooks(looks + 1) }}><RefreshCw />Look again</button><button onClick={() => done(onModels)}>Enter another address</button></div></>}
      {at === 2 && <><h1>Bring your setup along</h1><p>Instructions, skills, agents, projects, notes and threads of other agents on this computer are copied. Nothing there is changed.</p>
        {!items ? <small>Looking…</small> : !sources.length ? <small>{said || 'Nothing of Claude Code, Codex or Cursor was found on this computer.'}</small> : <div className="found-servers">{sources.map((s) => <div key={s} className="row"><span className="grow"><strong>{s}</strong><small>{calm.filter((i) => i.source === s).length} things</small></span><button disabled={busy} onClick={() => void bring(s)}>Bring over</button></div>)}{said && <small role="status">{said}</small>}</div>}</>}
      {at === 3 && <><h1>What shall we start with?</h1>
        <div className="welcome-cards">{TASKS[settings.layout].map(([name, text]) => <button key={name} onClick={() => done(() => onFolder(text))}><strong>{name}</strong><small>{text}</small></button>)}</div>
        <div className="row"><button onClick={() => done(() => onFolder())}>Open a folder</button><button onClick={() => done(() => onChat())}>Just chat</button></div></>}
      <footer className="row"><button className="flat" onClick={() => done()}>Skip</button><span className="grow" />{at > 0 && <button onClick={() => setAt(at - 1)}>Back</button>}{at < 3 && <button className="primary" onClick={() => setAt(at + 1)}>Continue</button>}</footer>
    </div>
  )
}
