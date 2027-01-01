import { Ellipsis, Pin, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type FileDiff, parseDiff } from '../../shared/diff'
import type { Finding, LineTalk, TextFile, PullDetail, PullFilter, PullReview, PullSummary, ThreadMeta } from '../../shared/types'
import { Place } from './Place'
import { api } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { HunkView, type ReviewComment } from './Review'
import { folderName } from './places'
import { Markdown } from './Timeline'

const ALL = '*'
export interface Draft { text: string; files?: TextFile[] }
const FILTERS: Record<PullFilter, string> = { review: 'Waiting for my review', mine: 'Mine', assigned: 'Assigned to me', all: 'All open' }
const DECISIONS: Record<string, string> = { APPROVED: 'Approved', CHANGES_REQUESTED: 'Changes requested', REVIEW_REQUIRED: 'Needs review' }
const MERGE = { merge: 'Merge', squash: 'Squash and merge', rebase: 'Rebase and merge' }
const tally = (p: PullSummary) => p.checks.some((c) => c.state === 'failed') ? 'failed' : p.checks.some((c) => c.state === 'running') ? 'running' : p.checks.length ? 'passed' : ''
const MARK = { passed: '✓', failed: '!', running: '…', '': '' }

export function Pulls({ projects, at, threads, method, onOpen, onClose }: { /** The one to show at the start. */ at?: { project: string; number: number }; threads: ThreadMeta[]; projects: string[]; method: keyof typeof MERGE; onOpen(threadId: string, draft?: Draft): void; onClose(): void }) {
  const [project, setProject] = useState(at?.project ?? projects[0] ?? ''), [query, setQuery] = useState('')
  const [pins, setPins] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('pulls-pinned') ?? '[]') } catch { return [] } })
  const pin = (url: string) => setPins((x) => { const n = x.includes(url) ? x.filter((y) => y !== url) : [...x, url]; localStorage.setItem('pulls-pinned', JSON.stringify(n)); return n })
  const [filter, setFilter] = useState<PullFilter>('review')
  const [list, setList] = useState<PullSummary[]>()
  const [chosen, setChosen] = useState(at)
  const first = useRef(true)
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    let live = true
    setList(undefined); setProblem(undefined); if (!first.current) setChosen(undefined)
    first.current = false
    const of = (p: string) => api.listPulls(p, filter).then((l) => l.map((x) => ({ ...x, project: p })))
    if (project !== ALL) { if (project) of(project).then((l) => live && setList(l), (e: Error) => live && setProblem(e.message)) }
    // Folders that are no repository of GitHub or GitLab are left out silently.
    else void Promise.allSettled(projects.map(of)).then((all) => { if (!live) return; const good = all.flatMap((a) => (a.status === 'fulfilled' ? a.value : [])); if (!good.length && all.every((a) => a.status === 'rejected')) setProblem((all[0] as PromiseRejectedResult | undefined)?.reason?.message ?? 'There are no projects.'); else setList(good.sort((a, b) => b.updatedAt - a.updatedAt)) })
    return () => { live = false }
  }, [project, filter])
  const words = query.trim().toLowerCase(), number = Number(/(?:\/(?:pull|merge_requests)\/|^#?)(\d+)(?:\D|$)/.exec(query.trim())?.[1])
  const shown = (list ?? []).filter((p) => !words || `#${p.number} ${p.title} ${p.author} ${p.branch}`.toLowerCase().includes(words)).sort((a, b) => Number(pins.includes(b.url)) - Number(pins.includes(a.url)))
  const below = (p: PullSummary) => list?.find((x) => x !== p && x.project === p.project && x.branch === p.base)
  return (
    <Place label="Pull requests" className="pulls" onClose={onClose}>
        <div className="list">
          <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)}>{projects.length > 1 && <option value={ALL}>All projects</option>}{projects.map((p) => <option key={p} value={p}>{folderName(p)}</option>)}</select>
          <input type="search" aria-label="Find a pull request" placeholder="Find, or a number or link" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && number && project && project !== ALL) setChosen({ project, number }) }} />
          <select aria-label="Which pull requests" value={filter} onChange={(e) => setFilter(e.target.value as PullFilter)}>{Object.entries(FILTERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {problem ? <p className="hint bad">{problem}</p> : !list ? <p className="hint">{project ? 'Loading…' : 'Start a thread in a project first.'}</p> : !shown.length ? <p className="hint">{number && project !== ALL ? `Press Enter to open #${number}.` : 'Nothing here.'}</p> : shown.map((p) => (
            <button key={p.url} className={`pull ${p.number === chosen?.number && p.project === chosen.project ? 'on' : ''}`} onClick={() => setChosen({ project: p.project!, number: p.number })} onContextMenu={(e) => { e.preventDefault(); pin(p.url) }}>
              <span>{pins.includes(p.url) && <Pin />}{p.title}</span><small>{project === ALL && <><span translate="no">{folderName(p.project!)}</span> </>}{tally(p) && <span className={`check-mark ${tally(p)}`}>{MARK[tally(p)]} </span>}#{p.number} by {p.author}{p.draft ? ', draft' : p.decision ? `, ${DECISIONS[p.decision]?.toLowerCase() ?? p.decision}` : ''}{below(p) ? `, on top of #${below(p)!.number}` : ''}</small>
            </button>
          ))}
        </div>
        {chosen ? <Pull key={`${chosen.project} ${chosen.number}`} project={chosen.project} number={chosen.number} threads={threads.filter((t) => t.pull === chosen.number && t.project === chosen.project && !t.parentId)} pinned={pins} onPin={pin} method={method} onOpen={onOpen} onClose={onClose} />
          : <div className="detail"><header><span className="grow" /><button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button></header><p className="hint pick-one">Pick a pull request to see it here.</p></div>}
    </Place>
  )
}

/** Which files were looked at, by what they held then: a file that changed since has to be looked at again. */
const SEEN = 'pulls-seen'
const looked = (): Record<string, string[]> => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '{}') } catch { return {} } }
const markOf = (f: FileDiff) => { let n = 0; for (const c of f.path + f.hunks.map((h) => h.raw).join('')) n = (n * 31 + c.charCodeAt(0)) | 0; return `${f.path} ${n}` }

function Pull({ project, number, threads, method, pinned, onPin, onOpen, onClose }: { /** Those about it. */ threads: ThreadMeta[]; pinned: string[]; onPin(url: string): void; project: string; number: number; method: keyof typeof MERGE; onOpen(id: string, draft?: Draft): void; onClose(): void }) {
  const [found, setFound] = useState<Finding[]>([]), [editing, setEditing] = useState<{ title: string; body: string }>()
  useEffect(() => { api.pullFindings(project, number).then(setFound, () => {}) }, [])
  const [p, setP] = useState<PullDetail>()
  const [tab, setTab] = useState<'summary' | 'changes'>('summary')
  const [comments, setComments] = useState<(ReviewComment & { side: 'LEFT' | 'RIGHT' })[]>([])
  const key = `${project}#${number}`, [seen, setSeen] = useState(() => new Set(looked()[key]))
  const see = (mark: string) => { const n = new Set(seen); if (!n.delete(mark)) n.add(mark); setSeen(n); localStorage.setItem(SEEN, JSON.stringify(Object.fromEntries([...Object.entries(looked()).filter(([k]) => k !== key), [key, [...n]]].slice(-60)))) }
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const load = () => api.viewPull(project, number).then(setP, (e: Error) => setNotice(e.message))
  useEffect(() => { void load() }, [])
  const files = useMemo(() => parseDiff(p?.diff ?? ''), [p?.diff])
  const act = async (label: string, job: () => Promise<void>) => {
    setBusy(label); setNotice(undefined)
    await job().catch((e: Error) => setNotice(e.message))
    setBusy(undefined)
  }
  const start = (label: string, job?: string) => act(label, async () => { const t = await api.pullThread(project, number, job); onOpen(t.id, t.draft); onClose() })
  const reply = (id: string, text: string) => { if (text.trim() && confirm(`Post this reply on #${number}? It appears on the site under your name.`)) void act('reply', async () => { await api.pullReply(project, number, id, text.trim()); await load() }) }
  const failing = p?.checks.filter((c) => c.state === 'failed' && c.job).length ?? 0, open = p?.lines.filter((l) => !l.done) ?? []
  const merge = () => {
    const bad = p!.checks.filter((c) => c.state !== 'passed').length
    if (!confirm(`${MERGE[method]} #${number} into ${p!.base}? This happens online, under your name.${bad ? ` ${bad} check${bad > 1 ? 's have' : ' has'} not passed.` : ''}`)) return
    void act('merge', async () => { await api.mergePull(project, number, method, p!.head); setNotice('Merged.'); await load() })
  }
  const later = () => { if (confirm(`${MERGE[method]} #${number} into ${p!.base} as soon as all its checks have passed? This happens online, under your name, while Zeroth is open, and not if something else is pushed before.`)) void act('merge', async () => { await api.mergeLater(project, number, { method, head: p!.head }); await load() }) }
  const take = (l: LineTalk) => void act('take', async () => { const id = await api.pullApply(project, number, l.id, l.at); onOpen(id); onClose() })
  const submit = (event: PullReview['event'], label: string) => {
    if (!confirm(`${label} on #${number}? This is posted online, under your name.`)) return
    void act('submit', async () => {
      await api.submitReview(project, number, { event, body: body.trim(), comments: comments.map(({ file, line, side, text }) => ({ file, line, side, text })) })
      setComments([]); setBody(''); setNotice('Posted.')
      await load()
    })
  }
  return (
    <div className="detail">
      <header>
        <div className="grow"><strong>{p?.title ?? 'Loading…'}</strong>{p && <small>#{p.number} by {p.author}, {p.branch} into {p.base}{p.state === 'MERGED' ? ', merged' : p.state === 'CLOSED' ? ', closed' : p.draft ? ', draft' : ''}{p.decision ? `. ${DECISIONS[p.decision] ?? p.decision}` : ''}</small>}</div>
        <Button kind="primary" disabled={!p || !!busy} title="Opens the pull request in a separate copy and looks for problems" onClick={() => start('review')}>{busy === 'review' ? 'Starting…' : 'Review with agent'}</Button>
        {p?.state === 'OPEN' && (p.draft ? <Button disabled={!!busy} title="Open it for review" onClick={() => act('ready', async () => { await api.pullReady(project, number); await load() })}>Ready for review</Button>
          : <Button disabled={!!busy || p.conflicts} title={p.conflicts ? `It has conflicts with ${p.base}` : `Merges into ${p.base} online`} onClick={merge}>{busy === 'merge' ? 'Merging…' : MERGE[method]}</Button>)}
        {p && <MenuButton icon={<Ellipsis />} className="icon" label="More for this pull request" title="More" items={() => [
          p.state === 'OPEN' && !p.draft && !p.later && p.checks.some((c) => c.state !== 'passed') && { label: 'Merge when the checks pass', run: later },
          { label: pinned.includes(p.url) ? 'Unpin' : 'Pin', run: () => onPin(p.url) }, { label: 'Open in the browser', run: () => void window.open(p.url) }, { label: 'Copy the link', run: () => void navigator.clipboard.writeText(p.url) }, '-',
          { label: 'Change title and text', run: () => setEditing({ title: p.title, body: p.body }) }, { label: 'Fix all failed checks', off: !failing, run: () => void start('fix', 'all') }, { label: 'Work through the comments', off: !p.lines.length && !p.talk.some((t) => t.state), run: () => void start('fix', 'comments') },
        ]} />}
        <button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button>
      </header>
      <div className="filters"><Button className={tab === 'summary' ? 'on' : ''} onClick={() => setTab('summary')}>Summary</Button><Button className={tab === 'changes' ? 'on' : ''} onClick={() => setTab('changes')}>Changes{files.length ? ` ${files.length}` : ''}</Button></div>
      {notice && <div className="notice"><span>{notice}</span><Button aria-label="Dismiss" onClick={() => setNotice(undefined)}>×</Button></div>}
      {p?.later && p.state === 'OPEN' && <div className="notice"><span>It merges by itself once all its checks have passed.{p.later.trouble ? ` The last try failed: ${p.later.trouble}` : ''}</span><Button onClick={() => act('merge', async () => { await api.mergeLater(project, number); await load() })}>Do not merge</Button></div>}
      <div className="changes">
        {p && editing && <form className="stack" onSubmit={(e) => { e.preventDefault(); if (confirm(`Change the title and text of #${number}? This happens on the site, under your name.`)) void act('edit', async () => { await api.pullEdit(project, number, editing.title, editing.body); setEditing(undefined); await load() }) }}><input autoFocus aria-label="Title" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} /><textarea aria-label="Text" rows={10} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} /><div className="row end"><Button type="button" onClick={() => setEditing(undefined)}>Cancel</Button><Button kind="primary" disabled={!editing.title.trim()}>Save</Button></div></form>}
        {p && !editing && tab === 'summary' && (
          <div className="plan-doc">
            {failing > 1 && <Button disabled={!!busy} onClick={() => start('fix', 'all')}>Fix all {failing} failed checks</Button>}
            {p.checks.map((c, i) => <div className="row middle" key={i}><span className={`check-mark ${c.state}`}>{MARK[c.state]}</span><span className="grow">{c.name}</span>{c.state === 'failed' && c.job && <Button disabled={!!busy} title="Starts a thread with the log of this check" onClick={() => start(`fix ${i}`, c.job)}>{busy === `fix ${i}` ? 'Starting…' : 'Fix with agent'}</Button>}</div>)}
            {threads.length > 0 && <div className="row wrap middle"><small>Threads</small>{threads.map((t) => <Button key={t.id} onClick={() => { onOpen(t.id); onClose() }}>{t.title}</Button>)}</div>}
            <Markdown text={p.body || '*No description.*'} />
            {open.length > 0 && <><h3>On lines</h3>{[...new Set(open.map((l) => l.id))].map((id) => <LineThread key={id} talk={open.filter((l) => l.id === id)} where busy={!!busy} onTake={take} onReply={(t) => reply(id, t)} />)}</>}
            {p.talk.map((c, i) => <div className="talk" key={i}><small>{c.author}{c.state === 'APPROVED' ? ' approved' : c.state === 'CHANGES_REQUESTED' ? ' requested changes' : ''}, {new Date(c.at).toLocaleString()}</small><Markdown text={c.text} /></div>)}
          </div>
        )}
        {p && tab === 'changes' && files.map((f) => (
          <section className="file" key={f.path}>
            <header><span className="name">{f.path}</span><span className="counts"><i className="plus">+{f.adds}</i> <i className="minus">-{f.dels}</i></span>
              <label className="check"><input type="checkbox" checked={seen.has(markOf(f))} onChange={() => see(markOf(f))} /><span>Viewed</span></label></header>
            {!seen.has(markOf(f)) && [...new Set(open.filter((l) => l.file === f.path).map((l) => l.id))].map((id) => <LineThread key={id} talk={open.filter((l) => l.id === id)} busy={!!busy} onTake={take} onReply={(t) => reply(id, t)} />)}
            {!seen.has(markOf(f)) && (f.binary ? <p className="hint">Binary file</p> : f.hunks.map((h) => (
              <HunkView key={h.header} file={f.path} hunk={h} findings={[]} actions={{ fix() {}, dismiss() {} }} comments={comments}
                onComments={(next) => setComments(next.map((c) => ({ side: h.lines.some((l) => l.kind === 'del' && l.oldNo === c.line && l.text === c.code) ? 'LEFT' : 'RIGHT', ...c })))} />
            )))}
          </section>
        ))}
      </div>
      {p && (
        <div className="commit">
          <textarea aria-label="Review text" rows={2} placeholder={comments.length ? `Your review, with ${comments.length} line comment${comments.length > 1 ? 's' : ''}` : 'Your review'} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="row">{found.length > 0 && <Button title="From the review by an agent. You can change or remove each before you post them." onClick={() => { setComments((c) => [...c, ...found.map((f) => ({ id: f.id, file: f.file, line: f.line, code: '', text: f.text, side: 'RIGHT' as const }))]); setFound([]); setTab('changes') }}>Add {found.length} finding{found.length > 1 ? 's' : ''}</Button>}<span className="grow" />
            <Button disabled={!!busy || (!body.trim() && !comments.length)} onClick={() => submit('COMMENT', 'Comment')}>Comment</Button>
            <Button disabled={!!busy || !body.trim()} onClick={() => submit('REQUEST_CHANGES', 'Request changes')}>Request changes</Button>
            <Button kind="primary" disabled={!!busy} onClick={() => submit('APPROVE', 'Approve')}>Approve</Button>
          </div>
        </div>
      )}
    </div>
  )
}

function LineThread({ talk, where, busy, onTake, onReply }: { /** Puts a suggested change into the files. */ onTake(l: LineTalk): void; talk: LineTalk[]; where?: boolean; busy: boolean; onReply(text: string): void }) {
  const [text, setText] = useState('')
  return <div className="talk line-talk">{<small>{where && <code>{talk[0]!.file}:</code>}line {talk[0]!.line}</small>}
    {talk.map((c, i) => <div key={i}><small>{c.author}, {new Date(c.at).toLocaleString()}</small><Markdown text={c.text} />{c.change && <Button disabled={busy} title="In a separate copy, where you can look at it, commit and push" onClick={() => onTake(c)}>Put into the files</Button>}</div>)}
    <div className="row"><input className="grow" aria-label="Reply" placeholder="Reply" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { onReply(text); setText('') } }} /><Button disabled={busy || !text.trim()} onClick={() => { onReply(text); setText('') }}>Reply</Button></div></div>
}
