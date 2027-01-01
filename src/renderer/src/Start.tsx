import { Container, Ellipsis, Folder, GitBranch, Laptop, MessageCircle, Server } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import type { HostInfo, RepoInfo } from '../../shared/api'
import type { Thread } from '../../shared/types'
import { api } from './api'
import { MenuButton, type MenuEntry } from './Menu'
import { hostName, projectName } from './places'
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
  const more = (): MenuEntry[] => repo && !repo.lastCommit ? [{ label: 'Separate copies need a first commit', off: true }] : repo && !thread.worktree ? [
    { label: 'Work in the folder itself', icon: <Folder />, on: !start.worktree, run: () => set(undefined) },
    { label: 'Work in a separate copy', note: 'So threads cannot overwrite each other', icon: <GitBranch />, on: !!start.worktree, run: () => set({ withChanges: true, ...start, worktree: true }) },
    '-',
    { label: 'Start the copy from', items: [
      { label: 'Current state', note: repo.branch, on: !!start.worktree && !start.base, run: () => set({ worktree: true, withChanges: true }) },
      ...repo.branches.slice(0, 40).map((b) => ({ label: b, own: true, on: start.base === b, run: () => set({ worktree: true, base: b }) })),
    ] },
    { label: 'Bring along uncommitted changes', on: !!start.worktree && !start.base && !!start.withChanges, off: !!start.base, run: () => set({ worktree: true, withChanges: start.worktree ? !start.withChanges : true }) },
  ] : [{ label: thread.loose ? 'A chat without a project has an empty folder of its own' : 'This folder is not a git repository, so there are no separate copies', off: true }]
  const own = thread.loose ? undefined : d.settings.projects[thread.project], sets = own?.environments ?? []
  const use = (environment?: string) => void d.save({ projects: { ...d.settings.projects, [thread.project]: { ...own!, environment } } }).catch(d.fail)
  return (
    <div className="start-strip" aria-label="Where to work">
      {on.length > 0 && <MenuButton icon={host ? <Server /> : <Laptop />} label="Computer" items={() => computerChoices(on, host, goTo)}><span translate={host ? 'no' : undefined}>{host ?? 'This computer'}</span></MenuButton>}
      <ProjectPicker icon={thread.loose ? <MessageCircle /> : <Folder />} thread={thread} doings={d} onOther={onOther} onMove={onMove}><span translate={thread.loose ? undefined : 'no'}>{thread.loose ? 'No project' : projectName(d.settings, thread.project)}</span></ProjectPicker>
      {sets.length > 0 && <MenuButton icon={<Container />} label="Environment" title="Setup, variables and container of this project" items={() => [{ label: 'The usual one', on: !own!.environment, run: () => use() }, ...sets.map((e) => ({ label: e.name, own: true, on: e.name === own!.environment, run: () => use(e.name) })), '-', { label: 'Change them', run: () => d.configure(thread.project) }]}><span translate={own!.environment ? 'no' : undefined}>{own!.environment ?? 'Usual environment'}</span></MenuButton>}
      <MenuButton icon={start.worktree || thread.worktree ? <GitBranch /> : <Ellipsis />} label="How to work" title="Work in a separate copy, and more" items={more}>{start.worktree || thread.worktree ? start.base ? `Copy of ${start.base}` : 'Separate copy' : undefined}</MenuButton>
    </div>
  )
}
