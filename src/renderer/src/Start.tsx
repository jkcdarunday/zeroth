import { Ellipsis, Folder, GitBranch, Laptop, MessageCircle, Server } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { farProject } from '../../shared/far'
import type { HostInfo, RepoInfo } from '../../shared/api'
import type { ContainerChoice, Settings, Thread } from '../../shared/types'
import { ContainerRows } from './ContainerParts'
import { api, isRemote } from './api'
import { Button } from './Button'
import { MenuButton, type MenuEntry } from './Menu'
import { hostName, isFull, projectName } from './places'
import { type Doings, computerChoices, projectChoices } from './threadMenu'

interface Where { thread: Thread; doings: Doings; hosts: HostInfo[]; /** Lets the user name a folder on a computer. */ onOther(host?: string): void; /** Starts there instead, with what was typed. */ onMove(project: string): void }

/** The name of the project in the question at the start, which is also how to choose another. */
export function ProjectPicker({ thread, doings: d, onOther, onMove, icon, children, className }: Omit<Where, 'hosts'> & { icon?: ReactNode; children: ReactNode; className?: string }) {
  const host = hostName(thread.project), items = () => projectChoices(d, thread.loose ? '' : thread.project, host, onMove, () => onOther(host))
  return <MenuButton icon={icon} className={className} label="Project" title={thread.loose ? 'Choose a project' : thread.project} search={d.projects.length > 6 ? 'Find a project' : undefined} items={items}>{children}</MenuButton>
}

/** Above the message box of a thread that has not begun: which computer, which project, and whether to work in a copy. */
export function StartStrip({ thread, doings: d, hosts, onOther, onMove }: Where) {
  const on = hosts.filter((h) => h.status === 'on').map((h) => h.name), host = hostName(thread.project)
  const [repo, setRepo] = useState<RepoInfo>()
  useEffect(() => { let live = true; setRepo(undefined); if (!thread.loose) api.projectInfo(thread.project).then((r) => { if (live) setRepo(r) }, () => {}); return () => { live = false } }, [thread.project, thread.loose])
  const start = thread.start ?? {}, set = (p: Thread['start']) => void api.updateThread(thread.id, { start: p }).catch(d.fail)
  const goTo = (h?: string) => { const known = d.projects.find((p) => hostName(p) === h); if (known) onMove(known); else if (h) onOther(h); else onMove('') }
  const more = (): MenuEntry[] => repo && !thread.worktree ? [
    { label: 'Work in the folder itself', icon: <Folder />, on: !start.worktree, run: () => set(undefined) },
    { label: 'Work in a separate copy', note: 'So threads cannot overwrite each other', icon: <GitBranch />, on: !!start.worktree, run: () => set({ withChanges: true, ...start, worktree: true }) },
    '-',
    { label: 'Start the copy from', items: [
      { label: 'Current state', note: repo.branch, on: !!start.worktree && !start.base, run: () => set({ worktree: true, withChanges: true }) },
      ...repo.branches.slice(0, 40).map((b) => ({ label: b, own: true, on: start.base === b, run: () => set({ worktree: true, base: b }) })),
    ] },
    { label: 'Bring along uncommitted changes', on: !!start.worktree && !start.base && !!start.withChanges, off: !!start.base, run: () => set({ worktree: true, withChanges: start.worktree ? !start.withChanges : true }) },
  ] : [{ label: thread.loose ? 'A chat without a project has an empty folder of its own' : 'This folder is not a git repository, so there are no separate copies', off: true }]
  return (
    <div className="start-strip" aria-label="Where to work">
      {on.length > 0 && <MenuButton icon={host ? <Server /> : <Laptop />} label="Computer" items={() => computerChoices(on, host, goTo)}><span translate={host ? 'no' : undefined}>{host ?? 'This computer'}</span></MenuButton>}
      <ProjectPicker icon={thread.loose ? <MessageCircle /> : <Folder />} thread={thread} doings={d} onOther={onOther} onMove={onMove}><span translate={thread.loose ? undefined : 'no'}>{thread.loose ? 'No project' : projectName(d.settings, thread.project)}</span></ProjectPicker>
      <MenuButton icon={start.worktree || thread.worktree ? <GitBranch /> : <Ellipsis />} label="How to work" title="Work in a separate copy, and more" items={more}>{start.worktree || thread.worktree ? start.base ? `Copy of ${start.base}` : 'Separate copy' : undefined}</MenuButton>
    </div>
  )
}

/** Adds a project: a folder that is there or a new one, and where its commands run. */
export function FolderPrompt({ host, initial = '', projects, onDone, onClose }: { host?: string; initial?: string; projects: Settings['projects']; onDone(project: string, choice?: ContainerChoice): Promise<void>; onClose(): void }) {
  const [there, setThere] = useState<boolean>(), [choice, setChoice] = useState<ContainerChoice>(), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string>()
  const [path, setPath] = useState(initial), full = isFull(path.trim()), project = host ? farProject(host, path.trim()) : path.trim()
  const [repo, setRepo] = useState<RepoInfo | null>(), [dirs, setDirs] = useState<Awaited<ReturnType<typeof api.listFolders>>>()
  const near = path.trim().replace(/[^/\\]*$/, '') || (full ? path.trim() : '~'), end = path.trim().slice(near === '~' ? 0 : near.length).toLowerCase()
  useEffect(() => { let live = true; api.listFolders(host ? farProject(host, near) : near).then((d) => live && setDirs(d), () => live && setDirs(undefined)); return () => { live = false } }, [near, host])
  useEffect(() => {
    let live = true
    setRepo(undefined)
    setThere(undefined)
    const timer = setTimeout(() => { if (full) { api.projectInfo(project).then((r) => live && setRepo(r ?? null), () => {}); api.listFolders(project).then(() => live && setThere(true), () => live && setThere(false)) } }, 150)
    return () => { live = false; clearTimeout(timer) }
  }, [project])
  const folder = project.replace(/(?<=[^/\\:])[/\\]$/, '')
  const add = async () => {
    setBusy(true); setWrong(undefined)
    try { if (there === false) await api.makeFolder(folder); await onDone(folder, choice) } catch (e) { setWrong((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <form className="dialog small new-project" role="dialog" aria-label="Add a project" onSubmit={(e) => { e.preventDefault(); if (full && !busy) void add() }}>
        <h1>{host ? `Add a project on ${host}` : 'Add a project'}</h1>
        <label>Folder<div className="row"><input autoFocus value={path} onChange={(e) => setPath(e.target.value)} placeholder="/path/to/project" />{!host && !isRemote && <Button type="button" onClick={async () => { const p = await api.pickFolder(); if (p) setPath(p) }}>Browse…</Button>}</div></label>
        {dirs && (host || isRemote) && <div className="dirs" role="group" aria-label="Folders there">{dirs.up && <Button type="button" onClick={() => setPath(`${dirs.up!.replace(/[/\\]$/, '')}/`)}>↑ Up</Button>}{dirs.names.filter((n) => n.toLowerCase().startsWith(end)).slice(0, 200).map((n) => <Button type="button" key={n} translate="no" onClick={() => setPath(`${dirs.at.replace(/[/\\]$/, '')}/${n}/`)}>{n}</Button>)}</div>}
        <p className="hint">{there === false ? 'This folder will be made.' : repo ? `A git repository${repo.branch ? `, on ${repo.branch}` : ''}.` : repo === null ? 'Not a git repository, so changes cannot be reviewed or undone there.' : ' '}</p>
        {!isRemote && <div className="rows"><ContainerRows value={{ ...projects[folder], ...choice }} project={full ? folder : undefined} onChange={(p) => setChoice({ ...choice, ...p })} /></div>}
        {wrong && <p className="warning" role="alert">{wrong}</p>}
        <footer><span className="grow" /><Button type="button" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!full || busy}>{there === false ? 'Make and open' : 'Open'}</Button></footer>
      </form>
    </div>
  )
}
