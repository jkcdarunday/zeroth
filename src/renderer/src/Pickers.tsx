import { Box, ChevronDown, Globe, Lock, LockOpen, RefreshCw } from 'lucide-react'
import { useContext } from 'react'
import type { ApprovalMode, ModelInfo, ModelRef, NetMode, ReasoningEffort, Settings, Thread } from '../../shared/types'
import type { ModelsByProvider } from './App'
import { isRemote } from './api'
import { inEditor } from './editorBridge'
import { LookContext } from './look'
import { MenuButton, type MenuEntry } from './Menu'
import { shortCount } from './StatusLine'

export const MODES: Record<ApprovalMode, string> = { 'read-only': 'Read only', ask: 'Ask every time', auto: 'Auto in workspace', review: 'Approve for me', never: 'Never ask', full: 'Full access' }
/** What can be picked as a default: full access only while it is switched on, or where it is set already. */
export const modesFor = (s: Settings, now?: ApprovalMode) => Object.fromEntries(Object.entries(MODES).filter(([m]) => m !== 'full' || s.fullAccess || now === 'full'))
export const NETS: Record<NetMode, string> = { none: 'No network', listed: 'Listed hosts only', ask: 'Ask about other hosts', all: 'Everything' }
const MODE_NOTES: Record<ApprovalMode, string> = {
  'read-only': 'Looks at files, changes nothing', ask: 'You allow each change and command', auto: 'Works freely in the project, asks for anything beyond',
  review: 'The model judges what would be asked; you see the doubtful rest', never: 'Works in the project, and is refused anything beyond', full: 'No sandbox and no questions',
}
export const EFFORTS: Record<ReasoningEffort, string> = { default: 'Default', none: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' }

const recent = (): string[] => { try { return JSON.parse(localStorage.getItem('recent-models') ?? '[]') as string[] } catch { return [] } }
const key = (m: ModelRef) => `${m.providerId}\n${m.model}`
/** "qwen4-35b-a3b-ud-q4_k_m.gguf" is long; the end says little. */
const short = (name: string) => name.split('/').pop()!.replace(/\.gguf$/i, '')

/** Asks all servers for their models again. */
export const LOOK_AGAIN = 'zeroth:models'
export const MANAGE = 'zeroth:manage-models'
/** Opens the page Models, at a server if one is named. */
export const manageModels = (server?: string) => window.dispatchEvent(new CustomEvent(MANAGE, { detail: server }))

export function ModelPicker({ thread, models, onPick }: { thread: Thread; models: ModelsByProvider; onPick(m: ModelRef): void }) {
  const { servers } = useContext(LookContext)
  const nameOf = (id: string) => servers.find((s) => s.id === id)?.name ?? id
  const all = servers.flatMap(({ id }) => (models[id]?.models ?? []).map((m) => ({ providerId: id, model: m.id, info: m })))
  const now = thread.model && key(thread.model), chosen = all.find((m) => key(m) === now)
  const entry = (server?: boolean) => (m: (typeof all)[number]): MenuEntry => {
    const size = m.info.usualContext ?? m.info.contextWindow
    return {
      label: m.info.name ?? (m.model === 'default' ? nameOf(m.providerId) : short(m.model)), own: true, on: key(m) === now,
      note: [size && shortCount(size), m.info.vision && 'sees pictures', m.info.tools === false && 'no tools', server && nameOf(m.providerId)].filter(Boolean).join(' · '),
      run: () => { localStorage.setItem('recent-models', JSON.stringify([key(m), ...recent().filter((k) => k !== key(m))].slice(0, 4))); onPick({ providerId: m.providerId, model: m.model }) },
    }
  }
  const items = (): MenuEntry[] => {
    const last = all.length > 6 ? recent().flatMap((k) => all.filter((m) => key(m) === k)) : []
    const away = servers.filter(({ id, kind }) => models[id] && !models[id].models.length && !(kind === 'qvac' && !models[id].error))
    return [
      ...(all.length || isRemote || inEditor ? [] : [{ label: 'Let Zeroth run models', note: 'With QVAC, without a server', icon: <Box />, run: () => manageModels() }, '-' as const]),
      ...(last.length ? [{ title: 'Used last' }, ...last.map(entry(true))] : []),
      ...servers.filter(({ id }) => models[id]?.models.length).flatMap(({ id, name }): MenuEntry[] => [{ title: name, own: true }, ...all.filter((m) => m.providerId === id).map(entry())]),
      ...(away.length ? [all.length > 0 && '-' as const, { title: 'Not available' }, ...away.map(({ id, name }): MenuEntry => ({ label: name, own: true, off: true, on: !chosen && thread.model?.providerId === id, note: models[id]!.error?.slice(0, 120) ?? 'No models' })),
        { label: 'Look again', icon: <RefreshCw />, run: () => window.dispatchEvent(new Event(LOOK_AGAIN)) }] : []),
      ...(isRemote || inEditor ? [] : ['-' as const, ...(all.length && !servers.some((s) => s.kind === 'qvac') ? [{ label: 'Run models with QVAC', note: 'Inside Zeroth, without a server', icon: <Box />, run: () => manageModels() }] : []), { label: 'Manage models', icon: <Box />, run: () => manageModels() }]),
    ]
  }
  return <MenuButton arrow className="flat model" label="Model" onOpen={() => window.dispatchEvent(new Event(LOOK_AGAIN))} title={thread.model?.model ?? 'Pick a model'} search={all.length > 6 ? 'Find a model' : undefined} items={items}><span translate="no">{thread.model ? chosen?.info.name ?? (thread.model.model === 'default' ? nameOf(thread.model.providerId) : short(thread.model.model)) : 'Pick a model'}</span></MenuButton>
}

/** What to offer for a model: as the user has it for this one, as the server tells, or the general list. */
export const effortsFor = (ref: ModelRef | undefined, info: ModelInfo | undefined, own: Settings['modelSettings'], general: ReasoningEffort[]): ReasoningEffort[] => {
  const known = (ref && own[`${ref.providerId}/${ref.model}`]?.efforts) ?? info?.efforts
  return known?.length ? ['default', ...known.filter((e) => e !== 'default')] : general
}
export function EffortPicker({ thread, efforts, onPick }: { thread: Thread; efforts: ReasoningEffort[]; onPick(e: ReasoningEffort): void }) {
  return <MenuButton arrow className="flat effort code-only" label="Reasoning effort" title="How much the model thinks" items={() => (Object.entries(EFFORTS) as [ReasoningEffort, string][]).filter(([k]) => efforts.includes(k) || k === thread.effort).map(([k, label]) => ({ label, on: k === thread.effort, run: () => onPick(k) }))}><span>{EFFORTS[thread.effort]}</span></MenuButton>
}

export const WEB_ONLY = 'It searches and reads the web in a browser without your sign-ins. It has no commands, none of your files, and does not reach this computer or its network.'
export function ModePicker({ thread, onStart, onPick }: { thread: Thread; /** Begins another chat instead, for what holds from the start. */ onStart?(webOnly: boolean): void; onPick(m: ApprovalMode, profile?: string): void }) {
  const { fullAccess, modesOff, profiles, lockdown, contained, servers } = useContext(LookContext), own = profiles.find((p) => p.id === thread.profile), full = thread.approvalMode === 'full'
  if (lockdown) return <span className="flat permission locked" title="Lockdown is on in the settings: the agent only reads"><Lock />Lockdown</span>
  const agent = servers.find((s) => s.id === thread.model?.providerId && s.kind === 'agent')
  if (agent && !thread.webOnly) return <MenuButton icon={<LockOpen />} arrow className={`flat permission ${full ? 'danger' : ''}`} label="Permissions" title="It works with its own tools and rights. Zeroth's sandbox and rules do not hold for it." items={() => [
    { label: 'Pass its questions on to me', note: 'What it does without asking is up to its own settings', on: !full, run: () => onPick('ask') }, fullAccess && { label: 'Allow whatever it asks for', on: full, run: () => onPick('full') }]}>{full ? 'Allows everything' : 'Its own rights'}</MenuButton>
  if (thread.webOnly) return onStart
    ? <MenuButton icon={<Globe />} arrow className="flat permission" label="Permissions" title={WEB_ONLY} items={() => [{ label: 'Web only', note: 'Nothing of this computer', on: true }, { label: 'Ordinary chat', note: 'With commands and files', run: () => onStart(false) }]}>Web only</MenuButton>
    : <span className="flat permission locked" title={WEB_ONLY}><Globe />Web only</span>
  return <MenuButton icon={full ? <LockOpen /> : <Lock />} arrow className={`flat permission ${full ? 'danger' : ''}`} label="Permissions" title="What the agent may do without asking" items={() => [...(Object.entries(MODES) as [ApprovalMode, string][]).filter(([k]) => k === thread.approvalMode || (!modesOff.includes(k) && (k !== 'full' || fullAccess))).map(([k, label]) => ({
    label, note: contained && k === 'full' ? 'No questions in the container; leaving it asks' : MODE_NOTES[k], on: !own && k === thread.approvalMode, bad: k === 'full',
    run: () => { if (k !== 'full' || full || contained || localStorage.getItem('full-access-known') === 'yes' || confirm('With full access the agent runs commands and changes files anywhere on this computer without asking and without a sandbox. Something it reads on the web or in a file could lead it astray. Go on?')) { if (k === 'full' && !contained) localStorage.setItem('full-access-known', 'yes'); onPick(k) } },
  })), ...(profiles.length ? [{ title: 'Your profiles' }, ...profiles.map((p) => ({ label: p.name, own: true, note: `${MODES[p.mode]}; ${NETS[p.net].toLowerCase()}`, on: p === own, run: () => onPick(p.mode, p.id) }))] : []), ...(onStart ? ['-' as const, { label: 'Web only', note: 'Starts a chat with the web and nothing of this computer', icon: <Globe />, run: () => onStart(true) }] : [])]}>{own ? <span translate="no">{own.name}</span> : <span>{MODES[thread.approvalMode]}</span>}</MenuButton>
}
