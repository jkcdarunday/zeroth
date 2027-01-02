import { Archive, ArchiveRestore, AppWindow, Columns2, Copy, FileText, Folder, FolderInput, FolderOpen, FolderPlus, FolderX, GitBranch, GitFork, GitPullRequest, Link, Mail, MailOpen, MessageCircle, Monitor, Pencil, Pin, PinOff, Plus, Rows3, SquareArrowOutUpRight, Settings2, Share, Trash2, MessagesSquare } from 'lucide-react'
import type { NewThreadOptions } from '../../shared/api'
import type { Settings, Thread, ThreadMeta } from '../../shared/types'
import { api, isRemote } from './api'
import type { MenuEntry } from './Menu'
import { folderName, hostName, projectName } from './places'
import { redact } from '../../shared/secrets'
import { base64, sharePage } from './share'

/** What the window can do with threads and projects, for all menus alike. */
export interface Doings {
  settings: Settings; projects: string[]; current?: string
  open(id: string): void; beside(id: string): void; rename(id: string): void; removed(id: string): void
  start(project?: string, o?: NewThreadOptions): void; /** Asks for the folder of another project. */ add(): void; configure(project: string): void; /** Asks before it takes a project off the list. */ remove(project: string): void; save(p: Partial<Settings>): Promise<void>
  pull(project: string, number: number): void; say(text: string): void; fail(e: unknown): void
}

const put = (d: Doings, text: string | Promise<string>, done: string) => void Promise.resolve(text).then((x) => navigator.clipboard.writeText(x)).then(() => d.say(done), d.fail)

export const saveShared = (t: Thread, steps: boolean) => api.saveAs(`${t.title}.html`, base64(sharePage(t, steps)))
const share = (id: string, d: Doings, steps: boolean) => void api.getThread(id).then(({ thread }) => saveShared(thread, steps)).catch(d.fail)

export function threadMenu(t: ThreadMeta, d: Doings): MenuEntry[] {
  const go = (job: Promise<unknown>) => void job.catch(d.fail), here = hostName(t.project)
  const fork = (copy: boolean) => go(api.fork(t.id, undefined, copy).then((n) => d.open(n.id)))
  const { sections } = d.settings.sidebar, mine = sections.find((s) => s.threads.includes(t.id))
  // One without a name gets a field for it in the sidebar.
  const into = (id?: string) => {
    const left = sections.map((s) => ({ ...s, threads: s.threads.filter((x) => x !== t.id) })), n = id === '' ? [...left, { id: crypto.randomUUID().slice(0, 8), name: '', threads: [t.id] }] : left.map((s) => (s.id === id ? { ...s, threads: [t.id, ...s.threads] } : s))
    go(d.save({ sidebar: { ...d.settings.sidebar, sections: n } }))
  }
  const others = d.projects.filter((p) => p !== t.project && hostName(p) === here)
  return [
    { label: t.pinned ? 'Unpin' : 'Pin', letter: 'P', icon: t.pinned ? <PinOff /> : <Pin />, run: () => go(api.updateThread(t.id, { pinned: !t.pinned })) },
    { label: 'Rename', letter: 'R', icon: <Pencil />, run: () => d.rename(t.id) },
    !isRemote && { label: 'Put into a section', icon: <Rows3 />, items: [
      ...sections.map((s) => ({ label: s.name || 'Section', own: true, on: s === mine, run: () => into(s.id) })),
      '-', mine && { label: 'Take out of its section', run: () => into() }, { label: 'New section', icon: <Plus />, run: () => into('') },
    ] },
    { label: 'Copy', icon: <Copy />, items: [
      { label: 'Conversation as Markdown', icon: <FileText />, run: () => put(d, api.transcript(t.id, false), 'Conversation copied.') },
      { label: 'Conversation without keys and passwords', icon: <FileText />, run: () => put(d, api.transcript(t.id, false).then(redact), 'Conversation copied.') },
      { label: 'Link', icon: <Link />, run: () => put(d, `zeroth://thread/${t.id}`, 'Link copied.') },
      { label: 'Folder', icon: <Folder />, run: () => put(d, api.getThread(t.id).then((x) => x.thread.workspace), 'Folder copied.') },
    ] },
    '-',
    { label: t.unread ? 'Mark as read' : 'Mark as unread', letter: 'U', icon: t.unread ? <MailOpen /> : <Mail />, run: () => go(api.updateThread(t.id, { unread: !t.unread })) },
    !isRemote && { label: 'Move to project', icon: <FolderInput />, off: !others.length || t.worktree || t.webOnly, items: others.map((p) => ({ label: projectName(d.settings, p), note: p, own: true, icon: <Folder />, run: () => go(api.moveTo(t.id, p).then(() => d.say(`Moved to ${projectName(d.settings, p)}.`))) })) },
    '-',
    !isRemote && { label: 'Save as a page to share', icon: <Share />, items: [
      { label: 'Questions and answers', run: () => share(t.id, d, false) }, { label: 'With the steps in between', run: () => share(t.id, d, true) },
    ] },
    !!t.pull && !isRemote && { label: `Pull request #${t.pull}`, icon: <GitPullRequest />, items: [
      { label: 'Show it', run: () => d.pull(t.project, t.pull!) },
      { label: 'Follow it', note: 'Failed checks and new comments go to the agent', on: !!t.following, run: () => go(api.updateThread(t.id, { follow: t.following ? undefined : { told: [], rounds: 0 } })) },
    ] },
    !t.loose && !t.webOnly && !t.parentId && d.settings.threadMessages && { label: 'Messages from other threads', icon: <MessagesSquare />, items: ([[undefined, 'Allow', 'Agents ask before they first write'], ['ask', 'Ask me', 'About each message'], ['never', 'Never', 'Answers to what it asked still come']] as const).map(([inbox, label, note]) => ({ label, note, on: t.inbox === inbox, run: () => go(api.updateThread(t.id, { inbox })) })) },
    { label: 'Fork', icon: <GitFork />, items: [
      { label: t.worktree ? 'Into another copy' : 'Into the same folder', icon: <Folder />, run: () => fork(false) },
      !t.worktree && !t.loose && { label: 'Into a separate copy', icon: <GitBranch />, run: () => fork(true) },
    ] },
    { label: 'Open', icon: <SquareArrowOutUpRight />, items: [
      { label: 'Beside the other thread', icon: <Columns2 />, off: !d.current || d.current === t.id, run: () => d.beside(t.id) },
      !isRemote && { label: 'In a window of its own', letter: 'W', icon: <AppWindow />, run: () => go(api.popOut(t.id)) },
      !isRemote && !here && { label: 'Its folder', icon: <FolderOpen />, run: () => go(api.getThread(t.id).then((x) => api.openFolder(x.thread.workspace))) },
    ] },
    '-',
    { label: t.archived ? 'Unarchive' : 'Archive', letter: 'A', icon: t.archived ? <ArchiveRestore /> : <Archive />, run: () => go(api.setArchived(t.id, !t.archived).then(() => { if (!t.archived) d.removed(t.id) })) },
    { label: 'Delete', bad: true, icon: <Trash2 />, run: () => { if (confirm(`Delete "${t.title}"? This cannot be undone.`)) go(api.deleteThread(t.id).then(() => d.removed(t.id))) } },
  ]
}

export function projectMenu(p: string, threads: ThreadMeta[], d: Doings): MenuEntry[] {
  const own = d.settings.projects[p], mine = threads.filter((t) => t.project === p && !t.loose && !t.archived && !t.parentId)
  const put = (patch: Partial<NonNullable<typeof own>>) => void d.save({ projects: { ...d.settings.projects, [p]: { ...(own ?? { actions: [] }), ...patch } } }).catch(d.fail)
  const archive = () => Promise.all(mine.map((t) => api.setArchived(t.id, true).then(() => d.removed(t.id))))
  return [
    { label: 'New thread', letter: 'N', icon: <Plus />, run: () => d.start(p) },
    { label: own?.pinned ? 'Unpin project' : 'Pin project', letter: 'P', icon: own?.pinned ? <PinOff /> : <Pin />, run: () => put({ pinned: !own?.pinned || undefined }) },
    { label: 'Project settings', letter: 'E', icon: <Settings2 />, run: () => d.configure(p) },
    !hostName(p) && !isRemote && { label: 'Open in the file manager', letter: 'O', icon: <FolderOpen />, run: () => void api.openFolder(p).catch(d.fail) },
    '-',
    { label: 'Archive threads', letter: 'A', off: !mine.length, icon: <Archive />, run: () => { if (confirm(`Put ${mine.length} thread${mine.length > 1 ? 's' : ''} of ${projectName(d.settings, p)} into the archive?`)) void archive().catch(d.fail) } },
    { label: 'Remove project…', bad: true, icon: <FolderX />, run: () => d.remove(p) },
  ]
}

/** Where to work: a computer's projects, another folder, or none. */
export function projectChoices(d: Doings, now: string | undefined, host: string | undefined, pick: (project: string) => void, other: () => void): MenuEntry[] {
  return [
    ...d.projects.filter((p) => hostName(p) === host).map((p) => ({ label: projectName(d.settings, p), note: projectName(d.settings, p) === folderName(p) ? undefined : folderName(p), own: true, on: p === now, icon: <Folder />, run: () => pick(p) })),
    '-',
    !isRemote && { label: 'New project…', icon: <FolderPlus />, run: other },
    !host && { label: 'No project', icon: <MessageCircle />, on: now === '', run: () => pick('') },
  ]
}
export const computerChoices = (hosts: string[], now: string | undefined, pick: (host?: string) => void): MenuEntry[] => [
  { label: 'This computer', icon: <Monitor />, on: !now, run: () => pick() }, ...hosts.map((h) => ({ label: h, own: true, icon: <Monitor />, on: h === now, run: () => pick(h) })),
]
