import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Columns2, Ellipsis, GitBranch, ListTree, Search, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Changes, GitAction } from '../../shared/api'
import { type FileDiff, hunkPatch, parseDiff } from '../../shared/diff'
import type { ImageData, Finding, ReviewScope, Settings, Thread } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { type FindingActions, FindingView, Hidden, HunkView, type LineTools } from './Hunks'
import { langOf } from './code'
import { MenuButton } from './Menu'
import { PictureChange } from './PictureChange'
import { folderName } from './places'
import { Diff } from './Timeline'

export { HunkView }
const kept = (key: string) => localStorage.getItem(key) === 'on'
const keep = (key: string, on: boolean) => { localStorage.setItem(key, on ? 'on' : 'off'); return on }

export interface ReviewComment { id: string; file: string; line: number; code: string; text: string; /** Where in a document: a cell, a slide, a page, a spot. */ place?: string; /** What it looks like. */ image?: ImageData }
const ALL = '*'
const isTest = (file: string) => /(^|\/)(tests?|__tests__|specs?|e2e)\/|[._-](test|spec)s?\.\w+$|(^|\/)test_[^/]+\.py$/i.test(file)
const SCOPES: Record<ReviewScope, string> = { unstaged: 'Not staged', all: 'Uncommitted', staged: 'Staged', turn: 'Last turn', branch: 'Whole branch' }

/** What the agent receives in front of the user's message. */
export const commentsToText = (comments: ReviewComment[], title = 'Review comments:\n') =>
  `${title}${comments.map((c) => `- ${c.file}${c.line ? `:${c.line}` : ''}${c.place ? ` (${c.place})` : ''}${c.code ? ` \`${c.code.trim().slice(0, 160)}\`` : ''}\n  ${c.text}`).join('\n')}`

export function Review({ git, onOpenThread, thread, running, comments, onComments, onFile, onError }: {
  git: Settings['git']; onOpenThread(id: string): void;
  thread: Thread; running: boolean; comments: ReviewComment[]; onComments(c: ReviewComment[]): void; onFile(f: string): void; onError(e: unknown): void
}) {
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState<string>()
  useEffect(() => { api.threadFolders(thread.id).then(setFolders, onError) }, [thread.id, onError])
  const [scope, setScope] = useState<ReviewScope>('unstaged'), [commit, setCommit] = useState<string>(), [base, setBase] = useState<string>()
  const [split, setSplit] = useState(() => kept('diff-split')), [space, setSpace] = useState(() => kept('diff-space')), [wrap, setWrap] = useState(() => !kept('diff-long'))
  const [listed, setListed] = useState(() => localStorage.getItem('diff-list') !== 'off'), [testsOpen, setTestsOpen] = useState(() => kept('diff-tests-open'))
  const [folded, setFolded] = useState<{ all?: boolean; n: number }>(), [query, setQuery] = useState<string>(), [found, setFound] = useState<[number, number]>([0, 0])
  const [amend, setAmend] = useState(false), [all, setAll] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const [changes, setChanges] = useState<Changes>(), [parts, setParts] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<{ text: string; undo?: boolean }>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState<string>()
  const request = useRef(0)
  const load = useCallback(() => {
    const mine = ++request.current
    // Everything at once: the changes of each folder, with its name in front of the files.
    if (folder === ALL) return void Promise.all([undefined, ...folders].map((f) => api.getChanges(thread.id, scope, undefined, f, { space }).then((c) => ({ f, c }), () => undefined))).then((all) => { if (mine === request.current) { setParts(Object.fromEntries(all.flatMap((x) => (x?.c.repo ? [[x.f ?? '', x.c.diff]] : [])))); setChanges({ diff: '', repo: all.find((x) => x?.c.repo)?.c.repo }) } })
    api.getChanges(thread.id, scope, scope === 'branch' ? base : undefined, folder, { commit, space }).then((c) => { if (mine === request.current) setChanges(c) }, onError)
  }, [thread.id, scope, folder, commit, base, space, folders, onError])
  const results = thread.messages.filter((m) => m.role === 'tool').length
  useEffect(load, [load, results, running])
  // Edits made in another program show up when the user comes back.
  useEffect(() => { window.addEventListener('focus', load); return () => window.removeEventListener('focus', load) }, [load])

  const act = async (action: GitAction, label: string, at = folder) => {
    setBusy(label)
    setNotice(undefined)
    try {
      const text = await api.gitAction(thread.id, action, at)
      if (action.type === 'revert') setNotice({ text: 'Reverted.', undo: true })
      else if (text) setNotice({ text })
      if (action.type === 'commit') { setMessage(''); setAmend(false) }
    } catch (e) { setNotice({ text: (e as Error).message }) }
    setBusy(undefined)
    load()
  }
  const full = (f: string) => (folder ? `${folder}/${f}` : f)
  const tools: LineTools = {
    open: (f) => onFile(full(f)),
    editor: (f, line) => void api.openInEditor(thread.id, f, line, folder).catch((e: Error) => setNotice({ text: e.message })),
    save: async (f, line, before, text) => { await api.editLine(thread.id, f, line, before, text, folder).catch((e: Error) => setNotice({ text: e.message })); load() },
  }
  const files = useMemo(() => (folder === ALL ? [] : parseDiff(changes?.diff ?? '')), [changes?.diff, folder])
  const groups = useMemo(() => (folder === ALL ? Object.entries(parts).map(([f, d]) => ({ folder: f, files: parseDiff(d) })).filter((g) => g.files.length) : []), [parts, folder])
  const repo = changes?.repo
  const findings = thread.findings ?? []
  // Findings on lines that this view does not show are listed at the top instead.
  const visible = new Set(files.flatMap((f) => f.hunks.flatMap((h) => h.lines.filter((l) => l.newNo).map((l) => `${f.path}:${l.newNo}`))))
  const elsewhere = findings.filter((f) => !visible.has(`${f.file}:${f.line}`))
  const dismiss = (f: Finding) => void api.updateThread(thread.id, { findings: findings.filter((x) => x.id !== f.id) }).catch(onError)
  const actions: FindingActions = {
    dismiss,
    fix: (f) => { onComments([...comments, asComment(f)]); dismiss(f) },
  }
  const [step, setStep] = useState(-1)
  /** Goes through them one by one, the most serious first, and unfolds the file if need be. */
  const toFinding = (by: number) => {
    const ordered = findings.toSorted((a, b) => RANK[a.severity] - RANK[b.severity]), n = (Math.max(step, by < 0 ? 0 : -1) + by + ordered.length) % ordered.length, f = ordered[n]!, at = () => body.current?.querySelector<HTMLElement>(`[data-finding="${CSS.escape(f.id)}"]`)
    setStep(n)
    if (!at()) body.current?.querySelector<HTMLButtonElement>(`[data-file="${CSS.escape(full(f.file))}"] .name[aria-expanded=false]`)?.click()
    requestAnimationFrame(() => { body.current?.querySelectorAll('.finding.now').forEach((x) => x.classList.remove('now')); at()?.classList.add('now'); at()?.scrollIntoView({ block: 'center' }) })
  }
  /** Looks through what is on the screen, so it finds only what is unfolded. */
  const find = (step: number, words = query ?? '') => {
    body.current?.querySelector('.here')?.classList.remove('here')
    const hits = words.trim() ? [...body.current!.querySelectorAll('.line > code, .file .name')].filter((c) => c.textContent!.toLowerCase().includes(words.toLowerCase())) : []
    const at = hits.length ? (found[0] + step + hits.length) % hits.length : 0
    setFound([at, hits.length])
    hits[at]?.parentElement!.classList.add('here')
    hits[at]?.scrollIntoView({ block: 'center' })
  }
  // A single commit is only looked at: there is nothing to stage or take back.
  const fixed = !!commit
  const pick = (s: ReviewScope, c?: string) => { setChanges(undefined); setScope(s); setCommit(c) }
  const own = useMemo(() => {
    if (!changes || repo) return []
    const by = new Map<string, string[]>()
    for (const m of thread.messages) for (const c of m.toolCalls ?? []) {
      const file = c.args.path
      if (typeof file !== 'string' || (c.name !== 'write_file' && c.name !== 'edit_file')) continue
      const lines = (v: unknown, sign: string) => String(v ?? '').split('\n').map((l) => sign + l)
      by.set(file, [...(by.get(file) ?? []), [...(c.name === 'edit_file' ? lines(c.args.old_text, '-') : []), ...lines(c.name === 'edit_file' ? c.args.new_text : c.args.content, '+')].join('\n')])
    }
    return [...by]
  }, [changes, repo, thread.messages])
  const paths = folder === ALL ? groups.flatMap((g) => g.files.map((f) => ({ f, at: g.folder ? `${g.folder}/${f.path}` : f.path }))) : files.map((f) => ({ f, at: full(f.path) }))
  const foldOf = (f: FileDiff) => folded?.all ?? (!testsOpen && isTest(f.path) ? true : undefined)
  const adds = files.reduce((n, f) => n + f.adds, 0), dels = files.reduce((n, f) => n + f.dels, 0)

  return (
    <>
      <div className="bar wrap">
        {folders.length > 0 && <select aria-label="Folder" value={folder ?? ''} onChange={(e) => { setChanges(undefined); setFolder(e.target.value || undefined) }}><option value={ALL}>All folders</option><option value="">{folderName(thread.project)}</option>{folders.map((f) => <option key={f} value={f}>{folderName(f)}</option>)}</select>}
        <select aria-label="What to show" value={commit ? `commit ${commit}` : scope} onChange={(e) => { const [s, c] = e.target.value.split(' '); pick(s === 'commit' ? 'unstaged' : s as ReviewScope, c) }}>
          {Object.entries(SCOPES).map(([k, v]) => <option key={k} value={k}>{v}{k === 'staged' && repo?.staged ? ` (${repo.staged})` : ''}</option>)}
          {!!repo?.log?.length && <optgroup label="One commit">{repo.log.map((c) => <option key={c.id} value={`commit ${c.id}`}>{c.title.slice(0, 70)}</option>)}</optgroup>}
        </select>
        {scope === 'branch' && !commit && !!repo?.branches.length && <select aria-label="Compared with" value={base ?? ''} onChange={(e) => setBase(e.target.value || undefined)}><option value="">since {repo.defaultBranch ?? 'the start'}</option>{repo.branches.filter((b) => b !== repo.branch).map((b) => <option key={b} value={b}>since {b}</option>)}</select>}
        {files.length > 0 && <span className="counts">{files.length} file{files.length > 1 ? 's' : ''} <i className="plus">+{adds}</i> <i className="minus">-{dels}</i></span>}
        <span className="grow" />
        {files.length > 0 && scope === 'unstaged' && !fixed && <Button disabled={!!busy} onClick={() => act({ type: 'stage', scope }, 'stage')}>Stage all</Button>}
        {files.length > 0 && scope === 'staged' && <Button disabled={!!busy} onClick={() => act({ type: 'unstage', scope }, 'unstage')}>Unstage all</Button>}
        {files.length > 0 && scope === 'turn' && <Button disabled={!!busy || running} onClick={() => act({ type: 'revert', scope }, 'revert')}>Undo this turn</Button>}
        <MenuButton arrow label="Review" title="Have a second agent look for problems" items={() => [
          ...(commit ? [{ label: 'This commit', run: () => void api.send(thread.id, `/review ${commit}`).catch(onError) }] : []),
          { label: 'What is not committed', off: running, run: () => void api.send(thread.id, '/review').catch(onError) }, { label: 'The whole branch', off: running, run: () => void api.send(thread.id, '/review branch').catch(onError) },
          { label: 'Compared with', off: running || !repo?.branches.length, items: (repo?.branches ?? []).slice(0, 40).map((b) => ({ label: b, own: true, run: () => void api.send(thread.id, `/review ${b}`).catch(onError) })) },
          { label: 'With wishes of your own…', run: () => window.dispatchEvent(new CustomEvent('insert-text', { detail: '/review ' })) },
        ]}>Review</MenuButton>
        {!thread.worktree && !folder && <Button disabled={running} title="The same in a thread of its own, so that this one stays as it is" onClick={() => api.createThread(thread.project).then(async (t) => { await api.updateThread(t.id, { title: 'Review' }); onOpenThread(t.id); await api.send(t.id, scope === 'branch' ? '/review branch' : '/review') }).catch(onError)}>In a new thread</Button>}
        {paths.length > 1 && <button className={`icon ${listed ? 'pressed' : ''}`} aria-label="List of files" aria-pressed={listed} title="The changed files beside the changes" onClick={() => setListed(keep('diff-list', !listed))}><ListTree /></button>}
        <button className={`icon ${split ? 'pressed' : ''}`} aria-label="Side by side" aria-pressed={split} title="Before and after side by side" onClick={() => setSplit(keep('diff-split', !split))}><Columns2 /></button>
        <MenuButton icon={<Ellipsis />} className="icon" label="More for the changes" title="More" items={() => [
          { label: 'Find in the changes', icon: <Search />, run: () => { setFound([0, 0]); setQuery('') } },
          { label: 'Fold all files', run: () => setFolded({ all: true, n: Date.now() }) }, { label: 'Unfold all files', run: () => setFolded({ all: false, n: Date.now() }) }, { label: 'Keep tests folded', on: !testsOpen, run: () => { setTestsOpen(keep('diff-tests-open', !testsOpen)); setFolded({ n: Date.now() }) } }, '-',
          { label: 'Ignore changes of spaces', on: space, run: () => setSpace(keep('diff-space', !space)) }, { label: 'Wrap long lines', on: wrap, run: () => { setWrap(!wrap); keep('diff-long', wrap) } }, '-',
          { label: 'Copy as a patch', off: !changes?.diff, run: () => void navigator.clipboard.writeText(changes!.diff) },
          { label: 'Undo all of this', bad: true, off: !files.length || fixed || space || scope !== 'unstaged' || running, run: () => { if (confirm(`Take back what is not staged in ${files.length} file${files.length > 1 ? 's' : ''}?`)) void act({ type: 'revert', scope }, 'revert') } },
        ]} />
      </div>
      {notice && <div className="notice"><span>{notice.text}</span>{notice.undo && <Button onClick={() => act({ type: 'undo-revert' }, 'undo')}>Undo</Button>}<Button aria-label="Dismiss" onClick={() => setNotice(undefined)}>×</Button></div>}
      {query !== undefined && <form className="find" onSubmit={(e) => { e.preventDefault(); find(1) }}>
        <input autoFocus aria-label="Find in the changes" placeholder="Find in the changes" value={query} onChange={(e) => { setQuery(e.target.value); find(-found[0], e.target.value) }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(undefined) } }} />
        <small>{query && (found[1] ? `${found[0] + 1} of ${found[1]}` : 'Nothing found')}</small>
        <button type="button" className="icon" aria-label="Previous" title="Previous" onClick={() => find(-1)}><ArrowUp /></button><button className="icon" aria-label="Next" title="Next"><ArrowDown /></button><button type="button" className="icon" aria-label="Close search" title="Close search" onClick={() => setQuery(undefined)}><X /></button>
      </form>}
      <div className="diff-row">
      {listed && paths.length > 1 && <nav className="diff-files" aria-label="Changed files">{paths.map(({ f, at }) => { const cut = f.path.lastIndexOf('/') + 1; return (
        <button key={at} title={at} onClick={() => body.current?.querySelector(`[data-file="${CSS.escape(at)}"]`)?.scrollIntoView({ block: 'start' })}><span translate="no">{f.path.slice(cut)}{cut > 0 && <small>{f.path.slice(0, cut - 1)}</small>}</span><span className="counts">{f.status === 'added' ? 'new' : f.status === 'deleted' ? 'gone' : f.binary ? 'changed' : <><i className="plus">+{f.adds}</i> <i className="minus">-{f.dels}</i></>}</span></button>) })}</nav>}
      <div className={`changes ${wrap ? '' : 'long'}`} ref={body}>
        {findings.length > 1 && <div className="find findings-bar"><strong>{findings.length} findings</strong><small>{step >= 0 && `${Math.min(step, findings.length - 1) + 1} of ${findings.length}`}</small>
          <button type="button" className="icon" aria-label="Previous finding" title="Previous" onClick={() => toFinding(-1)}><ArrowUp /></button><button type="button" className="icon" aria-label="Next finding" title="Next" onClick={() => toFinding(1)}><ArrowDown /></button>
          <span className="grow" /><Button onClick={() => { onComments([...comments, ...findings.map(asComment)]); void api.updateThread(thread.id, { findings: [] }).catch(onError) }}>Ask to fix all</Button><Button onClick={() => void api.updateThread(thread.id, { findings: [] }).catch(onError)}>Dismiss all</Button></div>}
        {elsewhere.map((f) => <FindingView key={f.id} f={f} actions={actions} where />)}
        {!changes ? null : !repo ? <><p className="hint">{own.length ? 'This folder is not a git repository. These are the edits made in this thread, in their order.' : 'This folder is not a git repository, so there is nothing to compare against.'} <Button disabled={!!busy || running} onClick={() => act({ type: 'init' }, 'init')}>Make it one</Button></p>{own.map(([f, parts]) => <section className="file" key={f}><header><Button className="name" onClick={() => onFile(f)}>{f}</Button></header>{parts.map((p, i) => <pre className="own" key={i}><Diff text={p} lang={langOf(f)} /></pre>)}</section>)}</>
          : folder === ALL ? (groups.length ? groups.map((g) => <div key={g.folder} className="folder-group"><h3 translate="no">{folderName(g.folder || thread.project)}</h3>{g.files.map((f) => { const at = g.folder || undefined, whole = at ? `${at}/${f.path}` : f.path; return (
            <FileView key={`${whole} ${folded?.n ?? ''}`} threadId={thread.id} folder={at} full={whole} folded={foldOf(f)} fixed={space} split={split} file={f} scope={scope} busy={!!busy} comments={comments} onComments={onComments} act={(a, l) => act(a, l, at)} findings={at ? [] : findings.filter((x) => x.file === f.path)} actions={actions}
              tools={{ open: () => onFile(whole), editor: (_f, line) => void api.openInEditor(thread.id, f.path, line, at).catch(onError), save: async (_f, line, before, text) => { await api.editLine(thread.id, f.path, line, before, text, at).catch(onError); load() } }} />) })}</div>) : <p className="hint">Nothing here in any of the folders.</p>)
          : !files.length ? <p className="hint">{fixed ? 'This commit changed no files.' : { all: 'Nothing here. All changes are committed.', unstaged: 'Nothing here. All changes are staged or committed.', staged: 'Nothing is staged.', turn: 'The last turn changed no files.', branch: 'No changes compared with the starting branch.' }[scope]}</p>
          : files.map((f) => (
            <FileView key={`${f.path} ${folded?.n ?? ''}`} threadId={thread.id} folder={folder} full={full(f.path)} folded={foldOf(f)} fixed={fixed || space} split={split} file={f} tools={tools} scope={scope} busy={!!busy} comments={comments} onComments={onComments} act={act} findings={findings.filter((x) => x.file === f.path)} actions={actions} />
          ))}
      </div>
      </div>
      {repo && folder !== ALL && (
        <div className="commit">
          <textarea aria-label="Commit message" rows={2} placeholder={amend ? 'Commit message (empty keeps the last one)' : 'Commit message'} value={message} onChange={(e) => setMessage(e.target.value)} />
          <div className="row">
            <Button disabled={!!busy || running} onClick={async () => {
              setBusy('suggest')
              try { setMessage(await api.suggestCommitMessage(thread.id)) } catch (e) { setNotice({ text: (e as Error).message }) }
              setBusy(undefined)
            }}>{busy === 'suggest' ? 'Writing…' : 'Write it for me'}</Button>
            {repo.ahead > 0 && repo.branch !== repo.defaultBranch?.replace(/^origin\//, '') && <Button disabled={!!busy || running} title="Title and text for a pull request, from everything on this branch" onClick={async () => {
              setBusy('describe')
              try { setMessage(await api.suggestPullRequest(thread.id)) } catch (e) { setNotice({ text: (e as Error).message }) }
              setBusy(undefined)
            }}>{busy === 'describe' ? 'Writing…' : 'Describe the branch'}</Button>}
            <span className="grow" />
            <BranchControl prefix={git.branchPrefix} thread={thread} branch={repo.branch} branches={repo.branches} busy={!!busy} act={act} />
            {repo.branch && repo.hasRemote && repo.ahead > 0 && <Button disabled={!!busy} onClick={() => confirm(`Push ${repo.branch} to its remote?`) && act({ type: 'push' }, 'push')}>Push {repo.ahead}</Button>}
            {git.forcePush && repo.branch && repo.hasRemote && repo.ahead > 0 && repo.branch !== repo.defaultBranch?.replace(/^origin\//, '') && <Button disabled={!!busy} title="Replaces the branch on the remote, unless somebody else pushed in the meantime" onClick={() => confirm(`Replace ${repo.branch} on its remote with what is here? Commits that are only there are lost.`) && act({ type: 'push', force: true }, 'push')}>Force push</Button>}
            {repo.branch && repo.hasRemote && repo.branch !== repo.defaultBranch?.replace(/^origin\//, '') && <Button data-pull disabled={!!busy} title="Uses the text above, or your last commit message" onClick={() => {
              const [title = '', ...rest] = (message.trim() || repo.lastCommit || '').split('\n')
              if (confirm(`Push ${repo.branch} and open a pull request titled "${title}"?`)) void act({ type: 'pull-request', title, body: rest.join('\n').trim() }, 'pr')
            }}>Pull request</Button>}
            <Button kind="primary" disabled={!!busy || (!message.trim() && !amend)} onClick={() => act({ type: 'commit', message, amend, all: all || undefined }, 'commit')}>{amend ? 'Change last commit' : repo.staged && !all ? 'Commit staged' : 'Commit all'}</Button>
            <MenuButton icon={<ChevronDown />} className="icon" label="How to commit" title="How to commit" items={() => [{ label: 'With what is not staged', on: all || !repo.staged, off: !repo.staged, run: () => setAll(!all) }, { label: 'Change the last commit', note: repo.lastCommit?.split('\n')[0]?.slice(0, 50), on: amend, off: !repo.lastCommit, run: () => { if (!amend && !message.trim()) setMessage(repo.lastCommit ?? ''); setAmend(!amend) } }]} />
          </div>
        </div>
      )}
    </>
  )
}

function BranchControl({ prefix, thread, branch, branches, busy, act }: { prefix: string; thread: Thread; branch?: string; branches: string[]; busy: boolean; act(a: GitAction, l: string): Promise<void> }) {
  const [naming, setNaming] = useState(false)
  return (
    <>
      {thread.worktree && <Button disabled={busy} title="Copy this thread's changes into your project folder" onClick={() => act({ type: 'apply-to-project' }, 'apply')}>Apply to project</Button>}
      {naming ? (
        <input autoFocus className="branch" aria-label="Branch name" placeholder="Branch name" defaultValue={prefix} onBlur={() => setNaming(false)} onKeyDown={(e) => {
          if (e.key === 'Escape') setNaming(false)
          if (e.key === 'Enter' && e.currentTarget.value.trim()) { void act({ type: 'branch', name: e.currentTarget.value.trim() }, 'branch'); setNaming(false) }
        }} />
      ) : <>
        {branch && <MenuButton icon={<GitBranch />} arrow label="Switch branch" title="Switch to another branch" search="Find a branch" items={() => branches.map((b) => ({ label: b, on: b === branch, run: () => { if (b !== branch) void act({ type: 'switch', name: b }, 'switch') } }))}>{branch}</MenuButton>}
        <Button disabled={busy} title="Create a branch here" onClick={() => setNaming(true)}>{branch ? 'New branch' : 'Create branch'}</Button>
      </>}
    </>
  )
}

const RANK = { high: 0, medium: 1, low: 2 }, asComment = (f: Finding): ReviewComment => ({ id: f.id, file: f.file, line: f.line, code: '', text: f.text })
const FileView = memo(({ threadId, folder, full, folded, fixed, split, file, tools, scope, busy, comments, onComments, act, findings, actions }: {
  threadId: string; /** A further one of the project that it is in. */ folder?: string; full: string; folded?: boolean; fixed: boolean; split: boolean; findings: Finding[]; actions: FindingActions; tools: LineTools
  file: FileDiff; scope: ReviewScope; busy: boolean; comments: ReviewComment[]; onComments(c: ReviewComment[]): void; act(a: GitAction, l: string): Promise<void>
}) => {
  const [open, setOpen] = useState(folded === undefined ? file.adds + file.dels < 800 : !folded)
  const text = useRef<Promise<string[]>>(undefined)
  const picture = <PictureChange threadId={threadId} file={file} folder={folder} />
  useEffect(() => { text.current = undefined }, [file])
  // Only the files as they are now can be read, so what is staged or in a commit shows no more than git gives.
  const more = !fixed && scope !== 'staged' && file.status === 'modified' ? () => (text.current ??= api.readFile(threadId, full).then((v) => { if (v.text === undefined) throw new Error('no text'); return v.text.split('\n') })) : undefined
  const buttons = (patch?: string) => !fixed && (
    <span className="ops">
      {(scope === 'unstaged' || scope === 'turn') && <Button disabled={busy} onClick={() => act({ type: 'revert', scope, file: file.path, patch }, 'revert')}>Revert</Button>}
      {scope === 'unstaged' && <Button disabled={busy} onClick={() => act({ type: 'stage', scope, file: file.path, patch }, 'stage')}>Stage</Button>}
      {scope === 'staged' && <Button disabled={busy} onClick={() => act({ type: 'unstage', scope, file: file.path, patch }, 'unstage')}>Unstage</Button>}
    </span>
  )
  return (
    <section className="file" data-file={full}>
      <header>
        <button className="name" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronDown /> : <ChevronRight />}{file.path}</button>
        {file.status !== 'modified' && <small>{file.status}</small>}
        {!file.binary && <span className="counts"><i className="plus">+{file.adds}</i> <i className="minus">-{file.dels}</i></span>}
        {file.status !== 'deleted' && !file.binary && <span className="ops"><Button title="See and edit the whole file" onClick={() => tools.open(file.path)}>Open</Button></span>}
        {buttons()}
      </header>
      {open && (file.binary ? picture : <>{/\.svg$/i.test(file.path) && picture}{file.hunks.map((h, i) => (
        <div className="hunk" key={h.header + h.raw.length}>
          {more && <Hidden file={file.path} load={more} from={i ? end(file.hunks[i - 1]!) + 1 : 1} to={start(h) - 1} />}
          {file.hunks.length > 1 && <div className="hunkbar"><code>{h.header}</code>{buttons(hunkPatch(file, h))}</div>}
          <HunkView file={file.path} hunk={h} comments={comments} onComments={onComments} findings={findings} actions={actions} split={split} tools={scope === 'staged' || fixed ? undefined : tools} />
        </div>
      ))}{more && !!file.hunks.length && <Hidden file={file.path} load={more} from={end(file.hunks.at(-1)!) + 1} />}</>)}
    </section>
  )
})

const start = (h: FileDiff['hunks'][number]) => h.lines.find((l) => l.newNo)?.newNo ?? 1
const end = (h: FileDiff['hunks'][number]) => h.lines.findLast((l) => l.newNo)?.newNo ?? 0
