import { Monitor, Archive, Bot, Globe, Box, LibraryBig, NotebookPen, PanelsTopLeft, ShieldCheck, AtSign, Bell, Check, ChevronDown, ChevronRight, CircleHelp, Clock, Ellipsis, Folder, FolderOpen, FolderPlus, GitBranch, GitPullRequest, GripVertical, Keyboard, LayoutGrid, ListFilter, MailCheck, MessageCircle, PawPrint, Pin, PinOff, Search, Server, Settings, SlidersHorizontal, SquarePen, MessagesSquare } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { HostInfo } from '../../shared/api'
import type { ApprovalRequest, RunStatus, SidebarEntry, ThreadMeta } from '../../shared/types'
import { Mark } from './Mark'
import { NewVersion } from './NewVersion'
import { inApp, phoneApp } from './phoneApp'
import { api, isRemote } from './api'
import { chatIcon, newChats } from './chatKinds'
import { Button } from './Button'
import { hasDraft } from './drafts'
import { type Anchor, Menu, MenuButton, type MenuEntry } from './Menu'
import { folderName, hostName, projectName } from './places'
import type { Dot } from '../../shared/dots'
import { Face } from './Dots'
import { notifies, switchNotifies } from './webBridge'
import { type Doings, projectMenu, threadMenu } from './threadMenu'


const ENTRIES: Record<SidebarEntry, [string, typeof AtSign]> = { plugins: ['Plugins', AtSign], scheduled: ['Scheduled', Clock], pulls: ['Pull requests', GitPullRequest], library: ['Library', LibraryBig], dots: ['Assistants', Bot], space: ['Pages', NotebookPen], sites: ['Sites', PanelsTopLeft], security: ['Security', ShieldCheck], models: ['Models', Box] }
const FOLD = 6
const kept = <T,>(key: string, usual: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? usual } catch { return usual } }

export function Sidebar({ threads: all, second, statuses, approvals, hosts, doings: d, renaming, onRenamed, onGo, onSearch, onSettings, noting, dots, here }: {
  /** What is shown in the place of a thread. */ here?: string
  dots: Dot[]
  threads: ThreadMeta[]; second?: string; statuses: Record<string, { status: RunStatus }>; approvals: ApprovalRequest[]; hosts: HostInfo[]; doings: Doings
  /** The thread whose name is being changed here. */ renaming?: string; onRenamed(): void
  onGo(to: SidebarEntry | 'keys' | 'quick' | 'help'): void; onSearch(): void; onSettings(): void; /** The computer history is on. */ noting: boolean
}) {
  const { current, settings } = d, { sidebar } = settings
  // Subagents are reached through the thread that started them, and what is still empty through "New thread".
  const threads = all.filter((t) => !t.parentId && !t.archived && !t.lasting && (!t.empty || t.pinned || hasDraft(t.id) && t.id !== current))
  const [activity, setActivity] = useState(() => kept('activity', false)), [only, setOnly] = useState<'all' | 'busy' | 'projects' | 'chats' | 'pinned' | 'scheduled'>('all')
  useEffect(() => { const turn = () => setActivity((x) => { localStorage.setItem('activity', String(!x)); return !x }); window.addEventListener('show-activity', turn); return () => window.removeEventListener('show-activity', turn) }, [])
  const byTask = settings.tasks.flatMap((t) => [t.threadId, t.lastThread, ...(t.lastThreads ?? []), ...(t.runs ?? []).map((r) => r.threadId)])
  const [folded, setFolded] = useState<string[]>(() => kept('folded', [])), [long, setLong] = useState<string[]>([])
  const [customize, setCustomize] = useState(false), [menu, setMenu] = useState<{ at: Anchor; label: string; items: MenuEntry[] }>()
  const fold = (k: string) => setFolded((x) => { const n = x.includes(k) ? x.filter((y) => y !== k) : [...x, k]; localStorage.setItem('folded', JSON.stringify(n)); return n })
  const put = (p: Partial<typeof sidebar>) => void d.save({ sidebar: { ...sidebar, ...p } }).catch(d.fail)

  const parentOf = new Map(all.map((t) => [t.id, t.parentId ?? t.id]))
  const waiting = (id: string) => approvals.some((a) => parentOf.get(a.threadId) === id)
  const running = (id: string) => (statuses[id]?.status ?? 'idle') !== 'idle'
  const seen = (id: string) => id === current || id === second
  const stateOf = (t: ThreadMeta) => (waiting(t.id) ? 'waiting' : running(t.id) ? 'running' : t.unread && !seen(t.id) ? 'unread' : '')
  const sorted = threads.toSorted((a, b) => (sidebar.sort === 'name' ? a.title.localeCompare(b.title) : sidebar.sort === 'created' ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt))
  const rank = { waiting: 0, unread: 1, running: 2, '': 3 }
  const urgent = sorted.toSorted((a, b) => rank[stateOf(a)] - rank[stateOf(b)]).filter((t) => ({ all: true, busy: !!stateOf(t), projects: !t.loose, chats: !!t.loose, pinned: !!t.pinned, scheduled: byTask.includes(t.id) })[only])
  const needs = threads.filter((t) => ['waiting', 'unread'].includes(stateOf(t))).length

  const [computer] = useState(phoneApp.state)

  const row = (t: ThreadMeta) => (
    <ThreadRow key={t.id} thread={t} active={seen(t.id)} state={stateOf(t)} renaming={renaming === t.id} onRenamed={onRenamed} doings={d} onMenu={(at) => setMenu({ at, label: `Actions for ${t.title}`, items: threadMenu(t, d) })} />
  )
  const some = (key: string, list: ThreadMeta[]) => (
    <>{(long.includes(key) ? list : list.slice(0, FOLD)).map(row)}{list.length > FOLD && <Button className="show-more" onClick={() => setLong((x) => (x.includes(key) ? x.filter((y) => y !== key) : [...x, key]))}>{long.includes(key) ? 'Show less' : `Show ${list.length - FOLD} more`}</Button>}</>
  )
  const grouped = sidebar.group === 'project'
  const pinned = sorted.filter((t) => t.pinned), grouping = new Set(sidebar.sections.flatMap((s) => s.threads)), rest = sorted.filter((t) => !t.pinned && !grouping.has(t.id))
  const projects = [...new Set([...rest.filter((t) => !t.loose).map((t) => t.project), ...settings.recentWorkspaces.filter((p) => !hostName(p) || hosts.some((h) => h.name === hostName(p) && h.status === 'on'))])]
    .sort((a, b) => Number(!!settings.projects[b]?.pinned) - Number(!!settings.projects[a]?.pinned))
  const recents = grouped && sidebar.recents === 'chats' ? rest.filter((t) => t.loose) : rest
  const order = [...sidebar.order, ...(Object.keys(ENTRIES) as SidebarEntry[]).filter((k) => !sidebar.order.includes(k))]
  const entries = order.filter((k) => !sidebar.hide.includes(k)), hidden = order.filter((k) => sidebar.hide.includes(k))
  const shutAll = projects.length > 0 && projects.every((p) => folded.includes(p))
  const foldAll = () => setFolded((x) => { const n = shutAll ? x.filter((k) => !projects.includes(k)) : [...new Set([...x, ...projects])]; localStorage.setItem('folded', JSON.stringify(n)); return n })
  const sorting: MenuEntry[] = [
    ...(grouped ? [{ label: shutAll ? 'Unfold all projects' : 'Fold all projects', off: !projects.length, run: foldAll }, { label: 'Their threads under Recents too', on: sidebar.recents === 'all', run: () => put({ recents: sidebar.recents === 'all' ? 'chats' : 'all' }) }, '-' as const] : []),
    { title: 'Show' }, { label: 'By project', on: grouped, run: () => put({ group: 'project' }) }, { label: 'In one list', on: !grouped, run: () => put({ group: 'none' }) },
    '-', { title: 'Sort by' }, ...([['updated', 'Last change'], ['created', 'Start'], ['name', 'Name']] as const).map(([k, label]) => ({ label, on: sidebar.sort === k, run: () => put({ sort: k }) })),
  ]
  const section = (id: string, patch?: { name: string }) => put({ sections: sidebar.sections.flatMap((s) => (s.id !== id ? [s] : patch ? [{ ...s, ...patch }] : [])) })
  const heading = (key: string, name: string, actions: React.ReactNode) => (
    <h2><button className="plain" aria-expanded={!folded.includes(key)} onClick={() => fold(key)}>{name}{folded.includes(key) ? <ChevronRight /> : <ChevronDown />}</button><span className="grow" />{actions}</h2>
  )
  return (
    <aside className="sidebar">
      <div className="brand"><Mark named />{inApp && <Button className="computer" icon={<Monitor />} end={<ChevronDown />} translate="no" aria-label="Your computers" onClick={phoneApp.computers}>{computer.name ?? 'Computer'}</Button>}<span className="grow" />
        <button className={`icon ${activity ? 'pressed' : ''}`} aria-pressed={activity} aria-label={needs ? `Activity, ${needs} need you` : 'Activity'} title="Activity: what needs you, first" onClick={() => { localStorage.setItem('activity', String(!activity)); setActivity(!activity) }}><Bell />{needs > 0 && !activity && <i className="dot unread" />}</button>
        <button className="icon" aria-label="Search" title="Search threads, files and commands" onClick={onSearch}><Search /></button></div>
      <div className="places-nav">
        <Button icon={<SquarePen />} className={`entry new ${!here && all.find((t) => t.id === current)?.empty ? 'on' : ''}`} onClick={() => d.start()}>New thread</Button>
        {isRemote && settings.remoteControl.may.includes('schedules') && <Button icon={<Clock />} className="entry" onClick={() => onGo('scheduled')}>Scheduled</Button>}
        {!isRemote && !customize && <>
          {entries.map((k) => { const [name, Icon] = ENTRIES[k]; return <Button icon={<Icon />} key={k} className={`entry ${k === 'pulls' ? 'code-only' : ''} ${k === here ? 'on' : ''}`} onClick={() => onGo(k)}>{name}</Button> })}
          <MenuButton icon={<LayoutGrid />} className={`entry ${hidden.some((k) => k === here) ? 'on' : ''}`} label="More places" items={() => [...hidden.filter((k) => k !== 'pulls' || settings.layout !== 'simple').map((k) => { const [label, Icon] = ENTRIES[k]; return { label, icon: <Icon />, run: () => onGo(k) } }), '-', { label: 'Customize the sidebar', icon: <SlidersHorizontal />, run: () => setCustomize(true) }]}>More</MenuButton>
        </>}
        {customize && <Customize order={order} hide={sidebar.hide} onChange={put} onDone={() => setCustomize(false)} />}
      </div>
      <nav aria-label="Threads">
        {activity ? (
          <section>
            <h2><span>Priority</span><span className="grow" />
              <MenuButton icon={<ListFilter />} className="icon" label="Which threads" title="Which threads" items={() => ([['all', 'Everything'], ['busy', 'Only what is going on'], ['projects', 'In projects'], ['chats', 'Chats without a project'], ['pinned', 'Pinned'], ['scheduled', 'From scheduled tasks']] as const).map(([k, label]) => ({ label, on: only === k, run: () => setOnly(k) }))} />
              <button className="icon" aria-label="Mark all as read" title="Mark all as read" onClick={() => { for (const t of threads) if (t.unread) void api.updateThread(t.id, { unread: false }).catch(d.fail) }}><MailCheck /></button></h2>
            {urgent.slice(0, 60).map(row)}
            {!urgent.length && <p className="none">{only === 'busy' ? 'Nothing is running or waiting for you.' : only === 'all' ? 'No threads yet' : 'None of this kind'}</p>}
          </section>
        ) : <>
          {dots.length > 0 && <section>{heading('dots', 'Assistants', null)}{!folded.includes('dots') && dots.map((x) => { const t = all.find((y) => y.id === x.threadId), s = t ? stateOf(t) : ''; return <button key={x.id} className={`entry lasting-one ${x.threadId === current ? 'on' : ''}`} onClick={() => d.open(x.threadId)}><Face look={x.look} mood={s === 'running' ? 'work' : s === 'waiting' ? 'ask' : s === 'unread' ? 'done' : 'rest'} /><span className="grow" translate="no">{x.name}</span>{s && <i className={`dot ${s}`} />}</button> })}</section>}
          {pinned.length > 0 && <section>{heading('pinned', 'Pinned', null)}{!folded.includes('pinned') && pinned.map(row)}</section>}
          {sidebar.sections.map((s) => <section key={s.id}>{s.name ? heading(s.id, s.name, <MenuButton icon={<Ellipsis />} className="icon" label={`Actions for ${s.name}`} title={`Actions for ${s.name}`} items={() => [{ label: 'Rename', run: () => section(s.id, { name: '' }) }, { label: 'Remove the section, not its threads', run: () => section(s.id) }]} />) : <h2><input className="rename" autoFocus aria-label="Name of the section" placeholder="Name of the section" onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} onBlur={(e) => section(s.id, { name: e.target.value.trim() || 'Section' })} /></h2>}
            {!folded.includes(s.id) && (sorted.some((t) => s.threads.includes(t.id)) ? sorted.filter((t) => s.threads.includes(t.id) && !t.pinned).map(row) : <p className="none">Put threads here from their menu</p>)}</section>)}
          {grouped && <section>
            {heading('projects', 'Projects', <><MenuButton icon={<ListFilter />} className="icon" label="Sort and group" title="Sort and group" items={() => sorting} />{!isRemote && <button className="icon" aria-label="Create project" title="Create project" onClick={d.add}><FolderPlus /></button>}</>)}
            {!folded.includes('projects') && (projects.length ? projects.map((p) => {
              const mine = rest.filter((t) => t.project === p && !t.loose), shut = folded.includes(p), name = projectName(settings, p)
              return (
                <div key={p} className="project">
                  <div className="project-row" onContextMenu={(e) => { e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY }, label: `Actions for ${name}`, items: projectMenu(p, all, d) }) }}>
                    <Button className="open" translate="no" title={p} aria-expanded={!shut} onClick={() => fold(p)} icon={hostName(p) ? <Server /> : shut ? <Folder /> : <FolderOpen />}
                      end={<>{settings.projects[p]?.pinned && <Pin className="tiny" />}{hostName(p) && <small className="host">{hostName(p)}</small>}</>}>{name}</Button>
                    <button className="icon" aria-label={`Actions for ${name}`} title={`Actions for ${name}`} onClick={(e) => setMenu({ at: e.currentTarget, label: `Actions for ${name}`, items: projectMenu(p, all, d) })}><Ellipsis /></button>
                    <button className="icon" aria-label={`New thread in ${name}`} title={`New thread in ${name}`} onClick={() => d.start(p)}><SquarePen /></button>
                  </div>
                  {!shut && <div className="threads">{mine.length ? some(p, mine) : <p className="none">No threads</p>}</div>}
                </div>
              )
            }) : <p className="none">No projects</p>)}
          </section>}
          <section>
            {heading('recents', !grouped ? 'Threads' : sidebar.recents === 'all' ? 'Recents' : 'Chats', <>{!grouped && <MenuButton icon={<ListFilter />} className="icon" label="Sort and group" title="Sort and group" items={() => sorting} />}<button className="icon" title="New chat without a project" aria-label="New chat without a project" onClick={() => d.start('')}><SquarePen /></button><MenuButton icon={<ChevronDown />} className="icon" label="Kinds of chats" title="Private, or web only" items={() => newChats((o) => d.start('', o))} /></>)}
            {!folded.includes('recents') && (recents.length ? some('recents', recents) : <p className="none">{grouped ? 'No chats' : 'No threads'}</p>)}
          </section>
          {hosts.filter((h) => h.status !== 'on').map((h) => (
            <section key={h.name} className="offline">
              <h2><Server /><span className="grow">{h.name}</span><Button onClick={() => void api.connectHost(h.name).catch(() => {})} disabled={h.status === 'connecting'}>{h.status === 'connecting' ? 'Connecting…' : 'Connect'}</Button></h2>
              {h.error && <p className="none">{h.error}</p>}
            </section>
          ))}
        </>}
      </nav>
      {noting && !isRemote && <small className="noting" title="Settings, Computer history"><i className="dot running" />Noting which windows you use</small>}
      {!isRemote && <NewVersion onError={d.fail} />}
      {!isRemote && <div className="foot"><Button icon={<Settings />} className="entry" onClick={onSettings}>Settings</Button>
        <MenuButton icon={<CircleHelp />} above className="icon" label="Help and more" title="Help and more" items={() => [{ label: 'What’s new and troubleshooting', icon: <CircleHelp />, run: () => onGo('help') }, { label: 'Quick chat', icon: <PawPrint />, run: () => onGo('quick') }, { label: 'Keyboard shortcuts', icon: <Keyboard />, run: () => onGo('keys') }]} /></div>}
      {isRemote && <div className="foot"><NotifyHere onError={d.fail} /></div>}
      {menu && <Menu {...menu} onClose={() => setMenu(undefined)} />}
    </aside>
  )
}

/** Phones show notifications only over https, and only when asked by a tap. */
function NotifyHere({ onError }: { onError(e: unknown): void }) {
  const [on, setOn] = useState(() => (inApp ? !!phoneApp.state().notify : notifies()))
  if (inApp) return <Button icon={<Bell />} className="entry" aria-pressed={on} onClick={() => setOn(!!phoneApp.notify(!on).notify)}>{on ? 'Notifies you' : 'Notify me'}</Button>
  if (!('Notification' in window) || !navigator.serviceWorker) return <small className="hint">Notifications need https, see Settings, Connections on the computer.</small>
  return <Button icon={<Bell />} className="entry" aria-pressed={on} onClick={() => void switchNotifies(!on).then(setOn).catch(onError)}>{on ? 'Notifies you' : 'Notify me'}</Button>
}

/** Which entries stand at the top, and in which order. */
function Customize({ order, hide, onChange, onDone }: { order: SidebarEntry[]; hide: SidebarEntry[]; onChange(p: { order?: SidebarEntry[]; hide?: SidebarEntry[] }): void; onDone(): void }) {
  const dragged = useRef<SidebarEntry>(undefined)
  const move = (k: SidebarEntry, to: number) => { const rest = order.filter((x) => x !== k); rest.splice(to, 0, k); onChange({ order: rest }) }
  return (
    <div className="customize" role="group" aria-label="Customize the sidebar">
      <header><span className="grow">Customize the sidebar</span><Button autoFocus onClick={onDone}>Done</Button></header>
      {order.map((k, i) => { const [name, Icon] = ENTRIES[k], on = !hide.includes(k); return (
        <div key={k} className="entry" draggable onDragStart={() => { dragged.current = k }} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragged.current && dragged.current !== k) move(dragged.current, i) }}>
          <button role="checkbox" aria-checked={on} aria-label={name} className={`round-check ${on ? 'on' : ''}`} onClick={() => onChange({ hide: on ? [...hide, k] : hide.filter((x) => x !== k) })}>{on && <Check />}</button><Icon /><span className="grow">{name}</span>
          <button className="icon" aria-label={`Move ${name}`} title="Drag, or press the arrow keys" onKeyDown={(e) => { const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (by) { e.preventDefault(); move(k, Math.max(0, i + by)) } }}><GripVertical /></button>
        </div>
      ) })}
    </div>
  )
}

function ThreadRow({ thread: t, active, state, renaming, onRenamed, onMenu, doings: d }: { thread: ThreadMeta; active: boolean; state: string; renaming: boolean; onRenamed(): void; onMenu(at: Anchor): void; doings: Doings }) {
  const label = { waiting: 'Waiting for you', running: 'Running', unread: 'Finished' }[state], go = (job: Promise<unknown>) => void job.catch(d.fail)
  return (
    <div data-id={t.id} className={`thread ${active ? 'active' : ''} ${state}`} onContextMenu={(e) => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }) }}>
      {renaming ? (
        <input className="rename" autoFocus defaultValue={t.title} aria-label="Thread name" onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = t.title; e.currentTarget.blur() } }}
          onBlur={(e) => { onRenamed(); const title = e.target.value.trim(); if (title && title !== t.title) go(api.updateThread(t.id, { title })) }} />
      ) : (
        <Button className="open" translate="no" title={label ? `${t.title}: ${label}` : t.title} onClick={() => d.open(t.id)} onDoubleClick={() => d.rename(t.id)} icon={chatIcon(t)}
          end={<>
            {!!t.waitsFor?.length && <span className="copy" title="Waits for an answer from another thread"><MessagesSquare /></span>}
            {t.worktree && <span className="copy" title="Works in its own copy of the project"><GitBranch /></span>}
            {state ? <span className={`dot ${state}`} /> : <time>{ago(t.updatedAt)}</time>}
          </>}>{t.title}</Button>
      )}
      <span className="row-actions">
        <button className="icon" aria-label={`Actions for ${t.title}`} title={`Actions for ${t.title}`} onClick={(e) => onMenu(e.currentTarget)}><Ellipsis /></button>
        <button className="icon" aria-label={`${t.pinned ? 'Unpin' : 'Pin'} ${t.title}`} title={t.pinned ? 'Unpin' : 'Pin'} onClick={() => go(api.updateThread(t.id, { pinned: !t.pinned }))}>{t.pinned ? <PinOff /> : <Pin />}</button>
        <button className="icon" aria-label={`Archive ${t.title}`} title="Archive" onClick={() => go(api.setArchived(t.id, true).then(() => d.removed(t.id)))}><Archive /></button>
      </span>
    </div>
  )
}

function ago(at: number): string {
  const m = Math.floor((Date.now() - at) / 60_000)
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : m < 43_200 ? `${Math.floor(m / 1440)}d` : `${Math.floor(m / 43_200)}mo`
}
