import { CalendarCheck, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ApprovalMode, ModelRef, ScheduledTask, Settings, ThreadMeta } from '../../shared/types'
import { Place } from './Place'
import { api } from './api'
import { folderName } from './places'
import { Button } from './Button'
import { EFFORTS, MODES } from './Composer'
import { Empty } from './Empty'

const PRESETS: [string, string][] = [['0 * * * *', 'Every hour'], ['0 9 * * *', 'Every day at 9:00'], ['0 9 * * 1-5', 'Weekdays at 9:00'], ['0 9 * * 1', 'Mondays at 9:00'], ['FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1;BYHOUR=9', 'First workday of the month at 9:00'], ['FREQ=WEEKLY;INTERVAL=2;BYDAY=FR;BYHOUR=16', 'Every second Friday at 16:00']]
const when = (n?: number) => (n ? new Date(n).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : undefined)

const EVENTS = { '': 'At set times', issue: 'When an issue is opened on GitHub or GitLab', comment: 'When a comment on GitHub or GitLab has a word', file: 'When a file changes' }
const TEMPLATES: [string, Partial<ScheduledTask>][] = [
  ['Morning overview', { name: 'Morning overview', cron: '0 9 * * 1-5', approvalMode: 'read-only', prompt: 'Look at the commits since yesterday and at what is not committed. Tell me in a few lines what was done, what is unfinished and what I should look at first.' }],
  ['Look for bugs', { name: 'Look for bugs', cron: '0 2 * * *', approvalMode: 'read-only', prompt: 'Read the changes of the last day with care. Report real bugs only, each with the file, the line and why it goes wrong.' }],
  ['Keep the tests green', { name: 'Keep the tests green', cron: '0 6 * * 1-5', worktree: true, approvalMode: 'auto', prompt: 'Run the tests. If any fail, find the cause and fix it here, then run them again. Tell me what you changed.' }],
  ['Update dependencies', { name: 'Update dependencies', cron: '0 9 * * 1', worktree: true, approvalMode: 'auto', prompt: 'See which dependencies have newer versions without breaking changes. Update them, run the tests and list what you updated.' }],
  ['Release notes', { name: 'Release notes', cron: '0 16 * * 5', approvalMode: 'read-only', prompt: 'Write release notes from the commits of this week, for people who use the project. Group them and leave out what they would not notice.' }],
  ['Answer issues', { name: 'Work on issues', cron: '*/5 * * * *', worktree: true, approvalMode: 'auto', event: { kind: 'issue', of: 'agent' }, prompt: 'Work on this issue in this copy of the project. Check your work, and end with what you changed and how to try it.' }],
]

export function Scheduled({ settings, threads, onSave, onOpen, onClose, onError }: {
  settings: Settings; threads: ThreadMeta[]; onSave(tasks: ScheduledTask[]): Promise<void>; onOpen(id: string): void; onClose(): void; onError(e: unknown): void
}) {
  const [times, setTimes] = useState<Record<string, number | undefined>>({})
  const [edit, setEdit] = useState<ScheduledTask>()
  const [problem, setProblem] = useState<string>(), [page, setPage] = useState<'tasks' | 'runs'>('tasks'), [models, setModels] = useState<[string, ModelRef][]>([])
  useEffect(() => { for (const p of settings.providers) api.listModels(p.id).then((l) => setModels((m) => [...m.filter(([k]) => !k.startsWith(`${p.id}\n`)), ...l.map((x): [string, ModelRef] => [`${p.id}\n${x.id}`, { providerId: p.id, model: x.id }])]), () => {}) }, [settings.providers])
  const runs = settings.tasks.flatMap((t) => (t.runs ?? []).flatMap((r) => { const thread = threads.find((x) => x.id === r.threadId); return thread ? [{ ...r, task: t, thread }] : [] })).sort((a, b) => b.at - a.at), fresh = runs.filter((r) => r.thread.unread).length
  useEffect(() => { api.taskTimes().then(setTimes, onError) }, [settings.tasks, onError])
  const [preview, setPreview] = useState<{ times?: number[]; error?: string }>({})
  const cron = edit?.cron
  useEffect(() => { if (!cron) return; let live = true; api.nextTimes(cron).then((times) => live && setPreview({ times }), (e: Error) => live && setPreview({ error: e.message })); return () => { live = false } }, [cron])
  const [query, setQuery] = useState(''), [which, setWhich] = useState('all'), words = query.trim().toLowerCase()
  const shown = settings.tasks.filter((t) => (!words || `${t.name} ${t.prompt}`.toLowerCase().includes(words)) && ({ all: true, on: t.enabled, off: !t.enabled, event: !!t.event }[which] ?? [t.project, ...(t.projects ?? [])].includes(which)))
  const save = async (tasks: ScheduledTask[]) => { await onSave(tasks).catch(onError) }
  const blank = (): ScheduledTask => ({ id: crypto.randomUUID(), name: '', prompt: '', cron: '0 9 * * *', enabled: true, project: settings.recentWorkspaces[0] ?? '', approvalMode: 'auto' })
  return (
    <Place label="Scheduled tasks" onClose={onClose}>
        <div className="place-head"><h1>{edit ? (settings.tasks.some((t) => t.id === edit.id) ? 'Edit task' : 'New task') : 'Scheduled'}</h1>{!edit && <button className="primary with-icon" onClick={() => setEdit(blank())}><Plus />New task</button>}<button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button></div>
        {!edit && <div className="segmented" role="tablist"><Button role="tab" aria-selected={page === 'tasks'} onClick={() => setPage('tasks')}>Tasks</Button><Button role="tab" aria-selected={page === 'runs'} onClick={() => setPage('runs')}>Runs{fresh ? ` (${fresh} new)` : ''}</Button></div>}
        {edit ? (
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault()
            try { await api.nextTimes(edit.cron) } catch (e) { return setProblem((e as Error).message) }
            const projects = edit.projects?.map((p) => p.trim()).filter(Boolean)
            const task = { ...edit, project: edit.project.trim(), projects: projects?.length ? projects : undefined, name: edit.name.trim() || edit.prompt.slice(0, 60) }
            await save(settings.tasks.some((t) => t.id === task.id) ? settings.tasks.map((t) => (t.id === task.id ? task : t)) : [...settings.tasks, task])
            setEdit(undefined)
          }}>
            <label className="field"><span>Name</span><input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <textarea aria-label="What to do" rows={4} required placeholder="What should the agent do?" value={edit.prompt} onChange={(e) => setEdit({ ...edit, prompt: e.target.value })} />
            {!edit.threadId && <label className="field"><span>Starts</span><select value={edit.event?.kind ?? ''} onChange={(e) => { const kind = e.target.value as '' | 'issue'; setEdit({ ...edit, event: kind ? { kind, of: edit.event?.of ?? '' } : undefined, cron: kind ? '*/5 * * * *' : '0 9 * * *', seen: undefined }) }}>{Object.entries(EVENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
            {edit.event && <><label className="field"><span>{{ issue: 'Only with the label', comment: 'Word', file: 'File in the project' }[edit.event.kind]}</span><input required={edit.event.kind !== 'issue'} value={edit.event.of} placeholder={{ issue: 'any', comment: '@agent', file: 'data/new.csv' }[edit.event.kind]} onChange={(e) => setEdit({ ...edit, event: { ...edit.event!, of: e.target.value }, seen: undefined })} /></label>{edit.event.kind !== 'file' && <small>Looked for every five minutes with the command line program of GitHub or GitLab. Only what people with write access to the repository wrote counts.</small>}</>}
            {!edit.event && <label className="field"><span>When</span>
              <select value={PRESETS.some(([c]) => c === edit.cron) ? edit.cron : ''} onChange={(e) => setEdit({ ...edit, cron: e.target.value || '*/30 * * * *' })}>
                {PRESETS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}<option value="">Custom</option>
              </select>
            </label>}
            {!edit.event && !PRESETS.some(([c]) => c === edit.cron) && <label className="field"><span>Custom (cron or RRULE)</span><input value={edit.cron} onChange={(e) => { setProblem(undefined); setEdit({ ...edit, cron: e.target.value }) }} /></label>}
            {!edit.event && <small>{preview.error ?? (preview.times?.length ? `Next: ${preview.times.map((t) => when(t)).join('; ')}` : 'This never comes up.')}</small>}
            {!edit.threadId && <>
              <label className="field"><span>Folders, one per line</span><textarea required rows={Math.min(6, 1 + (edit.projects?.length ?? 0))} value={[edit.project, ...(edit.projects ?? [])].join('\n')} onChange={(e) => { const [project = '', ...projects] = e.target.value.split('\n'); setEdit({ ...edit, project, projects: projects.length ? projects : undefined }) }} /></label>
              <label className="field"><span>Permissions</span><select value={edit.approvalMode} onChange={(e) => setEdit({ ...edit, approvalMode: e.target.value as ApprovalMode })}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="field"><span>Model</span><select value={edit.model ? `${edit.model.providerId}\n${edit.model.model}` : ''} onChange={(e) => setEdit({ ...edit, model: models.find(([k]) => k === e.target.value)?.[1] })}><option value="">The usual one</option>{models.map(([k, m]) => <option key={k} value={k}>{m.model}</option>)}</select></label>
              <label className="field"><span>Thinking</span><select value={edit.effort ?? ''} onChange={(e) => setEdit({ ...edit, effort: (e.target.value || undefined) as ScheduledTask['effort'] })}><option value="">As usual</option>{Object.entries(EFFORTS).filter(([k]) => k !== 'default').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="check"><input type="checkbox" checked={!!edit.worktree} onChange={(e) => setEdit({ ...edit, worktree: e.target.checked })} /><span>Work in a separate copy <small>Needs a git repository with a commit</small></span></label>
            </>}
            <small>Nobody may be around when it runs, so anything that would ask for approval is denied. Add command rules in Settings for what it needs.</small>
            {problem && <small className="bad">{problem}</small>}
            <div className="row end">{!edit.threadId && <Button type="button" disabled={!edit.prompt.trim()} title="Runs it once now, without saving it" onClick={() => api.testTask(edit).then((id) => { onClose(); onOpen(id) }, (e: Error) => setProblem(e.message))}>Try it</Button>}<span className="grow" /><Button type="button" onClick={() => setEdit(undefined)}>Cancel</Button><Button kind="primary">Save task</Button></div>
          </form>
        ) : page === 'runs' ? <>
          {!runs.length && <p className="hint">Nothing has run yet.</p>}
          <div className="runs">{runs.slice(0, 100).map((r) => <button key={r.threadId + r.at} className={r.thread.unread ? 'unread' : ''} onClick={() => { onClose(); onOpen(r.threadId) }}><strong className="grow">{r.task.name}</strong><small translate="no">{r.thread.project.split(/[\\/]/).pop()}</small><time>{when(r.at)}</time></button>)}</div>
          <footer>{fresh > 0 && <Button onClick={() => { for (const r of runs) if (r.thread.unread) void api.updateThread(r.threadId, { unread: false }).catch(onError) }}>Mark all as read</Button>}</footer>
        </> : (
          <>
            {!settings.tasks.length && <Empty icon={<CalendarCheck />} title="Schedule a task">Tasks run on their own while Zeroth is open. You can also type /schedule every 10m … in a thread.</Empty>}
            {settings.tasks.length > 3 && <div className="row"><input type="search" className="grow" aria-label="Find a task" placeholder="Find a task" value={query} onChange={(e) => setQuery(e.target.value)} />
              <select aria-label="Which tasks" value={which} onChange={(e) => setWhich(e.target.value as typeof which)}><option value="all">All</option><option value="on">Active</option><option value="off">Paused</option><option value="event">Waiting for an event</option>{[...new Set(settings.tasks.map((t) => t.project).filter(Boolean))].map((p) => <option key={p} value={p}>{folderName(p)}</option>)}</select></div>}
            {settings.tasks.length > 0 && !shown.length && <p className="hint">Nothing matches.</p>}
            {shown.map((t) => (
              <fieldset key={t.id}>
                <div className="row middle"><strong className="grow">{t.name}</strong>
                  <Button onClick={() => api.runTask(t.id).then((id) => { onClose(); onOpen(id) }, (e: Error) => setProblem(e.message))}>Run now</Button>
                  <Button onClick={() => save(settings.tasks.map((x) => (x.id === t.id ? { ...x, enabled: !x.enabled } : x)))}>{t.enabled ? 'Pause' : 'Resume'}</Button>
                  <Button onClick={() => setEdit(t)}>Edit</Button>
                  <Button onClick={() => save(settings.tasks.filter((x) => x.id !== t.id))}>Remove</Button>
                </div>
                <small>
                  {t.event ? `${EVENTS[t.event.kind]}${t.event.of ? ` (${t.event.of})` : ''}` : PRESETS.find(([c]) => c === t.cron)?.[1] ?? t.cron} · {t.threadId ? `continues “${threads.find((x) => x.id === t.threadId)?.title ?? 'a deleted thread'}”` : [t.project, ...(t.projects ?? [])].join(', ')} · {t.enabled ? `next ${when(times[t.id]) ?? 'never'}` : 'paused'}
                </small>
                {t.lastRun && <small>Last run {when(t.lastRun)} {(t.lastThreads ?? [t.lastThread]).flatMap((id) => threads.find((x) => x.id === id) ?? []).map((x, _, all) => <Button key={x.id} kind="link" onClick={() => { onClose(); onOpen(x.id) }}>{all.length > 1 ? x.project.split(/[\\/]/).pop() : 'Open'}</Button>)}</small>}
              </fieldset>
            ))}
            <h2>Start from</h2><div className="chips starters">{TEMPLATES.map(([label, t]) => <Button key={label} onClick={() => setEdit({ ...blank(), ...t })}>{label}</Button>)}</div>
            {problem && <p className="bad">{problem}</p>}
          </>
        )}
    </Place>
  )
}
