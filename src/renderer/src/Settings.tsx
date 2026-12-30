import { ArrowLeft, Search } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type { AppState } from '../../shared/api'
import type { Settings as SettingsType } from '../../shared/types'
import type { ModelsByProvider } from './App'
import { BrowserSettingsPage, Passwords } from './BrowserSettings'
import { Button } from './Button'
import { Connections } from './Connections'
import { HistoryPage } from './HistoryPage'
import { ImportPage } from './ImportPage'
import { StatisticsPage } from './StatisticsPage'
import { Configuration, Personalization, Voice } from './SettingsAgent'
import { Permissions } from './SettingsPermissions'
import { AndroidPage } from './SettingsAndroid'
import { LinePage } from './SettingsLine'
import { Appearance, General, Notifications, Pets, Shortcuts } from './SettingsApp'
import { Git, Hooks, Models, Projects } from './SettingsCode'
import { Archive, Copies, Storage } from './SettingsData'
import { Computer, PluginPages } from './SettingsTools'
import { FIND, GROUPS, PAGES, type Page } from './settingsIndex'
import { check } from './checkSettings'
import { useGiveBack } from './focus'
import { Boundary } from './Boundary'

const ALL = Object.keys(PAGES) as Page[]
/** The entry on the left that a page belongs to. */
const entryOf = (p: Page): Page => (PAGES[p][2] ? p : (PAGES[p][1] as Page))

export function Settings({ state, models, threadId, project, page: first, onOpen, onVisit, onSave, onReload, onClose }: {
  page?: Page; onOpen(threadId: string): void; /** Opens a page in the side panel. */ onVisit?(url: string): void; state: AppState; threadId?: string; project?: string; models: ModelsByProvider
  onSave(patch: Partial<SettingsType>): Promise<void>; onReload(): void; onClose(): void
}) {
  const [page, setPage] = useState<Page>(first ?? 'general')
  // Changes hold at once. Only what was touched is sent, so a rule remembered in the meantime is not lost.
  const [pending, setPending] = useState<Partial<SettingsType>>({})
  const [problem, setProblem] = useState<string>()
  const draft = { ...state.settings, ...pending }
  const latest = useRef({ pending, settings: state.settings, onSave })
  latest.current.settings = state.settings
  latest.current.onSave = onSave
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    const { pending, settings } = latest.current
    if (!Object.keys(pending).length) return
    // What cannot work waits, and does not keep the rest from being saved.
    const wrong = Object.entries(pending).map(([k, v]) => [k, check({ ...settings, [k]: v })] as const).filter(([, why]) => why)
    const patch: Partial<SettingsType> = Object.fromEntries(Object.entries(pending).filter(([k]) => !wrong.some(([w]) => w === k)))
    try { if (Object.keys(patch).length) await latest.current.onSave(patch); setProblem(wrong[0]?.[1]) } catch (e) { setProblem((e as Error).message) }
    // What was changed while saving stays for the next time.
    latest.current.pending = Object.fromEntries(Object.entries(latest.current.pending).filter(([k, v]) => patch[k as keyof SettingsType] !== v))
    setPending(latest.current.pending)
  }, [])
  const set = (p: Partial<SettingsType>) => {
    latest.current.pending = { ...latest.current.pending, ...p }
    setPending(latest.current.pending)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), 150)
  }
  useEffect(() => () => void flush(), [flush])

  useGiveBack()
  const [query, setQuery] = useState('')
  const [jump, setJump] = useState<{ to: string }>()
  const body = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null)
  // Opened by a command, the message box would keep the keyboard, and Escape would not reach this.
  useEffect(() => frame.current?.focus(), [])
  useEffect(() => { if (first) setPage(first) }, [first])
  useEffect(() => { body.current!.scrollTop = 0 }, [page])
  useEffect(() => {
    if (!jump) return
    const hit = [...body.current!.querySelectorAll<HTMLElement>('h2, .about > label')].find((e) => e.textContent!.startsWith(jump.to))
    const at = hit?.closest('.setting') ?? hit
    at?.scrollIntoView({ block: 'center' })
    at?.classList.add('flash')
    const t = setTimeout(() => at?.classList.remove('flash'), 1600)
    return () => { clearTimeout(t); at?.classList.remove('flash') }
  }, [jump])
  const words = query.toLowerCase().trim()
  const hits = words ? ALL.map((k) => [k, (FIND[k] ?? []).filter((x) => x.toLowerCase().includes(words))] as const).filter(([k, f]) => f.length || `${PAGES[k][0]} ${PAGES[k][3]}`.toLowerCase().includes(words)) : undefined
  const [title, , , about] = PAGES[entryOf(page)], entry = entryOf(page)
  const props = { draft, set }
  const link = (k: Page) => { const [name, , Icon] = PAGES[k]; return <Button icon={Icon && <Icon />} className={entry === k ? 'on' : ''} aria-current={entry === k ? 'page' : undefined} onClick={() => setPage(k)}>{name}</Button> }
  return (
    <div ref={frame} tabIndex={-1} className="settings" role="dialog" aria-label="Settings" onKeyDown={(e) => {
      if (e.key !== 'Escape') return
      const at = document.activeElement
      // An open list closes by itself.
      if (at?.closest('select')?.matches(':open')) return
      // The first press leaves the field, which also saves what was typed.
      if (at instanceof HTMLElement && at.matches('input, textarea, select')) { at.blur(); frame.current?.focus() } else onClose()
    }}>
      <nav aria-label="Settings">
        <Button icon={<ArrowLeft />} className="back" onClick={onClose}>Back to Zeroth</Button>
        <div className="find-setting"><Search /><input type="search" aria-label="Search settings" placeholder="Search settings" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        {hits ? hits.map(([k, found]) => <Fragment key={k}>{link(k)}{found.map((f) => <Button key={f} className="found" title={f} onClick={() => { setPage(k); setJump({ to: f }) }}>{f}</Button>)}</Fragment>)
          : GROUPS.map((g) => <Fragment key={g}><h2>{g}</h2>{ALL.filter((k) => PAGES[k][1] === g).map((k) => <Fragment key={k}>{link(k)}</Fragment>)}</Fragment>)}
        {hits && !hits.length && <small>Nothing found.</small>}
      </nav>
      <div className="body" ref={body}>
        <div className="column">
          <header><h1>{title}</h1>{about && <p>{about}</p>}</header>
          {problem && <div className="warning refused" role="alert"><p>Not saved: {problem}</p></div>}
          <Boundary key={entry}>
          {page === 'general' && <General {...props} state={state} />}
          {page === 'appearance' && <Appearance {...props} />}
          {page === 'statusline' && <LinePage {...props} state={state} />}
          {page === 'notifications' && <Notifications {...props} />}
          {page === 'voice' && <Voice {...props} onPage={setPage} />}
          {page === 'configuration' && <Configuration {...props} state={state} models={models} />}
          {page === 'permissions' && <Permissions {...props} />}
          {entry === 'personalization' && <Personalization key={page} {...props} notes={page === 'notes'} />}
          {page === 'pets' && <Pets {...props} />}
          {page === 'shortcuts' && <Shortcuts {...props} />}
          {page === 'import' && <ImportPage {...props} />}
          {page === 'archive' && <Archive state={state} onOpen={onOpen} />}
          {page === 'storage' && <Storage state={state} onPage={setPage} />}
          {page === 'history' && <HistoryPage {...props} />}
          {page === 'statistics' && <StatisticsPage {...props} />}
          {entry === 'plugins' && <PluginPages {...props} tab={page as 'plugins'} onTab={setPage} threadId={threadId} state={state} />}
          {page === 'passwords' && <Passwords {...props} />}
          {page === 'computer' && <Computer {...props} />}
          {page === 'android' && <AndroidPage {...props} />}
          {page === 'browser' && <BrowserSettingsPage {...props} onPage={setPage} onVisit={onVisit} />}
          {page === 'hooks' && <Hooks {...props} />}
          {page === 'models' && <Models {...props} state={state} models={models} onReload={onReload} />}
          {page === 'connections' && <Connections {...props} saved={state.settings} hosts={state.hosts} />}
          {page === 'git' && <Git {...props} models={models} />}
          {page === 'projects' && <Projects {...props} first={project} />}
          {page === 'worktrees' && <Copies {...props} onOpen={onOpen} />}
          </Boundary>
        </div>
      </div>
    </div>
  )
}
