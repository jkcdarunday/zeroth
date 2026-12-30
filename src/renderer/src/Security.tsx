import { ShieldCheck, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SEVERITIES, type ScanRequest, type SecurityFinding, type SecurityFormat, type SecurityState, type Severity } from '../../shared/security'
import type { ScheduledTask } from '../../shared/types'
import { Place } from './Place'
import { api, bridge } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { folderName, hostName, isFull } from './places'
import { Markdown } from './Timeline'

const STATUS: Record<SecurityFinding['status'], string> = { open: 'Open', fixed: 'Fixed', 'false-positive': 'False positive', accepted: 'Accepted' }
const VERDICT = { confirmed: 'Confirmed', refuted: 'Not real', unclear: 'Unclear', fixed: 'Fixed' }
const KINDS: [ScanRequest['kind'], string, string][] = [['code', 'The code', 'Goes through the project or one folder once'], ['deep', 'Deep', 'Several agents and passes, until nothing new turns up'], ['changes', 'Changes', 'What is not committed, or since a branch or commit']]
const when = (n: number) => new Date(n).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Scans of a project for weaknesses, and what became of the findings. */
export function Security({ projects, onOpen, onTask, onClose }: { projects: string[]; onOpen(threadId: string): void; onTask(t: ScheduledTask): Promise<void>; onClose(): void }) {
  const [project, setProject] = useState(projects[0] ?? ''), [tab, setTab] = useState<'findings' | 'scans' | 'model'>('findings'), [state, setState] = useState<SecurityState>(), [problem, setProblem] = useState<string>(), [note, setNote] = useState<string>()
  const [kind, setKind] = useState<ScanRequest['kind']>('code'), [place, setPlace] = useState(''), [context, setContext] = useState(''), [least, setLeast] = useState<Severity>('low'), [asking, setAsking] = useState(false)
  const [show, setShow] = useState<'open' | 'closed' | 'all'>('open'), [query, setQuery] = useState(''), [chosen, setChosen] = useState<string>(), [marked, setMarked] = useState<string[]>([]), [model, setModel] = useState<string>()
  const fail = (e: Error) => setProblem(e.message), load = () => { if (project) api.security(project).then((s) => { setState(s); setProblem(undefined) }, fail) }
  useEffect(() => { setState(undefined); setChosen(undefined); setMarked([]); setModel(undefined); load(); return bridge.onEvent((e) => { if (e.type === 'security') load() }) }, [project])
  const act = (job: Promise<unknown>, said?: string) => { setProblem(undefined); void job.then(() => { load(); setNote(said) }, fail) }
  const words = query.toLowerCase(), all = state?.findings ?? []
  const list = all.filter((f) => (show === 'all' || (f.status === 'open') === (show === 'open')) && `${f.title} ${f.file} ${f.category}`.toLowerCase().includes(words)).sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || b.last - a.last)
  const one = all.find((f) => f.id === chosen), pick = marked.length ? marked : one ? [one.id] : []
  const begin = () => act(api.securityStart(project, { kind, folder: kind !== 'changes' && place.trim() ? place.trim() : undefined, base: kind === 'changes' && place.trim() ? place.trim() : undefined, context: context.trim() || undefined, least }).then(() => { setAsking(false); setTab('scans') }))
  const save = (format: SecurityFormat) => act(api.securityExport(project, format).then((text) => api.saveAs(`security-${folderName(project)}.${format}`, btoa(String.fromCharCode(...new TextEncoder().encode(text))))))
  const watch = () => act(onTask({ id: crypto.randomUUID(), name: `Security of new commits in ${folderName(project)}`, prompt: '/security new', cron: '0 9 * * 1-5', enabled: true, project, approvalMode: 'read-only' }), 'Every weekday at 9 the new commits are looked at. Change it under Scheduled.')
  const close = (status: SecurityFinding['status']) => { const reason = status === 'open' ? undefined : window.prompt('Why? Later scans are told.') ?? undefined; act(api.securityChange(project, { type: 'status', ids: pick, status, reason })); setMarked([]) }
  return (
    <Place label="Security" className="pulls security" onClose={onClose}>
        <div className="list">
          <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)}>{projects.map((p) => <option key={p} value={p}>{folderName(p)}{hostName(p) ? ` (${hostName(p)})` : ''}</option>)}</select>
          <div className="segments" role="tablist">{([['findings', `Findings${all.filter((f) => f.status === 'open').length ? ` ${all.filter((f) => f.status === 'open').length}` : ''}`], ['scans', 'Scans'], ['model', 'Threat model']] as const).map(([k, l]) => <Button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</Button>)}</div>
          <Button icon={<ShieldCheck />} kind="primary" disabled={!project} onClick={() => setAsking(!asking)}>New scan</Button>
          {tab === 'findings' && <>
            <input type="search" aria-label="Find a finding" placeholder="Find" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="chips">{(['open', 'closed', 'all'] as const).map((k) => <Button key={k} aria-pressed={show === k} onClick={() => setShow(k)}>{{ open: 'Open', closed: 'Closed', all: 'All' }[k]}</Button>)}</div>
            {!list.length && <p className="hint">{all.length ? 'Nothing fits.' : 'Nothing found yet. Start a scan, or read in the results of another tool.'}</p>}
            {list.map((f) => <button key={f.id} className={`pull ${f.id === chosen ? 'on' : ''}`} onClick={() => setChosen(f.id)}>
              <span><input type="checkbox" aria-label={`Mark ${f.title}`} checked={marked.includes(f.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setMarked(e.target.checked ? [...marked, f.id] : marked.filter((x) => x !== f.id))} /> {f.title}</span>
              <small><i className={`sev ${f.severity}`} />{f.severity} <span translate="no">{f.file}:{f.line}</span>{f.status !== 'open' ? `, ${STATUS[f.status].toLowerCase()}` : f.gone ? ', not found again' : ''}{f.verdict ? `, ${VERDICT[f.verdict.is].toLowerCase()}` : ''}</small></button>)}
          </>}
          {tab === 'scans' && (state?.scans.length ? state.scans.toReversed().map((x) => <button key={x.id} className="pull" onClick={() => { onOpen(x.threadId); onClose() }}><span>{KINDS.find((k) => k[0] === x.kind)![1]}{x.folder ? `: ${x.folder}` : x.base ? ` since ${x.base.slice(0, 12)}` : ''}</span>
            <small>{when(x.begun)}, {x.state === 'running' ? 'running' : x.state === 'stopped' ? 'stopped early' : `${Math.max(1, Math.round((x.ended! - x.begun) / 60000))} min`}, {x.found.length} found, {x.fresh} new{x.covered.length ? `. Covered: ${x.covered.map((c) => c.area).join(', ').slice(0, 160)}` : ''}</small></button>) : <p className="hint">No scans yet.</p>)}
          {tab === 'model' && <p className="hint">Who could attack what, as the scans use it. {state?.policies.length ? `Policy: ${state.policies.join(', ')}.` : 'A SECURITY.md in the project says what counts as a weakness there.'}</p>}
        </div>
        <div className="detail">
          <header>{(problem || note) && <span className={problem ? 'bad' : ''}>{problem ?? note}</span>}<span className="grow" />
            <MenuButton arrow label="More" items={() => [
              { label: 'Look at new commits every weekday', run: watch, off: !isFull(project) && !hostName(project) }, '-',
              ...(['md', 'sarif', 'csv', 'json'] as const).map((f) => ({ label: `Save as ${{ md: 'a report', sarif: 'SARIF', csv: 'a table', json: 'JSON' }[f]}`, off: !all.length, run: () => save(f) })), '-',
              { label: 'Read in results of another tool…', run: () => { const i = document.createElement('input'); i.type = 'file'; i.accept = '.sarif,.json,.csv'; i.onchange = () => { const f = i.files?.[0]; if (f) act(f.text().then((text) => api.securityChange(project, { type: 'import', name: f.name, text })), 'Read in. Mark them and choose “Check” to have them looked at.') }; i.click() } },
            ]}>More</MenuButton><button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button></header>
          {asking ? <form className="scan-form" onSubmit={(e) => { e.preventDefault(); begin() }}>
            <div className="radio-cards">{KINDS.map(([k, name, text]) => <label key={k} className={kind === k ? 'on' : ''}><input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} /><b>{name}</b><small>{text}</small></label>)}</div>
            <label className="field"><span>{kind === 'changes' ? 'Since' : 'Folder'}</span><input value={place} onChange={(e) => setPlace(e.target.value)} placeholder={kind === 'changes' ? 'Branch, commit or range; empty for what is not committed' : 'The whole project'} /></label>
            <label className="field"><span>Report down to</span><select value={least} onChange={(e) => setLeast(e.target.value as Severity)}>{SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label>What the agent should know<textarea rows={3} value={context} onChange={(e) => setContext(e.target.value)} placeholder="Where it runs, who uses it, what you worry about" /></label>
            <small>The agent only reads. It works in a thread that you can follow and stop.</small>
            <footer><Button type="button" onClick={() => setAsking(false)}>Cancel</Button><Button kind="primary">Start</Button></footer>
          </form>
          : tab === 'model' ? <div className="scan-form"><textarea aria-label="Threat model" rows={24} value={model ?? state?.threatModel ?? ''} placeholder="The first scan writes one. You can also write it yourself." onChange={(e) => setModel(e.target.value)} />{model !== undefined && model !== state?.threatModel && <footer><Button kind="primary" onClick={() => { act(api.securityChange(project, { type: 'threat-model', text: model }), 'Saved.'); setModel(undefined) }}>Save</Button></footer>}</div>
          : marked.length > 1 ? <Actions n={marked.length} open onCheck={() => act(api.securityWork(project, marked, 'check').then(([t]) => { onOpen(t!.id); onClose() }))} onFix={() => act(api.securityWork(project, marked, 'fix'), `${Math.min(10, marked.length)} threads work on it, each in a copy of its own.`)} onStatus={close} />
          : one ? <article>
            <h1>{one.title}</h1>
            <p className="facts"><i className={`sev ${one.severity}`} />{one.severity}, {one.confidence} confidence, {one.category && `${one.category}, `}{STATUS[one.status].toLowerCase()}{one.reason ? ` (${one.reason})` : ''}. <code>{one.file}:{one.line}</code>. First seen {when(one.first)}{one.from ? `, from ${one.from}` : ''}.</p>
            {one.verdict && <p className={`notice ${one.verdict.is}`}><b>{VERDICT[one.verdict.is]}.</b> {one.verdict.reason}</p>}
            <Markdown text={`${one.description}\n\n${one.evidence ? `### Evidence\n\n${one.evidence}\n\n` : ''}${one.fix ? `### Fix\n\n${one.fix}` : ''}`} />
            <Actions n={1} open={one.status === 'open'} onCheck={() => act(api.securityWork(project, [one.id], 'check').then(([t]) => { onOpen(t!.id); onClose() }))} onFix={() => act(api.securityWork(project, [one.id], 'fix').then(([t]) => { onOpen(t!.id); onClose() }))} onStatus={close}>
              {one.fixThread && <Button onClick={() => { onOpen(one.fixThread!); onClose() }}>Show the fix</Button>}
              {one.issue ? <a href={one.issue}>Its issue</a> : <Button onClick={() => { if (window.confirm('Open an issue with this finding in the project’s repository? Everyone who can see the repository can read it.')) act(api.securityIssue(project, one.id), 'The issue is open.') }}>Open an issue</Button>}
            </Actions>
          </article> : <p className="hint pick-one">Pick a finding to see it here.</p>}
        </div>
    </Place>
  )
}
function Actions({ n, open, onCheck, onFix, onStatus, children }: { n: number; open: boolean; onCheck(): void; onFix(): void; onStatus(s: SecurityFinding['status']): void; children?: React.ReactNode }) {
  return <div className="row acts">{n > 1 && <b>{n} marked</b>}
    <Button kind="primary" onClick={onFix}>Fix in a copy</Button><Button onClick={onCheck}>Check</Button>
    {open ? <MenuButton arrow label="Close as" items={() => (['fixed', 'false-positive', 'accepted'] as const).map((s) => ({ label: STATUS[s], run: () => onStatus(s) }))}>Close as…</MenuButton> : <Button onClick={() => onStatus('open')}>Open again</Button>}{children}</div>
}
