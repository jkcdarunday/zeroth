import { useEffect, useState } from 'react'
import { farProject } from '../../shared/far'
import type { HostInfo } from '../../shared/api'
import type { Thread } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { hostName, pathOn as local } from './places'

const last = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1)

/** Takes a thread to another computer, or back. */
export function MoveThread({ thread, hosts, folders, onMoved, onClose }: { thread: Thread; hosts: HostInfo[]; /** Projects that are known already, on every computer. */ folders: string[]; onMoved(id: string): Promise<void>; onClose(): void }) {
  const from = hostName(thread.project) ?? ''
  const places = ['', ...hosts.filter((h) => h.status === 'on').map((h) => h.name)].filter((h) => h !== from)
  /** Found by looking at the history of each project there. */
  const [same, setSame] = useState<{ project: string; name: string }[]>()
  const known = (where: string) => [...new Set([...(same ?? []).filter((p) => p.name === where).map((p) => p.project), ...(same ? [] : folders.filter((f) => (hostName(f) ?? '') === where))])].map(local)
  const guess = (where: string) => known(where).find((f) => last(f) === last(thread.project)) ?? ''
  const [where, setWhere] = useState(places[0] ?? '')
  const [folder, setFolder] = useState(guess(places[0] ?? ''))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  useEffect(() => { api.placesFor(thread.id).then((p) => { setSame(p); const first = p.find((x) => x.name === where) ?? p[0]; if (first && first.name !== undefined) { setWhere(first.name); setFolder(local(first.project)) } }, () => setSame([])) }, [])
  const move = async () => {
    setBusy(true); setProblem(undefined)
    try { await onMoved(await api.moveThread(thread.id, where ? farProject(where, folder.trim()) : folder.trim())) } catch (e) { setProblem((e as Error).message); setBusy(false) }
  }
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()} onKeyDown={(e) => e.key === 'Escape' && !busy && onClose()}>
      <form className="dialog small" role="dialog" aria-label="Move thread" onSubmit={(e) => { e.preventDefault(); void move() }}>
        <h1>Move to another computer</h1>
        {!places.length ? <p>No other computer is connected. Add one under Settings, Connections, then connect it in the sidebar.</p> : <>
          <label className="field"><span>Computer</span>
            <select value={where} onChange={(e) => { setWhere(e.target.value); setFolder(guess(e.target.value)) }}>{places.map((h) => <option key={h} value={h}>{h || 'This computer'}</option>)}</select>
          </label>
          <label>The same project there<input autoFocus value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="/path/to/project" /></label>
          {known(where).some((f) => f !== folder) && <div className="recent">{known(where).filter((f) => f !== folder).slice(0, 5).map((f) => <Button type="button" key={f} onClick={() => setFolder(f)}>{f}</Button>)}</div>}
          {same && !same.some((p) => p.name === where) && <small className="warn">This project was not found among the known folders there.</small>}
          <small>The conversation goes along with all files that git does not ignore, committed or not, into a separate copy there. The thread here moves to the archive. If the agent is working, it stops and goes on there.</small>
        </>}
        {problem && <small className="bad" role="alert">{problem}</small>}
        <footer><span className="grow" /><Button type="button" disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !folder.trim() || !places.length}>{busy ? 'Moving…' : 'Move'}</Button></footer>
      </form>
    </div>
  )
}
