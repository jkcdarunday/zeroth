import { RefreshCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { AppState } from '../../shared/api'
import type { StorageInfo } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { Num, type PageProps, Pick, Row, Section, Sheet, Switch, FolderPick, size } from './SettingsParts'
import type { Page } from './settingsIndex'

const nameOf = (project: string) => project.split(/[\\/]/).pop()

export function Archive({ state, onOpen }: { state: AppState; onOpen(id: string): void }) {
  const [query, setQuery] = useState('')
  const [gone, setGone] = useState<string[]>([])
  const [problem, setProblem] = useState<string>()
  const act = (id: string, job: Promise<unknown>) => job.then(() => setGone((g) => [...g, id]), (e: Error) => setProblem(e.message))
  const list = state.threads.filter((t) => t.archived && !t.parentId && !gone.includes(t.id))
  const shown = list.filter((t) => `${t.title} ${t.project}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.updatedAt - a.updatedAt)
  const groups = [...new Set(shown.map((t) => (t.loose ? '' : t.project)))]
  return (
    <>
      <div className="row"><input type="search" className="grow" aria-label="Search archived threads" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button type="button" kind="danger" disabled={!shown.length} onClick={() => { if (confirm(`Delete ${shown.length} thread${shown.length === 1 ? '' : 's'}? This cannot be undone.`)) for (const t of shown) void act(t.id, api.deleteThread(t.id)) }}>Delete all</Button></div>
      {!list.length && <small className="nothing">No thread is archived.</small>}
      {groups.map((g) => <Section key={g} title={<span translate={g ? 'no' : undefined}>{g ? nameOf(g) : 'Chats without a project'}</span>}>
        {shown.filter((t) => (t.loose ? '' : t.project) === g).map((t) => <Row key={t.id} label={<Button kind="plain" translate="no" onClick={() => onOpen(t.id)}>{t.title}</Button>} note={new Date(t.updatedAt).toLocaleDateString()}>
          <button type="button" className="icon" aria-label={`Delete ${t.title}`} title={`Delete ${t.title}`} onClick={() => { if (confirm(`Delete "${t.title}"? This cannot be undone.`)) void act(t.id, api.deleteThread(t.id)) }}><Trash2 /></button><Button type="button" onClick={() => void act(t.id, api.setArchived(t.id, false))}>Unarchive</Button></Row>)}</Section>)}
      {problem && <small className="bad">{problem}</small>}
    </>
  )
}

const KINDS: [keyof StorageInfo['kinds'], string, string][] = [['chats', 'Threads', '#d9a400'], ['copies', 'Separate copies', '#2f9e5f'], ['browser', 'Browser', '#3b8eea'], ['recordings', 'Recordings and downloads', '#b36bd4'], ['plugins', 'Plugins and skills', '#e0743a'], ['programs', 'Fetched programs', '#4aa8b8'], ['other', 'Other', '#8a8a8a']]

export function Storage({ state, onPage }: { state: AppState; onPage(p: Page): void }) {
  const [info, setInfo] = useState<StorageInfo>(), [problem, setProblem] = useState<string>(), [cleaning, setCleaning] = useState(false)
  const load = useCallback(() => { setInfo(undefined); api.storage().then(setInfo, (e: Error) => setProblem(e.message)) }, [])
  useEffect(load, [load])
  const archived = state.threads.filter((t) => t.archived && !t.parentId).length
  return (
    <>
      <Section title="This computer">
        <Row label="Separate copies" note={info ? `${info.copies.length} on disk now` : 'Looking…'}><Button type="button" onClick={() => onPage('worktrees')}>Manage</Button></Row>
        <Row label="Archived threads" note={`${archived} put away`}><Button type="button" onClick={() => onPage('archive')}>Manage</Button></Row>
        <Row label="Clean up old threads" note="Look through them first, then delete them with their subagents"><Button type="button" onClick={() => setCleaning(true)}>Review</Button></Row>
      </Section>
      <Section title={info ? `${size(info.total)} used by Zeroth` : 'Adding up…'} actions={<button type="button" className="icon" aria-label="Add up again" title="Add up again" onClick={load}><RefreshCw /></button>}>
        {info && <>
          <div className="used" role="img" aria-label={KINDS.map(([k, name]) => `${name} ${size(info.kinds[k])}`).join(', ')}>{KINDS.filter(([k]) => info.kinds[k]).map(([k, , colour]) => <i key={k} style={{ flexGrow: info.kinds[k], background: colour }} />)}</div>
          <div className="used-names">{KINDS.map(([k, name, colour]) => <span key={k}><i style={{ background: colour }} />{name}<small>{size(info.kinds[k])}</small></span>)}</div>
        </>}
      </Section>
      {info && <Section title="By folder">{info.folders.map((f) => <Row key={f.path} label={f.name} note={<span translate="no">{f.path}</span>}><small>{size(f.size)}</small>{f.path === state.dataDir && <Button type="button" onClick={() => void api.showData('data').catch((e: Error) => setProblem(e.message))}>Browse</Button>}</Row>)}</Section>}
      {problem && <small className="bad">{problem}</small>}
      {cleaning && <Clean state={state} info={info} onClose={() => { setCleaning(false); load() }} />}
    </>
  )
}

const DAY = 86_400_000
function Clean({ state, info, onClose }: { state: AppState; info?: StorageInfo; onClose(): void }) {
  const [days, setDays] = useState(90), [off, setOff] = useState<string[]>([]), [busy, setBusy] = useState(false), [said, setSaid] = useState<string>()
  const old = state.threads.filter((t) => !t.parentId && !t.pinned && Date.now() - t.updatedAt > days * DAY).sort((a, b) => a.updatedAt - b.updatedAt)
  const family = (id: string) => [id, ...state.threads.filter((t) => t.parentId === id).map((t) => t.id)]
  const bytes = (id: string) => family(id).reduce((n, x) => n + (info?.threads.find((t) => t.id === x)?.size ?? 0), 0)
  const picked = old.filter((t) => !off.includes(t.id))
  const clean = async () => {
    if (!confirm(`Delete ${picked.length} threads for good?`)) return
    setBusy(true)
    let done = 0
    for (const t of picked) await api.deleteThread(t.id).then(() => done++, (e: Error) => setSaid(`${t.title}: ${e.message}`))
    setSaid((s) => s ?? `${done} deleted.`)
    setBusy(false)
  }
  return (
    <Sheet title="Clean up old threads" note="Pinned threads are left out. Deleting cannot be undone." onClose={onClose} actions={<Button type="button" kind="danger" disabled={busy || !picked.length} onClick={() => void clean()}>{busy ? 'Deleting…' : `Delete ${picked.length}`}</Button>}>
      <Row label="Not used for"><Pick value={days} options={[[30, 'A month'], [90, 'Three months'], [180, 'Half a year'], [365, 'A year']]} onChange={(v) => setDays(v)} /></Row>
      {!old.length && <small className="nothing">There are none.</small>}
      {old.map((t) => { const n = family(t.id).length - 1; return <label key={t.id} className="check"><input type="checkbox" checked={!off.includes(t.id)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== t.id) : [...off, t.id])} /><span translate="no">{t.title}<small>{[t.loose ? 'Chat' : nameOf(t.project), new Date(t.updatedAt).toLocaleDateString(), size(bytes(t.id)), n && `${n} subagent${n > 1 ? 's' : ''}`].filter(Boolean).join(', ')}</small></span></label> })}
      {said && <small role="status">{said}</small>}
    </Sheet>
  )
}

export function Copies({ draft, set, onOpen }: PageProps & { onOpen(id: string): void }) {
  const c = draft.copies, put = (p: Partial<typeof c>) => set({ copies: { ...c, ...p } })
  const [info, setInfo] = useState<StorageInfo>(), [problem, setProblem] = useState<string>()
  const load = useCallback(() => { api.storage().then(setInfo, (e: Error) => setProblem(e.message)) }, [])
  useEffect(load, [load])
  const park = (id: string, title: string) => { if (!c.confirm || confirm(`Put the copy of "${title}" away? Its files are saved in git and come back when you open the thread. Files that git ignores are not kept.`)) void api.parkCopy(id).then(load, (e: Error) => setProblem(e.message)) }
  return (
    <>
      <Section title="Making and keeping">
        <Row label="Folder" note="Where copies are made. Those that exist stay where they are."><FolderPick value={c.folder} usual="The usual place" onPick={api.pickFolder} onChange={(folder) => put({ folder })} /></Row>
        <Row label="Look for newer commits first" note="Asks the remote, and starts from there when it only adds to what you have"><Switch on={c.fetch} onChange={(fetch) => put({ fetch })} /></Row>
        <Row label="Put old copies away" note="They are saved in git first and come back when you open their thread. Files that git ignores are not kept."><Switch on={c.tidy} onChange={(tidy) => put({ tidy })} /></Row>
        <Row label="Copies to keep" note="Those used longest ago go first. Pinned threads and copies in use do not count."><Num min={1} value={draft.maxCopies} onChange={(maxCopies) => set({ maxCopies })} /></Row>
        <Row label="Ask before putting a copy away" note="When you do it yourself"><Switch on={c.confirm} onChange={(ask) => put({ confirm: ask })} /></Row>
      </Section>
      <Section title="Copies on this computer" actions={<button type="button" className="icon" aria-label="Look again" title="Look again" onClick={load}><RefreshCw /></button>}>
        {!info ? <small className="nothing">Looking…</small> : !info.copies.length && <small className="nothing">None yet.</small>}
        {info?.copies.map((x) => <Row key={x.threadId} label={<Button kind="plain" translate="no" onClick={() => onOpen(x.threadId)}>{x.title}</Button>} note={<span translate="no">{x.path}</span>}><small>{size(x.size)}</small><Button type="button" disabled={x.busy} title={x.busy ? 'An agent is working there' : undefined} onClick={() => park(x.threadId, x.title)}>Put away</Button></Row>)}
      </Section>
      {problem && <small className="bad">{problem}</small>}
    </>
  )
}
