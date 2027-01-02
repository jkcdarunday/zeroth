import { Mark } from './Mark'
import { ContainerTag } from './ContainerParts'
import type { AndroidHand } from '../../shared/android'
import type { ContainerChoice } from '../../shared/types'
import { ArrowLeft, ChevronDown, FolderOpen, GitBranch, HatGlasses, LayoutList, PanelLeft, PanelRight, Plus, SquarePen, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState, NewThreadOptions } from '../../shared/api'
import type { ModelRef, DesktopView, ApprovalRequest, BrowserState, DeepLink, ImageData, EngineEvent, ModelInfo, RunStatus, Settings, TerminalInfo, TextFile, Thread } from '../../shared/types'
import { ANDROID_OPTIONS } from './Android'
import { api, bridge, isRemote } from './api'
import { Away } from './Away'
import { ROOMY, closeTop, inApp, phoneApp } from './phoneApp'
import { useSwipes } from './swipe'
import { setHere, useHere } from './here'
import { HereSettings, UsageHere } from './HereSettings'
import { inEditor } from './editorBridge'
import { editorFor } from './editorContext'
import { addressOf } from './address'
import { Annotate } from './Annotate'
import { Button } from './Button'
import { DOCUMENT, madeIn } from './Made'
import { type Picture, Viewer } from './Viewer'
import { Composer, type ComposerHandle, EFFORTS, MODES } from './Composer'
import { NewProject, type NewProjectChoice } from './NewProject'
import { RemoveProject } from './RemoveProject'
import { ProjectPicker, StartStrip } from './Start'
import { MoveThread } from './MoveThread'
import { Overview } from './Overview'
import { type Command, type Filter, Palette } from './Palette'
import { EMPTY, type PaneKind, type Panel, inPane, itemAt, itemOf, lasting, paneKey, reopen, show as showItem, sync } from './panel'
import { Pulls } from './Pulls'
import { fits, localCommand } from './commands'
import { FindInThread } from './FindInThread'
import { FollowUps, Recap, Suggestions, Waiting } from './Suggestions'
import { contextOf } from '../../shared/context'
import { PRIVATE, PrivateNote, limitOf, newChats } from './chatKinds'
import { LOOK_AGAIN, MANAGE, manageModels } from './Pickers'
import { RunHere } from './RunHere'
import { LookContext, lookOf, wearLook } from './look'
import { play } from './sounds'
import { Confetti } from './Confetti'
import { Recordings } from './Recordings'
import { type ReviewComment, commentsToText } from './Review'
import { Scheduled } from './Scheduled'
import { Settings as SettingsPage } from './Settings'
import { PAGES, type Page } from './settingsIndex'
import { Dock } from './Dock'
import { Help } from './Help'
import { Library } from './Library'
import { Welcome } from './Welcome'
import { knowThreads, noteSettings, step as undoStep } from './undo'
import { ICONS, SidePane } from './SidePane'
import type { Dot } from '../../shared/dots'
import type { PageMeta } from '../../shared/pages'
import { MeetingNotes } from './MeetingNotes'
import { Talk } from './Talk'
import { Pages } from './Pages'
import { Sites } from './Sites'
import { Dots } from './Dots'
import { Models } from './Models'
import { Security } from './Security'
import { SshAsk } from './SshAsk'
import { notifyHere, onShared } from './webBridge'
import { Sidebar } from './Sidebar'
import { MenuButton } from './Menu'
import { folderName, hostName, pathOn, projectName } from './places'
import { type Doings, saveShared, threadMenu } from './threadMenu'
import { draftOf, hasDraft, keepDraft } from './drafts'
import { isUnkept, keptOnly, noteUnkept } from './unkept'
import { SecondThread } from './SecondThread'
import { TopBar } from './TopBar'
import { Trust } from './Trust'
import { ANYWHERE, SHORTCUTS, type ShortcutId, actionFor, comboOf, keysOf } from './shortcuts'
import { applyEvent } from './threadState'
import { Approvals, FILE, Markdown, Timeline } from './Timeline'
import { actionIcon } from './actionIcons'
import { toBox, typedOutside } from './focus'
import { Trouble } from './Trouble'

export type ModelsByProvider = Record<string, { models: ModelInfo[]; error?: string }>

const MAX_TABS = 12
const saved = <T,>(key: string, fallback: T): T => { try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback } catch { return fallback } }

export function App() {
  const [state, setState] = useState<AppState>()
  const [thread, setThread] = useState<Thread>()
  const [statuses, setStatuses] = useState<Record<string, { status: RunStatus; detail?: string }>>({})
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  /** `error` ended the work of the agent, `trouble` is what else went wrong here. */
  const [error, setError] = useState<string>(), [trouble, setTrouble] = useState<string>()
  const clearErrors = useCallback(() => { setError(undefined); setTrouble(undefined) }, [])
  const [models, setModels] = useState<ModelsByProvider>({}), [phoneHands, setPhoneHands] = useState<Record<string, AndroidHand>>({})
  const [settingsOpen, setSettingsOpen] = useState(false), [modelsAt, setModelsAt] = useState<string>()
  /** The folder of a new thread is being typed. */
  const titles = useRef(new Map<string, string>())
  titles.current = new Map(state?.threads.filter((t) => !t.parentId).map((t) => [t.id, t.title]))
  const [talking, setTalking] = useState<string>(), [meeting, setMeeting] = useState(false), [openPage, setOpenPage] = useState<string>()
  const [dots, setDots] = useState<Dot[]>([]), [written, setWritten] = useState<PageMeta[]>([])
  useEffect(() => { api.pages().then(setWritten, () => {}) }, [])
  useEffect(() => { api.dots().then(setDots, () => {}) }, [])
  const [sshAsk, setSshAsk] = useState<{ id: string; host: string; prompt: string }[]>([])
  const [removing, setRemoving] = useState<string>()
  const [prompting, setPrompting] = useState<{ host?: string; initial?: string }>()
  /** Straight to the system's window for folders; what was chosen can still be named and changed. */
  const openFolder = () => void (isRemote ? Promise.resolve(undefined) : api.pickFolder()).then((initial) => { if (initial || isRemote) setPrompting({ initial }) })
  const [palette, setPalette] = useState<Filter>()
  const [scheduled, setScheduled] = useState(false)
  const [moving, setMoving] = useState(false), [help, setHelp] = useState(false), [shelf, setShelf] = useState(false)
  /** Terminals across the bottom, for those who want them there. */
  const [docks, setDocks] = useState<Record<string, { open: boolean; at?: string }>>({}), atBottom = useRef(false)
  atBottom.current = state?.settings.terminals === 'bottom' && !isRemote
  const [pulls, setPulls] = useState<boolean | { project: string; number: number }>(false), [place, setPlace] = useState<'security' | 'dots' | 'space' | 'sites' | 'models'>()
  const [films, setFilms] = useState(false)
  const [mark, setMark] = useState<ImageData>(), [viewing, setViewing] = useState<{ pictures: Picture[]; at: number }>()
  const [terminals, setTerminals] = useState<Record<string, TerminalInfo[]>>({})
  /** The line of a file to go to. */
  const [jump, setJump] = useState<{ file: string; line: number }>()
  const [aside, setAside] = useState<{ thread: string; question: string; answer?: string }>()
  const composer = useRef<ComposerHandle>(null)
  /** Text from a link, for the thread that is about to be created. */
  const prefill = useRef<string | undefined>(undefined)
  const onLink = useRef((_: DeepLink) => {})
  const [wide, setWide] = useState(false)
  const [notice, setNotice] = useState<string>()
  const [second, setSecond] = useState<string>()
  /** From afar, the settings of the device. */
  const [hereOpen, setHereOpen] = useState(false), [usageOpen, setUsageOpen] = useState(false), { theme: ownTheme, line: ownLine } = useHere()
  const theme = isRemote && ownTheme !== 'computer' ? ownTheme : state?.settings.theme
  useEffect(() => {
    if (!theme) return
    const light = window.matchMedia('(prefers-color-scheme: light)')
    // In an editor the page looks like the editor.
    const apply = () => { document.documentElement.dataset.theme = inEditor ? (/vscode-(light|high-contrast-light)/.test(document.body.className) ? 'light' : 'dark') : theme === 'system' ? (light.matches ? 'light' : 'dark') : theme }
    apply(); phoneApp.colour()
    light.addEventListener('change', apply)
    const painted = new MutationObserver(apply)
    if (inEditor) painted.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => { light.removeEventListener('change', apply); painted.disconnect() }
  }, [theme])
  const look = state?.settings.appearance
  useEffect(() => {
    if (look) return wearLook(look)
  }, [look])
  const [finding, setFinding] = useState<{ n: number; by: number }>()
  /** Where a name is being changed: above the thread, or in its row at the side. */
  const [renaming, setRenaming] = useState<string>()
  const [settingsPage, setSettingsPage] = useState<Page>()
  const [configuring, setConfiguring] = useState<string>()
  const openSettings = (page?: Page) => {
    // Those of the computer are made for its window, and may not be changed from afar.
    if (isRemote) return page === 'statistics' ? setUsageOpen(true) : setHereOpen(true)
    setSettingsPage(page); setSettingsOpen(true)
  }
  const closed = useRef<string[]>([])
  /** What screen readers are told. */
  const [spoken, setSpoken] = useState('')
  const heard = useRef((_: EngineEvent) => {})
  // Before the effects below write anything.
  if (state) noteUnkept(state.threads)
  const [comments, setComments] = useState<Record<string, ReviewComment[]>>(() => saved('comments', {}))
  useEffect(() => { localStorage.setItem('comments', JSON.stringify(Object.fromEntries(Object.entries(keptOnly(comments)).filter(([, c]) => c.length).map(([id, c]) => [id, c.map(({ image: _, ...x }) => x)])))) }, [comments])
  const [panels, setPanels] = useState<Record<string, Panel>>(() => saved('panels', {}))
  useEffect(() => { localStorage.setItem('panels', JSON.stringify(Object.fromEntries(Object.entries(keptOnly(panels)).filter(([, p]) => p.items.length).slice(-60).map(([k, p]) => [k, lasting(p)])))) }, [panels])
  const fullView = useRef(false)
  fullView.current = !!state?.settings.fullView
  /** Changes the side panel of a thread. Opening it follows the wish for the full view; while open, its size stays. */
  const setPanel = useCallback((id: string, change: (p: Panel) => Panel) => setPanels((all) => {
    const before = all[id] ?? EMPTY, after = change(before)
    if (after === before) return all
    if (after.open && !before.open && fullView.current) setWide(true)
    return { ...all, [id]: after }
  }), [])
  const [summary, setSummary] = useState(false)
  const [party, setParty] = useState(0)
  const [browsers, setBrowsers] = useState<Record<string, BrowserState>>({})
  const pages = useRef(browsers)
  const [desktops, setDesktops] = useState<Record<string, DesktopView>>({})
  const current = useRef<string | undefined>(undefined)

  const fail = useCallback((e: unknown) => setTrouble((e as Error).message), [])

  const onDo = useRef((_: string) => {})
  const loadModels = useCallback((settings: Settings) => {
    for (const p of settings.providers) {
      api.listModels(p.id).then(
        (list) => setModels((m) => ({ ...m, [p.id]: { models: list } })),
        (e: Error) => setModels((m) => ({ ...m, [p.id]: { models: [], error: e.message } })),
      )
    }
  }, [])

  useEffect(() => { const again = () => { if (state) loadModels(state.settings) }; const page = (e: Event) => { setSettingsOpen(false); leave(); setModelsAt((e as CustomEvent<string | undefined>).detail); setPlace('models') }; const phone = () => openSettings('android'); window.addEventListener(ANDROID_OPTIONS, phone); window.addEventListener(LOOK_AGAIN, again); window.addEventListener(MANAGE, page); return () => { window.removeEventListener(ANDROID_OPTIONS, phone); window.removeEventListener(LOOK_AGAIN, again); window.removeEventListener(MANAGE, page) } }, [state?.settings, loadModels])

  // Servers are often started with another model while Zeroth is open.
  const looked = useRef(0)
  useEffect(() => {
    const back = () => { if (Date.now() - looked.current > 15_000) { looked.current = Date.now(); window.dispatchEvent(new Event(LOOK_AGAIN)) } }
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [])

  const [openTabs, setOpenTabs] = useState<string[]>(() => saved('tabs', []))
  useEffect(() => { localStorage.setItem('tabs', JSON.stringify(openTabs.filter((id) => !isUnkept(id)))) }, [openTabs])
  const [sidebar, setSidebar] = useState(() => saved('sidebar', true))
  // In a narrow window it would lie over the thread, so there it is only open while it is used.
  const thin = useRef(false)
  useEffect(() => { if (!thin.current) localStorage.setItem('sidebar', JSON.stringify(sidebar)) }, [sidebar])
  useEffect(() => {
    if (isRemote) return
    const small = window.matchMedia('(max-width: 860px)'), fit = () => { if (small.matches === thin.current) return; thin.current = small.matches; setSidebar(small.matches ? false : saved('sidebar', true)) }
    fit(); small.addEventListener('change', fit)
    return () => small.removeEventListener('change', fit)
  }, [])
  /** Threads in the order they were looked at, for Back and Forward. */
  const [trail, setTrail] = useState<{ ids: string[]; at: number }>({ ids: [], at: -1 })

  /** On a phone the list and the thread take turns. */
  const [listed, setListed] = useState(false)
  const roomy = () => window.matchMedia(ROOMY).matches
  const toList = () => { current.current = undefined; if (!roomy()) setListed(true); else setThread(undefined) }
  const turned = useRef(() => {})
  turned.current = () => { if (!listed) return; setListed(false); if (thread) openThread(thread.id).catch(fail) }
  useEffect(() => {
    // A phone that is turned has room for both again.
    const wide = window.matchMedia(ROOMY), see = () => { if (wide.matches) turned.current() }
    wide.addEventListener('change', see)
    return () => wide.removeEventListener('change', see)
  }, [])
  /** Back to the thread from the library, the scheduled tasks and so on. */
  const leave = () => { setPlace(undefined); setPulls(false); setScheduled(false); setShelf(false) }
  /** Puts a thread into the window, and leaves alone what is open over it: for what the app does by itself. */
  const showThread = useCallback(async (id: string, moving = false) => {
    current.current = id
    const { thread: t, status, terminals: open } = await api.getThread(id)
    if (current.current !== id) return
    setThread(t)
    setListed(false)
    if (!t.temporary) localStorage.setItem('last', JSON.stringify(id))
    setOpenTabs((x) => (x.includes(id) ? x : [...x, id].slice(-MAX_TABS)))
    if (!moving) setTrail((x) => (x.ids[x.at] === id ? x : { ids: [...x.ids.slice(0, x.at + 1), id].slice(-50), at: Math.min(x.at + 1, 49) }))
    setNotice(undefined)
    setFinding(undefined)
    setRenaming(undefined)
    setTerminals((x) => ({ ...x, [id]: open }))
    setPanel(id, (p) => sync(sync(p, 'terminal', atBottom.current ? [] : open.map((x) => x.id)), 'browser', (pages.current[id]?.tabs ?? []).map((x) => String(x.id))))
    setStatuses((s) => ({ ...s, [id]: { status } }))
    clearErrors()
    if (t.unread) void api.updateThread(id, { unread: false })
  }, [setPanel])
  /** Goes to a thread, away from the library and the like: for what the user does. */
  const openThread = useCallback((id: string, moving = false) => { leave(); return showThread(id, moving) }, [showThread])

  useEffect(() => {
    api.getState().then((s) => {
      setState(s)
      if (s.problem) setError(s.problem)
      setApprovals(s.approvals)
      loadModels(s.settings)
      const there = new Set(s.threads.map((t) => t.id)), last = saved('last', '')
      // One that was put away before anything was said in it is nothing to go back to.
      const first = s.threads.find((t) => t.id === last && !(t.archived && t.empty)) ?? s.threads.find((t) => !t.archived && !t.parentId && !t.empty)
      if (!s.hosts.length) setOpenTabs((x) => x.filter((id) => there.has(id)))
      if (first && !isRemote && s.settings.startScreen !== 'new') showThread(first.id).catch(fail)
      else if (!isRemote) onStart.current(s)
    }, fail)
    // Computers are connected before this window is there.
    if (!isRemote) api.sshQuestions().then((q) => setSshAsk((x) => [...x, ...q.filter((a) => !x.some((b) => b.id === a.id))]), () => {})
    return bridge.onEvent((e: EngineEvent) => {
      const mine = 'threadId' in e && e.threadId === current.current
      heard.current(e)
      switch (e.type) {
        case 'threads': setState((s) => s && { ...s, threads: e.threads }); break
        case 'thread-patch':
          if (!mine) break
          setThread((t) => t && applyEvent(t, e))
          if (e.patch.planDoc?.status === 'waiting') setPanel(e.threadId, (p) => showItem(p, itemOf('plan')))
          if (e.patch.findings?.length) setPanel(e.threadId, (p) => showItem(p, itemOf('changes')))
          if (e.patch.unread) void api.updateThread(e.threadId, { unread: false })
          break
        case 'settings': setState((s) => s && { ...s, settings: e.settings }); break
        case 'truncated': case 'message': case 'delta': if (mine) setThread((t) => t && applyEvent(t, e)); break
        case 'status': if (isRemote && e.status === 'idle') void notifyHere('A thread is finished', titles.current.get(e.threadId) ?? '', e.threadId); setStatuses((s) => ({ ...s, [e.threadId]: { status: e.status, detail: e.detail } })); break
        case 'thread-moved':
          setOpenTabs((x) => (x.includes(e.to) ? x.filter((id) => id !== e.threadId) : x.map((id) => (id === e.threadId ? e.to : id))))
          if (mine) void openThread(e.to).then(() => setNotice('The thread goes on here. The earlier one is in the archive.'), fail)
          break
        case 'approval': setApprovals((a) => [...a, e.request]); if (isRemote) void notifyHere(e.request.options ? 'A question for you' : 'Needs your approval', e.request.title, e.request.threadId); break
        case 'approval-resolved': setApprovals((a) => a.filter((x) => x.id !== e.id)); break
        case 'error': if (mine) setError(e.message); break
        case 'browser':
          pages.current = { ...pages.current, [e.threadId]: e.state }
          setBrowsers(pages.current)
          setPanel(e.threadId, (p) => sync(p, 'browser', e.state.tabs.map((t) => String(t.id)), String(e.state.active)))
          break
        case 'dots': setDots(e.dots); break
        case 'pages': setWritten([...e.pages]); break
        case 'ssh-ask': setSshAsk((x) => [...x, e]); break
        case 'browser-activity': if (mine) setPanel(e.threadId, (p) => showItem(p, itemOf('browser', pages.current[e.threadId]?.tabs.length ? String(pages.current[e.threadId]!.active) : ''))); break
        case 'android-activity': if (mine) setPanel(e.threadId, (p) => showItem(p, itemOf('android'))); break
        case 'android-hand': setPhoneHands((x) => ({ ...x, [e.threadId]: e.hand })); break
        case 'desktop':
          setDesktops((x) => ({ ...x, [e.threadId]: e.view }))
          if (mine && e.view.image) setPanel(e.threadId, (p) => (p.items.some((x) => x.kind === 'desktop') ? p : showItem(p, itemOf('desktop'))))
          break
        case 'terminals':
          setTerminals((x) => ({ ...x, [e.threadId]: e.terminals }))
          setPanel(e.threadId, (p) => sync(p, 'terminal', atBottom.current ? [] : e.terminals.map((t) => t.id)))
          break
        case 'new-thread': onStart.current(); break
        case 'walk': onWalk.current(e.by); break
        case 'do': onDo.current(e.action); break
        case 'talk': if (composer.current) composer.current.talk(); else fail(new Error('Open a thread first, then start talking again.')); break
        case 'opened': if (current.current === e.from) void openThread(e.threadId).catch(fail); break
        case 'confetti': if (mine && document.documentElement.dataset.motion !== 'on') setParty((n) => n + 1); break
        case 'appshot': if (composer.current) composer.current.attach(e.image, ''); else fail(new Error('Open a thread first, then send the window again.')); setNotice(`Added a picture of ${e.title}.`); break
        case 'link': onLink.current(e.link); break
        case 'resync': api.getState().then((s) => { setState(s); setApprovals(s.approvals); loadModels(s.settings); clearErrors(); if (current.current) return showThread(current.current) }).catch(fail); break
        case 'hosts': setState((s) => s && { ...s, hosts: e.hosts }); break
        case 'models': window.dispatchEvent(new Event(LOOK_AGAIN)); break
        case 'model-changed': if (current.current && e.threads.includes(current.current)) setNotice(`The server now runs ${e.model}, so this thread uses it.`); break
        case 'editors': setState((s) => s && { ...s, editors: e.editors }); break
        case 'attach': if (composer.current) composer.current.attachText(e.name, e.text); else fail(new Error('Open a thread first, then add the selection again.')); break
        case 'open-thread': openThread(e.threadId).catch(fail); break
      }
    })
  }, [fail, loadModels, openThread, showThread, setPanel])

  const create = async (project: string, opts: NewThreadOptions = {}, from?: Thread, open = openThread) => {
    try {
      const t = await api.createThread(project, opts)
      noteUnkept([t])
      if (from) {
        keepDraft(t.id, draftOf(from.id))
        keepDraft(from.id, { text: '', images: [], texts: [] })
        if (!state?.settings.projects[project]?.model) await api.updateThread(t.id, { model: from.model, effort: from.effort })
      }
      setState(await api.getState())
      await open(t.id)
      const text = prefill.current
      prefill.current = undefined
      if (text) setTimeout(() => composer.current?.insert(text), 0)
      if (!t.model) {
        const first = Object.entries(models).find(([, v]) => v.models.length)
        if (first) await api.updateThread(t.id, { model: { providerId: first[0], model: first[1].models[0]!.id } })
      }
      return t
    } catch (e) { fail(e) }
  }
  /** Shows a thread that has not begun, in this project or without one (''). What was typed in one before it comes along. */
  const withModel = async (model: ModelRef) => {
    leave()
    const t = await create(thread ? (thread.loose ? '' : thread.project) : state?.settings.recentWorkspaces.find((p) => !hostName(p)) ?? '')
    if (t) await api.updateThread(t.id, { model }).then(() => openThread(t.id)).catch(fail)
  }
  /** Nothing leads to these any more: no tab, no way back, no next start. */
  const leaveOut = (gone: string[]) => {
    const stays = (id: string) => !gone.includes(id)
    setOpenTabs((x) => x.filter(stays))
    // Without the thread that is shown, the way back begins behind the one before it.
    setTrail((x) => ({ ids: x.ids.filter(stays), at: x.ids.slice(0, x.at + 1).filter(stays).length - (stays(x.ids[x.at] ?? '') ? 1 : 0) }))
    if (!stays(saved('last', ''))) localStorage.removeItem('last')
  }
  const start = async (project?: string, opts?: NewThreadOptions) => {
    leave()
    const all = state?.settings, to = project ?? (thread ? (thread.loose ? '' : thread.project) : all?.recentWorkspaces.find((p) => !hostName(p)) ?? '')
    const from = thread && !thread.messages.length && !thread.parentId && !prefill.current ? thread : undefined
    if (from && !opts && !from.temporary && !from.webOnly && (to === '' ? from.loose : !from.loose && from.project === to)) return composer.current?.focus()
    const t = await create(to, opts, from)
    if (!t) return
    // One thread that has not begun is enough, unless something was typed there.
    const idle = (state?.threads ?? []).filter((x) => x.empty && !x.parentId && !x.pinned && openTabs.includes(x.id) && x.id !== t.id && x.id !== second && !hasDraft(x.id))
    leaveOut(idle.map((x) => x.id))
    for (const x of idle) void api.deleteThread(x.id).catch(() => {})
  }
  const onStart = useRef((_?: AppState) => {})
  onStart.current = (first) => void (first ? create(first.settings.recentWorkspaces.find((p) => !hostName(p)) ?? '', {}, undefined, showThread) : start())

  const pending = (thread && comments[thread.id]) ?? []
  // Parts of the panel in windows of their own share the comments, and say here what goes into the message.
  useEffect(() => {
    const hear = (e: StorageEvent) => {
      if (e.key === 'comments') setComments((c) => { const now = saved<typeof c>('comments', {}), plain = (x: typeof c) => JSON.stringify(Object.entries(x).filter(([, l]) => l.length).map(([id, l]) => [id, l.map(({ image: _, ...r }) => r)])); return plain(now) === plain(c) ? c : now })
      if (e.key !== 'to-main' || !e.newValue) return
      const w = JSON.parse(e.newValue) as { thread: string; text?: string; quote?: string; file?: { name: string; text: string; source?: boolean } }
      const put = () => { if (w.text) composer.current?.insert(w.text); if (w.quote) composer.current?.quote(w.quote); if (w.file) composer.current?.attachText(w.file.name, w.file.text, w.file.source) }
      if (current.current === w.thread) put(); else void openThread(w.thread).then(() => setTimeout(put, 100), fail)
    }
    window.addEventListener('storage', hear)
    return () => window.removeEventListener('storage', hear)
  })
  const send = async (text: string, images: Parameters<typeof api.send>[2], queue?: boolean, files?: TextFile[]) => {
    if (!thread) return
    clearErrors()
    // Slash commands are handled by the harness and must arrive as typed.
    const local = localCommand(text)
    if (local) return void (await carryOut(thread, local.name, local.rest).catch((e: Error) => { fail(e); throw e }))
    const question = /^\/btw\s+([\s\S]+)/.exec(text.trim())?.[1]
    if (question) return aside_(thread, question)
    const withComments = pending.length > 0 && !text.trim().startsWith('/')
    try {
      await api.send(thread.id, withComments ? `${commentsToText(pending)}${text.trim() ? `\n\n${text}` : ''}` : text, withComments ? [...images ?? [], ...pending.flatMap((c) => c.image ?? [])] : images, { queue, files })
      if (withComments) setComments((c) => ({ ...c, [thread.id]: [] }))
    } catch (e) { fail(e); throw e }
  }

  const aside_ = async (t: Thread, question: string) => {
    const mine = { thread: t.id, question }
    setAside(mine)
    const answer = await api.aside(t.id, question).catch((e: Error) => { setAside(undefined); fail(e); throw e })
    setAside((a) => (a === mine ? { ...mine, answer } : a))
  }
  // A thread begun before there was any model takes the first one that comes.
  const anyModel = Object.entries(models).find(([, v]) => v.models.length), firstModel = anyModel && `${anyModel[0]} ${anyModel[1].models[0]!.id}`
  /** The first start: nothing leads away from it but its own buttons. */
  const setup = !!state && !state.settings.welcomed && !isRemote && !inEditor
  const noModel = !!state?.settings.welcomed && !anyModel && !thread?.model && !isRemote && !inEditor && state.settings.providers.every((p) => models[p.id])
  const waiting = thread && !thread.model && !thread.messages.length ? thread.id : undefined
  useEffect(() => { if (waiting && anyModel) void api.updateThread(waiting, { model: { providerId: anyModel[0], model: anyModel[1].models[0]!.id } }).catch(fail) }, [waiting, firstModel])
  // Always on top of the newest ones: a page may call this later than it was drawn, and all settings are saved together.
  const newest = useRef<Settings>(undefined)
  newest.current = state?.settings
  const saveSettings = async (patch: Partial<Settings>) => {
    const next = { ...newest.current!, ...patch }
    newest.current = next
    await api.saveSettings(next)
    setState((x) => x && { ...x, settings: next })
  }
  /** A device has one of its own once it was changed there. */
  const line = (isRemote ? ownLine : undefined) ?? state?.settings.statusLine
  const saveLine = async (statusLine: Settings['statusLine']) => (isRemote ? setHere({ line: statusLine }) : saveSettings({ statusLine }))
  const patch = (p: Parameters<typeof api.updateThread>[1]) => { if (thread) void api.updateThread(thread.id, p).catch(fail) }
  const archive = async () => { if (thread) { await api.setArchived(thread.id, true); closeTab(thread.id) } }
  const carryOut = async (t: Thread, name: string, rest: string) => {
    // The notes of a thread can be switched from anywhere, unlike the rest of that command.
    const whole = name === 'memories' ? `/${name} ${rest}`.trim() : `/${name}`
    if (!fits(whole, isRemote)) throw new Error(`${whole} works only on the computer itself.`)
    switch (name) {
      case 'new': return start(t.loose ? '' : t.project)
      case 'chat': return start('')
      case 'side': return sideChat(t.id, rest)
      case 'fork': return openThread((await api.fork(t.id)).id)
      case 'worktree': return setNotice(await api.handOff(t.id))
      case 'rename': return rest ? api.updateThread(t.id, { title: rest }) : setRenaming('head')
      case 'pin': return patch({ pinned: !t.pinned })
      case 'archive': return archive()
      case 'mcp': return openSettings('mcp')
      case 'window': return api.popOut(t.id)
      case 'quick': return api.quickChat()
      case 'memories': {
        if (!rest) return openSettings('notes')
        const said: Record<string, string> = { on: 'This thread uses and makes notes.', off: 'This thread neither uses nor makes notes.', use: 'This thread uses notes and makes none.', make: 'This thread makes notes and uses none.' }
        if (said[rest]) { patch({ memories: rest === 'on' ? undefined : rest as 'off' | 'use' | 'make' }); return setNotice(said[rest]) }
        if (rest !== 'now') throw new Error('Write /memories, or /memories now, on, off, use or make.')
        setNotice('Making notes…')
        const n = await api.learnFrom(t.id)
        return setNotice(n ? `${n} note${n === 1 ? '' : 's'} made. See Settings, Personalization.` : 'Nothing here is worth noting for later.')
      }
      case 'settings': return openSettings()
      case 'statusline': return saveLine({ ...line!, on: !line!.on })
      case 'skills': return openSettings('skills')
      case 'hooks': return openSettings('hooks')
      case 'plugins': return openSettings('plugins')
      case 'import': return openSettings('import')
      case 'keys': return openSettings('shortcuts')
      case 'usage': return openSettings('statistics')
      case 'copy': { const last = t.messages.findLast((m) => m.role === 'assistant' && m.text.trim())?.text; if (!last) throw new Error('There is no answer yet.'); return copy(last, 'Answer copied.') }
      case 'export': return api.exportThread(t.id, false)
      case 'share': return saveShared(t, rest === 'all')
      case 'diff': return show('changes')
      case 'files': return show('files')
      case 'terminal': return show('terminal', undefined, true)
      case 'browser': if (!rest) return show('browser', undefined, true); { const url = addressOf(rest, state!.settings.browser.search); show('browser', undefined, true); return void setTimeout(() => void api.browserNavigate(t.id, { url }).catch(fail), 300) }
      case 'ps': return setSummary(true)
      case 'stop': { await api.stop(t.id); for (const x of terminals[t.id] ?? []) if (x.agent && x.exitCode === undefined) await api.terminalClose(x.id).catch((e: Error) => setNotice(`The agent was stopped. ${e.message}`)); return }
      case 'clear': return start(t.loose ? '' : t.project, {})
      case 'recap': return aside_(t, 'Sum up this conversation for me in a few lines: what I wanted, what was done, what was decided, and what is still open.')
      case 'persistent': { const on = !(t.persistent ?? state!.settings.persistent); await patch({ persistent: on }); return setNotice(on ? 'This thread goes on by itself until nothing is left to do.' : 'This thread stops after each answer.') }
      case 'permissions': {
        const mode = (Object.entries(MODES) as [Thread['approvalMode'], string][]).find(([k, name]) => k === rest || (rest && name.toLowerCase().startsWith(rest.toLowerCase())))?.[0]
        if (!mode || (mode === 'full' && !state!.settings.fullAccess)) throw new Error(`Write /permissions and one of: ${Object.entries(MODES).filter(([k]) => k !== 'full' || state!.settings.fullAccess).map(([k]) => k).join(', ')}.`)
        return patch({ approvalMode: mode })
      }
      case 'cd': { const to = rest && recent.find((p) => p === rest || projectName(state!.settings, p).toLowerCase() === rest.toLowerCase()); if (!to) throw new Error(`Write /cd and one of your projects: ${recent.map((p) => projectName(state!.settings, p)).join(', ')}.`); return start(to) }
      case 'theme': { const to = ['dark', 'light', 'system'].find((x) => x === rest.toLowerCase()) as Settings['theme'] | undefined; if (!to) throw new Error('Write /theme and dark, light or system.'); if (isRemote) return setHere({ theme: to === 'system' ? 'computer' : to }); return saveSettings({ theme: to }) }
      case 'pet': { const { pet } = state!.settings; if (pet) localStorage.setItem('pet-last', pet); return saveSettings({ pet: pet ? '' : (localStorage.getItem('pet-last') ?? 'kestrel') as Settings['pet'] }) }
      case 'reasoning': {
        const level = (Object.entries(EFFORTS) as [Thread['effort'], string][]).find(([k, name]) => k === rest || name.toLowerCase() === rest.toLowerCase())?.[0]
        if (!level) throw new Error(`Write /reasoning and one of: ${state!.settings.efforts.join(', ')}.`)
        return patch({ effort: level })
      }
      case 'board': return show('board')
      case 'agent': {
        const roles = await api.listRoles(t.id), one = roles.find((r) => r.name.toLowerCase() === rest.toLowerCase())
        if (rest && !one) throw new Error(`There are these agents: ${roles.map((r) => r.name).join(', ')}`)
        await api.setRole(t.id, one?.name)
        return setNotice(one ? `This thread now works as "${one.name}".` : 'This thread works as usual.')
      }
      case 'model': {
        const all = Object.entries(models).flatMap(([providerId, p]) => p.models.map((m) => ({ providerId, model: m.id }))), fits = all.filter((m) => m.model.toLowerCase().includes(rest.toLowerCase()))
        const one = fits.find((m) => m.model === rest) ?? (fits.length === 1 ? fits[0] : undefined)
        if (!rest || !one) throw new Error(`${fits.length ? 'These models fit' : 'There are only these models'}: ${(fits.length ? fits : all).map((m) => m.model).join(', ')}`)
        return patch({ model: one })
      }
      case 'status': {
        const used = t.usage ? t.usage.promptTokens + t.usage.outputTokens : 0, info = models[t.model?.providerId ?? '']?.models.find((m) => m.id === t.model?.model), size = t.model && info && contextOf(t.model, info, state!.settings)
        return setNotice([`Model ${t.model?.model ?? 'not chosen'}, thinking ${t.effort}`, `${used.toLocaleString()} tokens in context${size ? ` of ${size.toLocaleString()}` : ''}`, `Folder ${t.workspace}`, `Permissions: ${MODES[t.approvalMode]}`, `Thread ${t.id}`].join('\n'))
      }
    }
  }
  if (inApp) window.zerothApp = {
    open: (id) => { setHereOpen(false); setUsageOpen(false); void openThread(id).catch(fail) },
    back: () => {
      if (closeTop()) return true
      if (place || pulls || scheduled || shelf) { leave(); return true }
      if (!thread || listed) return false
      if (panels[thread.id]?.open) { setPanel(thread.id, (p) => ({ ...p, open: false })); return true }
      if (summary) { setSummary(false); return true }
      // With the list beside the thread there is nothing behind it.
      if (roomy()) return false
      toList()
      return true
    },
  }
  useSwipes((way, on) => {
    if (!isRemote) return undefined
    const close = () => { if (thread) setPanel(thread.id, (p) => ({ ...p, open: false })) }
    if (place || pulls || scheduled || shelf) return way === 'right' ? { part: '.overlay.whole', run: leave } : undefined
    if (roomy()) {
      if (on.closest('.sidebar')) return way === 'left' ? { part: '.sidebar', run: () => setSidebar(false) } : undefined
      if (thread && panels[thread.id]?.open) return way === 'right' ? { part: '.pane', run: close } : undefined
      if (way === 'left') return thread ? { part: '.pane', enters: true, begin: () => actionOf.panel(), cancel: close } : undefined
      return sidebar ? undefined : { part: '.sidebar', enters: true, run: () => setSidebar(true) }
    }
    if (!thread) return undefined
    if (listed) return way === 'left' ? { part: '.stage', enters: true, run: () => { setListed(false); void openThread(thread.id).catch(fail) } } : undefined
    if (panels[thread.id]?.open) return way === 'right' ? { part: '.pane', run: close } : undefined
    return way === 'right' ? { part: '.stage', run: toList } : { part: '.pane', enters: true, begin: () => actionOf.panel(), cancel: close }
  })
  heard.current = (e) => {
    const s = state?.settings
    if (!s) return
    const about = 'threadId' in e ? state.threads.find((t) => t.id === e.threadId) : undefined
    if (e.type === 'approval') { if (s.sounds) play('ask', s.sounds, s.sound); setSpoken(`${about?.title ?? 'A thread'} ${e.request.options ? 'has a question' : 'needs your approval'}: ${e.request.title}`) }
    if (e.type === 'error' && !about?.parentId) { if (s.sounds) play('failed', s.sounds, s.sound); setSpoken(`${about?.title ?? 'A thread'} stopped with an error: ${e.message}`) }
    if (e.type === 'status' && !about?.parentId && (statuses[e.threadId]?.status ?? 'idle') === 'idle' !== (e.status === 'idle')) {
      if (e.status === 'idle' && s.sounds) play('done', s.sounds, s.sound)
      const answer = s.appearance.announce && e.status === 'idle' && thread?.id === e.threadId ? thread.messages.findLast((m) => m.role === 'assistant')?.text : ''
      setSpoken(`${about?.title ?? 'A thread'} ${e.status === 'idle' ? `is finished. ${answer}` : 'is working'}`)
    }
  }

  const threads = state?.threads
  const own = state?.settings.shortcuts ?? {}
  const shown = (threads ?? []).filter((t) => !t.archived && !t.parentId && !t.empty)
  /** Threads as they stand at the side, or by time while that is hidden. */
  const order = () => { const rows = [...document.querySelectorAll<HTMLElement>('.sidebar .thread')].map((e) => e.dataset.id!); return rows.length ? rows : shown.map((t) => t.id) }
  const walkThreads = (by: number) => { const ids = order(), next = ids[ids.indexOf(thread?.id ?? '') + by]; if (next) void openThread(next).catch(fail) }
  const panel = (thread && panels[thread.id]) || EMPTY, tab = panel.open ? itemAt(panel)?.kind : undefined
  const change = (f: (p: Panel) => Panel) => { if (thread) setPanel(thread.id, f) }
  /** Shows a kind of thing in the side panel. Without `of`, the one there is, or with `fresh` always a new one. */
  const show = (kind: PaneKind, of?: string, fresh?: boolean) => {
    if (!thread) return
    const id = thread.id, open = (x?: string) => setPanel(id, (p) => showItem(p, itemOf(kind, x)))
    if (kind === 'terminal' && atBottom.current) {
      const last = of ?? (fresh ? undefined : (terminals[id] ?? []).at(-1)?.id), put = (x: string) => setDocks((d) => ({ ...d, [id]: { open: true, at: x } }))
      return last ? put(last) : void api.terminalStart(id).then((t) => put(t.id), fail)
    }
    if (of !== undefined || !['terminal', 'browser', 'side'].includes(kind)) return open(of)
    if (kind === 'side') return void sideChat(id).catch(fail)
    if (kind === 'terminal') { const last = (terminals[id] ?? []).at(-1); return last && !fresh ? open(last.id) : void api.terminalStart(id).then((t) => open(t.id), fail) }
    const page = () => open(pages.current[id]?.tabs.length ? String(pages.current[id]!.active) : '')
    if (fresh && pages.current[id]?.tabs.length) void api.browserTabs(id, 'new').then(page, fail); else page()
  }
  const sideChat = async (id: string, text = '') => {
    const t = await api.sideChat(id)
    if (text) void api.send(t.id, text, []).catch(fail)
    setPanel(id, (p) => showItem(p, itemOf('side', t.id)))
  }
  const dock = thread && atBottom.current ? docks[thread.id] : undefined
  const toggle = (k: PaneKind) => { if (k === 'terminal' && dock?.open) setDocks((d) => ({ ...d, [thread!.id]: { ...dock, open: false } })); else if (tab === k) change((p) => ({ ...p, open: false })); else show(k) }
  const closeTab = (id: string) => {
    closed.current = [...closed.current.filter((x) => x !== id), id].slice(-20)
    const at = openTabs.indexOf(id), rest = openTabs.filter((x) => x !== id)
    setOpenTabs(rest)
    if (id !== current.current) return
    const next = rest[Math.min(at, rest.length - 1)]
    if (next) return void openThread(next).catch(fail)
    current.current = undefined
    setThread(undefined)
  }
  const cycle = (by: number) => { const n = openTabs.length, at = openTabs.indexOf(thread?.id ?? ''); if (n > 1) void openThread(openTabs[(at + by + n) % n]!).catch(fail) }
  const walk = (by: number) => { const id = trail.ids[trail.at + by]; if (id) { setTrail((x) => ({ ...x, at: x.at + by })); void openThread(id, true).catch(fail) } }
  const size = (to?: number) => { if (state) void saveSettings({ appearance: { ...state.settings.appearance, size: to && Math.min(22, Math.max(11, to)) } }).catch(fail) }
  const sizeNow = state?.settings.appearance.size ?? 14
  const pickIn = (what: string) => document.querySelector<HTMLButtonElement>(`.chat:not(.second) .composer button[aria-label="${what}"]`)?.click()
  const copy = (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => setNotice(done), fail)
  const answerNext = (yes: boolean) => { const a = approvals.find((x) => (x.threadId === thread?.id || state?.threads.find((t) => t.id === x.threadId)?.parentId === thread?.id) && !x.options); if (a) void api.resolveApproval(a.id, yes ? 'once' : 'deny').catch(fail) }
  const runAction = (n: number) => { const a = thread && state?.settings.projects[thread.project]?.actions.filter((x) => x.name && x.command)[n]; if (a) void api.terminalStart(thread.id, a.name).then((t) => show('terminal', t.id), fail) }
  const nth = (n: number) => () => { const id = order()[n - 1]; if (id) void openThread(id).catch(fail) }
  const onWalk = useRef(walk)
  onWalk.current = (by) => { if (state?.settings.welcomed || isRemote || inEditor) walk(by) }
  if (state) knowThreads(state.threads)
  const takeBack = (again: boolean) => void undoStep(again, ([m, args]) => (api[m] as (...a: unknown[]) => Promise<unknown>)(...args), saveSettings).then((what) => setNotice(what ? `${again ? 'Done again' : 'Undone'}: ${what}.` : `There is nothing to ${again ? 'do again' : 'undo'}.`), fail)
  const quit = () => { const n = Object.values(statuses).filter((x) => x.status !== 'idle').length; if (!n || confirm(`${n === 1 ? 'A thread is' : `${n} threads are`} still working. Quit anyway?`)) void api.windowDo('quit').catch(fail) }
  const actionOf: Record<ShortcutId, () => void> = {
    undo: () => takeBack(false), redo: () => takeBack(true), fullscreen: () => void api.windowDo('fullscreen').catch(fail), quit, help: () => setHelp(true), library: () => setShelf(true),
    searchSent: () => composer.current?.search(), background: () => composer.current?.background(),
    window: () => { if (thread) void api.popOut(thread.id).catch(fail) }, quick: () => void api.quickChat().catch(fail),
    chat: () => void start(''), web: () => void start('', { webOnly: true }), temporary: () => void start('', { temporary: true }), folder: () => openFolder(), keys: () => openSettings('shortcuts'),
    planMode: () => patch({ planning: !thread?.planning }), otherWay: () => composer.current?.otherWay(), nextEffort: () => composer.current?.effort(0),
    remove: () => { if (thread && confirm(`Delete "${thread.title}"? This cannot be undone.`)) { const { id } = thread; void api.deleteThread(id).then(() => closeTab(id)).catch(fail) } },
    copyAll: () => { if (thread) void api.transcript(thread.id, false).then((x) => copy(x, 'Conversation copied.'), fail) },
    activity: () => { setSidebar(true); setTimeout(() => window.dispatchEvent(new Event('show-activity'))) },
    layout: () => { if (!thread) return; if (!panel.open) { setWide(false); change((p) => (p.items.length ? { ...p, open: true } : showItem(p, itemOf('new')))) } else if (!wide) setWide(true); else { setWide(false); change((p) => ({ ...p, open: false })) } },
    toPane: () => { if (thread && panel.open) document.querySelector<HTMLElement>('.pane .pane-tabs .on [role=tab]')?.focus() },
    newPull: () => { show('changes'); const press = (n: number) => { const b = document.querySelector<HTMLButtonElement>('.pane [data-pull]'); if (b) b.click(); else if (n) setTimeout(() => press(n - 1), 200); else setNotice('A pull request needs a branch of its own and a remote.') }; press(8) },
    project: () => document.querySelector<HTMLButtonElement>('.start-strip button[aria-label="Project"]')?.click(), environment: () => { if (thread && !thread.loose) doings.configure(thread.project) },
    reopen: () => { if (inPane()) return paneKey('reopen'); const id = closed.current.findLast((x) => threads?.some((t) => t.id === x) && !openTabs.includes(x)); if (id) { closed.current = closed.current.filter((x) => x !== id); void openThread(id).catch(fail) } },
    closeOthers: () => { if (inPane()) paneKey('others'); else if (thread) { closed.current.push(...openTabs.filter((x) => x !== thread.id)); setOpenTabs([thread.id]) } },
    find: () => { if (thread) setFinding((f) => f ?? { n: 0, by: 1 }); document.querySelector<HTMLInputElement>('.chat .find input')?.select() },
    findNext: () => setFinding((f) => f && { n: f.n + 1, by: 1 }), findPrevious: () => setFinding((f) => f && { n: f.n + 1, by: -1 }),
    search: () => setPalette('threads'), findText: () => setPalette('text'), panel: () => { if (thread) change((p) => (p.open ? { ...p, open: false } : p.items.length ? { ...p, open: true } : showItem(p, itemOf('new')))) }, newPane: () => show('new'), reopenPane: () => change(reopen),
    attention: () => { const t = shown.find((x) => x.id !== thread?.id && (x.unread || approvals.some((a) => a.threadId === x.id || threads!.find((y) => y.id === a.threadId)?.parentId === x.id))); if (t) void openThread(t.id).catch(fail); else setNotice('No other thread needs you.') },
    allRead: () => { for (const t of shown) if (t.unread) void api.updateThread(t.id, { unread: false }).catch(fail) },
    unread: () => patch({ unread: true }), archive: () => void archive().catch(fail), pin: () => patch({ pinned: !thread?.pinned }), rename: () => setRenaming('head'), side: () => show('side'),
    model: () => pickIn('Model'), effort: () => pickIn('Reasoning effort'), permissions: () => pickIn('Permissions'), approve: () => answerNext(true), deny: () => answerNext(false),
    action: () => runAction(0), action2: () => runAction(1), action3: () => runAction(2), action4: () => runAction(3), action5: () => runAction(4), action6: () => runAction(5), action7: () => runAction(6), action8: () => runAction(7), action9: () => runAction(8),
    attach: () => composer.current?.pickFiles(), clearBox: () => composer.current?.clear(), box: () => composer.current?.focus(), dictate: () => composer.current?.dictate(), talk: () => composer.current?.talk(),
    moreEffort: () => composer.current?.effort(1), lessEffort: () => composer.current?.effort(-1), fork: () => { if (thread) void api.fork(thread.id).then((t) => openThread(t.id)).catch(fail) },
    handOff: () => { if (thread) void api.handOff(thread.id).then(setNotice, fail) }, skills: () => openSettings('skills'), servers: () => openSettings('mcp'), importing: () => openSettings('import'),
    copyCode: () => { const code = thread?.messages.findLast((m) => m.role === 'assistant' && /```/.test(m.text))?.text.match(/```[^\n]*\n([\s\S]*?)```/g)?.at(-1); if (code) copy(code.replace(/^```[^\n]*\n|```$/g, ''), 'Code copied.') },
    mention: () => composer.current?.insert('@'), copyLink: () => { if (thread) copy(`zeroth://thread/${thread.id}`, 'Link copied.') }, copyFolder: () => { if (thread) copy(thread.workspace, 'Folder copied.') },
    copyThread: () => { const m = thread?.messages.findLast((x) => x.role === 'assistant' && x.text.trim()); if (m) copy(m.text, 'Answer copied.') },
    larger: () => size(sizeNow + 1), smaller: () => size(sizeNow - 1), sameSize: () => size(),
    thread1: nth(1), thread2: nth(2), thread3: nth(3), thread4: nth(4), thread5: nth(5), thread6: nth(6), thread7: nth(7), thread8: nth(8), thread9: nth(9),
    palette: () => setPalette((p) => (p ? undefined : 'all')), new: () => void start(), settings: () => openSettings(), pulls: () => setPulls(true), scheduled: () => setScheduled(true),
    previous: () => walkThreads(-1), next: () => walkThreads(1), stop: () => { if (thread) void api.stop(thread.id).catch(fail) }, wide: () => { if (tab) setWide((w) => !w) },
    back: () => walk(-1), forward: () => walk(1), nextTab: () => (inPane() ? paneKey('next') : cycle(1)), previousTab: () => (inPane() ? paneKey('previous') : cycle(-1)), closeTab: () => { if (inPane()) paneKey('close'); else if (thread) closeTab(thread.id) }, sidebar: () => setSidebar((x) => !x),
    browser: () => toggle('browser'), changes: () => toggle('changes'), files: () => toggle('files'), terminal: () => toggle('terminal'), plan: () => toggle('plan'), overview: () => setSummary((x) => !x),
  }
  const commands: Command[] = [
    ...(Object.keys(SHORTCUTS) as ShortcutId[]).filter((id) => id !== 'palette' && !/^thread\d/.test(id) && (thread || ['new', 'web', 'temporary', 'settings', 'pulls', 'scheduled', 'chat', 'folder', 'keys', 'skills', 'servers', 'importing', 'sidebar', 'undo', 'redo', 'fullscreen', 'quit', 'help', 'reopen', 'search', 'attention', 'allRead', 'larger', 'smaller', 'sameSize'].includes(id)))
      .map((id) => ({ label: id in ICONS && id !== 'new' && id !== 'side' ? `Show ${SHORTCUTS[id][0].toLowerCase()}` : SHORTCUTS[id][0], keys: keysOf(id, own) || undefined, quick: id === 'new' || id === 'folder', icon: id === 'new' ? <SquarePen /> : id === 'folder' ? <FolderOpen /> : id in ICONS && id !== 'side' ? ICONS[id as PaneKind] : undefined, run: actionOf[id] })),
    ...(thread ? [
      ...Object.entries(models).flatMap(([providerId, v]) => v.models.map((m) => ({ label: `Model: ${m.name ?? m.id}`, hint: state?.settings.providers.find((p) => p.id === providerId)?.name, run: () => patch({ model: { providerId, model: m.id } }) }))),
      { label: 'Move this thread to another computer', run: () => setMoving(true) },
      ...(state?.editors.length ? [{ label: `Show this thread in ${state.editors[0]!.name}`, run: () => void api.showInEditor(thread.id).catch(fail) }] : []),
      { label: 'Export this thread', run: () => void api.exportThread(thread.id, false).catch(fail) },
      { label: 'Export this thread with tool output', run: () => void api.exportThread(thread.id, true).catch(fail) }] : []),
  ]
  useEffect(() => { const see = (e: Event) => setViewing((e as CustomEvent<{ pictures: Picture[]; at: number }>).detail); window.addEventListener('view-pictures', see); return () => window.removeEventListener('view-pictures', see) }, [])
  useEffect(() => {
    // From the settings: a text to try, in the open thread or a new one.
    const attempt = (e: Event) => { const text = (e as CustomEvent<string>).detail; setSettingsOpen(false); if (composer.current) return composer.current.insert(text); prefill.current = text; void start() }
    window.addEventListener('try-text', attempt)
    return () => window.removeEventListener('try-text', attempt)
  })
  useEffect(() => { const put = (e: Event) => composer.current?.insert((e as CustomEvent<string>).detail); window.addEventListener('insert-text', put); return () => window.removeEventListener('insert-text', put) }, [])
  onDo.current = (action) => actionOf[action as ShortcutId]?.()
  const onKey = useRef((_: KeyboardEvent) => {})
  onKey.current = (e) => {
    // A field that records keys has taken them.
    const combo = !e.defaultPrevented && comboOf(e)
    if (!combo) typedOutside(e)
    const action = combo && actionFor(combo, own)
    if (!action || ((setup || settingsOpen) && !ANYWHERE.includes(action))) return
    // While typing, these belong to the text.
    if ((action === 'undo' || action === 'redo') && (e.target as Element).closest?.('input, textarea, [contenteditable], .term')) return
    e.preventDefault()
    // In the panel, numbers go to its tabs.
    const nth = /^Ctrl\+([1-9])$/.exec(combo)?.[1]
    if (nth && inPane() && Number(nth) <= panel.items.length) return paneKey(Number(nth))
    actionOf[action]()
  }
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current(e)
    // Back and forward at the side of a mouse.
    const side = (e: MouseEvent) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); onWalk.current(e.button === 3 ? -1 : 1) } }
    window.addEventListener('keydown', listen)
    window.addEventListener('mouseup', side)
    return () => { window.removeEventListener('keydown', listen); window.removeEventListener('mouseup', side) }
  }, [])

  // A link only opens a thread, or fills in a new one; the user presses the buttons.
  const follow = useCallback((link: DeepLink) => {
    if (link.type === 'thread') return void openThread(link.id).catch(fail)
    if (link.type === 'settings') return openSettings(link.page && link.page in PAGES ? link.page as Page : undefined)
    if (link.type === 'place') return ({ scheduled: () => setScheduled(true), pulls: () => setPulls(true), help: () => setHelp(true) })[link.place]()
    // Only shown; connecting is the user's own click.
    if (link.type === 'connect') { setNotice(`To connect to ${link.host}, choose it here.`); return openSettings('connections') }
    prefill.current = link.prompt
    // A folder that was never used here is shown first; a link does not choose where the agent works.
    if (link.project && !state?.settings.recentWorkspaces.includes(link.project)) return setPrompting({ initial: link.project })
    void start(link.project)
  }, [openThread, fail, state])
  onLink.current = follow
  const ready = !!state
  useEffect(() => { if (ready) void api.takeLink().then((l) => l && onLink.current(l), fail) }, [ready, fail])

  // Links in threads: the side panel or the user's own browser, and the other one with Ctrl or Cmd.
  const visit = (url: string) => {
    if (!thread) return
    const id = thread.id, fresh = !browsers[id]?.tabs.some((t) => t.url === 'about:blank' && t.id === browsers[id]!.active) && !!browsers[id]?.tabs.length
    void (fresh ? api.browserTabs(id, 'new') : Promise.resolve()).then(() => { show('browser'); return api.browserNavigate(id, { url }) }).then(() => show('browser')).catch(fail)
  }
  const quoteFrom = (name: string, text: string, source?: boolean) => composer.current?.attachText(name, text, source)
  const openFile = (file: string, line?: number) => { setJump(line ? { file, line } : undefined); show('file', file) }
  const fileLater = useRef<[string, number?]>(undefined)
  /** A file of a project opens beside a thread of it, a new one if need be. */
  const openFileIn = (file: string, line?: number, project?: string) => {
    if (!project || (thread?.project === project && !thread.main)) return openFile(file, line)
    fileLater.current = [file, line]; void start(project)
  }
  useEffect(() => { const f = fileLater.current; if (thread && f) { fileLater.current = undefined; openFile(...f) } }, [thread?.id])
  /** Files that a thread names open where the user wants them. */
  const openNamed = (named: string) => {
    if (!thread) return
    const line = Number(FILE.exec(named)?.[1]) || undefined, name = named.replace(/:\d+(?:[-:]\d+)?$/, '')
    const file = name.startsWith(`${thread.workspace}/`) ? name.slice(thread.workspace.length + 1) : name.replace(/^\.\//, ''), where = isRemote ? 'here' : state?.settings.openFiles
    if (where === 'editor') void api.openInEditor(thread.id, file, line).catch(fail)
    else if (where === 'system') void api.openExternally(thread.id, file).catch(fail)
    else openFile(file, line)
  }
  // From the menu of a page in the user's own browser.
  const onPage = useRef((_: { name: string; text: string }) => {})
  onPage.current = (s) => { const put = () => composer.current?.attachText(s.name, s.text); if (thread) put(); else void start('').then(() => setTimeout(put, 300)).catch(fail) }
  const loaded = !!state
  useEffect(() => (loaded ? onShared((s) => onPage.current(s)) : undefined), [loaded])
  const onLinkClick = useRef((_: MouseEvent) => {})
  onLinkClick.current = (e) => {
    const at = e.target as Element, name = at.closest?.<HTMLElement>('.chat:not(.second) [data-file]')?.dataset.file ?? at.closest?.('.chat:not(.second) .assistant .file-name')?.textContent ?? at.closest?.('.chat:not(.second) .assistant a[href]:not([href*=":"], [href^="#"])')?.getAttribute('href')
    if (name) { e.preventDefault(); e.stopPropagation(); return openNamed(decodeURIComponent(name)) }
    const link = at.closest?.<HTMLAnchorElement>('.app a[href^="http"]')
    if (!link || e.defaultPrevented || isRemote || !thread) return
    const outside = (state?.settings.browser[/^https?:\/\/(?:localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(link.href) ? 'localLinks' : 'links'] === 'inside') === (e.ctrlKey || e.metaKey), away = hostName(thread.project), page = new URL(link.href), local = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(page.hostname)
    // A server in the container answers under another port here, if its own is taken.
    if (outside && !(contained && local && !away)) return
    e.preventDefault()
    e.stopPropagation()
    if (outside) return void api.containerUrl(thread.id, link.href).then((url) => window.open(url)).catch(fail)
    // A server that runs there is reached through the connection.
    if (away && local) return void (contained ? api.containerUrl(thread.id, link.href) : Promise.resolve(link.href)).then((url) => { page.href = url; return api.forwardPort(away, Number(page.port) || (page.protocol === 'https:' ? 443 : 80)) }).then((p) => { page.hostname = 'localhost'; page.port = String(p); visit(page.href) }).catch(fail)
    visit(link.href)
  }
  useEffect(() => {
    const listen = (e: MouseEvent) => onLinkClick.current(e)
    document.addEventListener('click', listen, true)
    return () => document.removeEventListener('click', listen, true)
  }, [])

  // What a run made is shown when it ends, if the user watched it and the side panel shows nothing of its own.
  const wasRunning = useRef<string>(undefined), status = thread ? statuses[thread.id]?.status ?? 'idle' : 'idle'
  useEffect(() => {
    if (!thread) return
    if (status !== 'idle') { wasRunning.current = thread.id; return }
    if (wasRunning.current !== thread.id) return
    wasRunning.current = undefined
    const from = thread.messages.findLastIndex((m) => m.role === 'user' && !m.synthetic), since = thread.messages.slice(from)
    const file = madeIn(since.flatMap((m) => m.toolCalls ?? []), (id) => since.find((m) => m.toolCallId === id)).findLast((f) => f.made && DOCUMENT.test(f.path) && !/(^|\/)(README|AGENTS|CHANGELOG|SKILL)\.md$/i.test(f.path))
    if (file && state?.settings.openMade && !isRemote && innerWidth > 1000 && (!panel.open || itemAt(panel)?.kind === 'new' || itemAt(panel)?.kind === 'file')) show('file', file.path)
  }, [status, thread?.id])

  if (!state) return <div className="boot">{trouble ?? 'Starting…'}</div>
  const run = thread ? statuses[thread.id] ?? { status: 'idle' as const } : { status: 'idle' as const }
  // Native page views sit above the DOM, so they must hide while a dialog is open.
  const dialogOpen = settingsOpen || !!sshAsk.length || !!prompting || !!removing || !!palette || scheduled || !!pulls || !!place || films || !!mark || !!viewing || help || shelf || !state.settings.welcomed

  const children = new Map(state.threads.filter((t) => t.parentId === thread?.id && t.parentCall).map((meta) => [meta.parentCall!, { meta, running: (statuses[meta.id]?.status ?? 'idle') !== 'idle' }]))
  // A side chat asks in its own tab while that is open.
  const family = new Set([thread?.id, ...state.threads.filter((t) => t.parentId === thread?.id && !(t.side && panel.open && itemAt(panel)?.of === t.id)).map((t) => t.id)])
  const meta = state.threads.find((t) => t.id === thread?.id)
  const parent = thread?.parentId ? state.threads.find((t) => t.id === thread.parentId) : undefined
  const actions = (thread && state.settings.projects[thread.project]?.actions.filter((a) => a.name && a.command)) || []

  const top = new Map(state.threads.map((t) => [t.id, t.parentId ?? t.id]))
  const gone = (id: string) => { leaveOut([id]); if (id === second) setSecond(undefined); if (current.current === id) current.current = undefined; setThread((t) => (t?.id === id ? undefined : t)) }
  const recent = [...new Set([...state.settings.recentWorkspaces, ...state.threads.filter((t) => !t.loose && !t.parentId && !t.archived).map((t) => t.project)])].filter((w) => !hostName(w) || state.hosts.some((h) => h.status === 'on' && h.name === hostName(w)))
  const places = (
    <>
        {place === 'sites' && <Sites projects={recent.filter((p) => !hostName(p))} onAsk={(folder, text) => { prefill.current = text; void create(folder) }} onShow={(url) => { if (isRemote || !thread) window.open(url); else visit(url) }} onClose={() => setPlace(undefined)} onError={fail} />}
        {place === 'space' && <Pages key={openPage} open={openPage} pages={written} onNotes={state.settings.speechServer.url && !meeting && !talking ? () => { setMeeting(true); setPlace(undefined) } : undefined} onAskAgent={(text) => { prefill.current = text; void create('') }} onClose={() => { setPlace(undefined); setOpenPage(undefined) }} onError={fail} />}
        {place === 'dots' && <Dots dots={dots} threads={state.threads} onOpen={(id) => void openThread(id).catch(fail)} onClose={() => setPlace(undefined)} onError={fail} />}
        {place === 'models' && <Models key={modelsAt ?? ''} at={modelsAt} settings={state.settings} shipped={state.shipped} setup={setup} onUse={(model) => { if (!setup) return void withModel(model); void (async () => { await saveSettings({ defaultModel: model }); if (thread && !thread.messages.length) await api.updateThread(thread.id, { model }); setPlace(undefined) })().catch(fail) }} onSave={saveSettings} onSettings={() => openSettings('models')} onChanged={() => loadModels(state.settings)} onClose={() => setPlace(undefined)} />}
        {place === 'security' && <Security projects={recent} onOpen={(id) => void openThread(id).catch(fail)} onTask={(t) => saveSettings({ tasks: [...state.settings.tasks, t] })} onClose={() => setPlace(undefined)} />}
        {pulls && <Pulls key={JSON.stringify(pulls)} at={pulls === true ? undefined : pulls} threads={state.threads} method={state.settings.git.mergeMethod} projects={[...new Set([...(thread && !thread.loose ? [thread.project] : []), ...state.settings.recentWorkspaces])]} onOpen={(id, draft) => void openThread(id).then(() => { if (draft) setTimeout(() => { composer.current?.insert(draft.text); for (const f of draft.files ?? []) composer.current?.attachText(f.name, f.text) }, 50) }, fail)} onClose={() => setPulls(false)} />}
        {scheduled && <Scheduled settings={state.settings} threads={state.threads} onSave={(tasks) => (isRemote ? api.changeTasks(tasks) : saveSettings({ tasks }))} onOpen={(id) => void openThread(id).catch(fail)} onClose={() => setScheduled(false)} onError={fail} />}
        {shelf && <Library settings={state.settings} onClose={() => setShelf(false)} onError={fail} onOpen={(id, file) => void openThread(id).then(() => { setJump(undefined); setPanel(id, (p) => showItem(p, itemOf('file', file))) }, fail)} />}
    </>
  )
  const doings: Doings = {
    settings: state.settings, projects: recent, current: listed ? undefined : thread?.id, fail, say: setNotice, save: (p) => { noteSettings(state.settings, p); return saveSettings(p) }, removed: gone, start: (p, o) => { narrow(); void start(p, o) }, add: () => setPrompting({}),
    open: (id) => { narrow(); if (id === second) setSecond(undefined); openThread(id).catch(fail) }, beside: setSecond, rename: (id) => setRenaming(id), configure: (p) => { setConfiguring(p); openSettings('projects') }, remove: setRemoving, pull: (project, number) => { leave(); setPulls({ project, number }) },
  }
  const said = notice && <div className="aside"><div><span className="lines">{notice}</span><button className="icon" aria-label="Dismiss" title="Dismiss" onClick={() => setNotice(undefined)}><X /></button></div></div>
  const narrow = () => { if (innerWidth <= 860 && !isRemote) setSidebar(false) }
  const ownPlace = thread && !thread.loose && !isRemote ? state.settings.projects[thread.project] : undefined, inUse = ownPlace?.environments?.find((e) => e.name === ownPlace.environment) ?? ownPlace, contained = inUse?.containerKeeps ? inUse.container : undefined
  const beginning = !!thread && !thread.messages.length && run.status === 'idle' && !thread.parentId
  const other = (host?: string) => setPrompting({ host })
  const addProject = async (p: string, { folders = [], ...choice }: NewProjectChoice) => {
    const had = state.settings.projects[p], all = [...new Set([...had?.folders ?? [], ...folders])]
    if (had || all.length || Object.values(choice).some((v) => v !== undefined)) await saveSettings({ projects: { ...state.settings.projects, [p]: { actions: [], ...had, ...choice, ...(all.length && { folders: all }) } } })
    setPrompting(undefined)
    await start(p)
    // Made at once, so that the first command does not have to wait for it.
    if (choice.container && choice.containerKeeps) api.containerAct(p, 'start').catch(fail)
  }

  const appActions = { onText: (x: string) => composer.current?.insert(x), onContext: (n: string, x: string) => composer.current?.attachText(n, x), aside: panel.items.flatMap((x) => (x.kind === 'app' && x.of ? [x.of] : [])), onAside: (call: string) => { if (thread) setPanel(thread.id, (p) => showItem(p, itemOf('app', call))) } }
  /** On a tablet, where the list stays beside the thread. */
  const listSwitch = <button className="icon list-switch" aria-label="Show or hide the list" title="List" aria-pressed={sidebar} onClick={() => setSidebar(!sidebar)}><PanelLeft /></button>
  return (
    <LookContext value={{ ...lookOf(state.settings, !!finding), statusLine: line!, contained: !!contained }}>
    <div className={`app ${wide && panel.open && thread ? 'wide' : ''} ${isRemote ? 'remote' : ''} ${thread && !listed ? '' : 'none-open'} ${isRemote && !sidebar && thread ? 'list-away' : ''} ${state.settings.layout}`}>
      {!isRemote && <TopBar bare={setup} open={openTabs} threads={state.threads} current={thread?.id} statuses={statuses} waiting={new Set(approvals.map((a) => top.get(a.threadId) ?? a.threadId))}
        back={trail.at > 0} forward={trail.at < trail.ids.length - 1} onBack={() => walk(-1)} onForward={() => walk(1)} onSidebar={() => setSidebar(!sidebar)}
        onSelect={(id) => void openThread(id).catch(fail)} onClose={closeTab} onNew={() => void start()}
        onMove={(id, before) => setOpenTabs((x) => { const rest = x.filter((y) => y !== id); rest.splice(x.indexOf(before) > x.indexOf(id) ? rest.indexOf(before) + 1 : rest.indexOf(before), 0, id); return rest })} />}
      {isRemote && <Away />}
      <div className="body-row" inert={settingsOpen}>
      {(sidebar || isRemote) && !setup && <Sidebar dots={dots} noting={state.settings.history.on} hosts={state.hosts} threads={state.threads} statuses={statuses} approvals={approvals} second={second} doings={doings}
        renaming={renaming} onRenamed={() => setRenaming(undefined)} onSettings={() => openSettings()} onSearch={() => setPalette('all')}
        here={shelf ? 'library' : scheduled ? 'scheduled' : pulls ? 'pulls' : place}
        onGo={(to) => (leave(), { plugins: () => openSettings('plugins'), scheduled: () => setScheduled(true), pulls: () => setPulls(true), help: () => setHelp(true), library: () => setShelf(true), security: () => setPlace('security'), models: () => { setModelsAt(undefined); setPlace('models') }, dots: () => setPlace('dots'), space: () => setPlace('space'), sites: () => setPlace('sites'), keys: () => openSettings('shortcuts'), quick: () => void api.quickChat().catch(fail) })[to]()} />}
      <div className="stage" onPointerDown={narrow}>{!isRemote && places}<div className="stage-row">

      {thread ? (
        <main className={`chat ${beginning ? 'fresh' : ''}`} data-status={run.status}>
          <header>
            {isRemote && listSwitch}
            {isRemote && <button className="icon back" aria-label="Back to the threads" title="Back to the threads" onClick={toList}><ArrowLeft /></button>}
            {parent && <Button onClick={() => void openThread(parent.id).catch(fail)}>‹ Back to {parent.title.slice(0, 30)}</Button>}
            <div className="heading">
              {renaming === 'head' ? <input autoFocus aria-label="Name of this thread" defaultValue={thread.title} onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = ''; e.currentTarget.blur() } }} onBlur={(e) => { setRenaming(undefined); const title = e.target.value.trim(); if (title) patch({ title }); setTimeout(() => { if (document.activeElement === document.body) toBox() }) }} />
                : !beginning && meta && <MenuButton arrow className="title-button" label="Actions for this thread" title={`${thread.title}\n${thread.workspace}`} items={() => threadMenu(meta, { ...doings, rename: () => setRenaming('head') })}><strong translate="no">{thread.title}</strong></MenuButton>}
              {thread.worktree && <span className="tag"><GitBranch />separate copy</span>}{contained && <ContainerTag thread={thread} image={contained} busy={run.status !== 'idle'} onVisit={visit} onError={fail} onTerminal={(outside) => void api.terminalStart(thread.id, undefined, outside).then((t) => show('terminal', t.id), fail)} onSettings={() => doings.configure(thread.project)} />}{thread.temporary && <span className="tag" title={PRIVATE}><HatGlasses />private</span>}{thread.webOnly && <span className="tag" title={limitOf(thread).title}>{limitOf(thread).icon}{thread.noTools ? 'no tools' : 'web only'}</span>}
            </div>
            <div className="tabs">
              {actions.map((a) => <Button key={a.name} icon={actionIcon(a.icon)} className="action" title={a.command} onClick={() => api.terminalStart(thread.id, a.name).then((t) => show('terminal', t.id), fail)}>{a.name}</Button>)}
              {!beginning && <button className={`icon ${summary ? 'pressed' : ''}`} aria-label="Summary" aria-pressed={summary} title={`Changes, steps, files and more${keysOf('overview', own) ? ` (${keysOf('overview', own)})` : ''}`} onClick={() => setSummary(!summary)}><LayoutList /></button>}
              {!panel.open && <button className="icon" aria-label="Show the side panel" title={`Side panel${keysOf('panel', own) ? ` (${keysOf('panel', own)})` : ''}`} onClick={actionOf.panel}><PanelRight /></button>}
            </div>
          </header>
          {finding && <FindInThread version={thread.messages} step={finding} onClose={() => setFinding(undefined)} />}
          {summary && !beginning && <Overview thread={thread} running={run.status !== 'idle'} children={state.threads.filter((t) => t.parentId === thread.id).map((meta) => ({ meta, running: (statuses[meta.id]?.status ?? 'idle') !== 'idle' }))} terminals={terminals[thread.id] ?? []} tasks={state.settings.tasks.filter((t) => t.threadId === thread.id)} onShow={show} onThread={(id) => void openThread(id).catch(fail)} onVisit={visit} />}
          {beginning && <div className="greeting"><Mark /><h1>{thread.temporary ? 'A chat that leaves nothing behind' : thread.noTools ? 'What is on your mind?' : thread.webOnly ? 'What should I look up?' : thread.lasting ? <>What should <span translate="no">{thread.title}</span> do for you?</> : thread.loose ? <>What do you want to know?</> : <>What should we do in <ProjectPicker className="project-name" thread={thread} doings={doings} onOther={other} onMove={(p) => void start(p)}><span translate="no">{projectName(state.settings, thread.project)}</span></ProjectPicker>?</>}</h1>{thread.temporary && <PrivateNote thread={thread} settings={state.settings} />}{noModel && <RunHere settings={state.settings} shipped={state.shipped} onSave={saveSettings} onChoose={(id) => manageModels(id)} />}</div>}
          <Timeline onShowChanges={() => show('changes')} thread={thread} run={run} error={error} subagents={children} actions={appActions} onMark={setMark} onQuote={(q) => composer.current?.quote(q)} onShowPlan={() => show('plan')} onError={fail} onOpenThread={(id) => void openThread(id).catch(fail)} />
          {beginning && !thread.temporary && !thread.webOnly && <Suggestions key={`ideas-${thread.id}`} id={thread.id} onText={(x) => { composer.current?.insert(x) }} onOpen={(id) => void openThread(id).catch(fail)} />}
          <Trust key={thread.project} project={thread.project} check={`${thread.id} ${run.status === 'idle'}`} known={thread.loose || state.settings.trustNew ? 'yes' : state.settings.projects[thread.project]?.trust} onTrust={(trust) => void saveSettings({ projects: { ...state.settings.projects, [thread.project]: { actions: [], ...state.settings.projects[thread.project], trust } } }).catch(fail)} onError={fail} />
          {trouble && !dialogOpen && <Trouble text={trouble} onClose={() => setTrouble(undefined)} />}
          {said}
          {aside?.thread === thread.id && (
            <div className="aside"><div><strong>{aside.question}</strong><Button aria-label="Dismiss" onClick={() => setAside(undefined)}>×</Button></div>{aside.answer ? <Markdown text={aside.answer} /> : <span>Thinking about it…</span>}</div>
          )}
          <Approvals approvals={approvals.filter((a) => family.has(a.threadId))} current={thread.id} onError={fail} />
          {run.status === 'idle' && <Waiting thread={thread} threads={state.threads} onOpen={(id) => void openThread(id).catch(fail)} />}
          {run.status === 'idle' && <Recap thread={thread} />}
          {state.settings.suggestions.followUp && run.status === 'idle' && thread.messages.at(-1)?.role === 'assistant' && <FollowUps key={`next-${thread.messages.at(-1)!.id}`} id={thread.id} onText={(x) => composer.current?.insert(x)} />}
          {beginning && !thread.temporary && !thread.webOnly && <StartStrip thread={thread} doings={doings} hosts={state.hosts} onOther={other} onMove={(p) => void start(p)} />}
          <Composer talk={talking === thread.id ? undefined : () => setTalking(thread.id)} editor={editorFor(thread, state.editors)} voice={!!state.settings.speechServer.url} key={thread.id} handle={composer} onStart={(o) => void start('', o)} thread={thread} run={run} models={models} comments={pending} onClearComments={() => setComments((c) => ({ ...c, [thread.id]: [] }))} onSend={send} onError={fail}
            around={{ threads: state.threads, terminals: terminals[thread.id] ?? [], pages: browsers[thread.id]?.tabs.filter((t) => t.url !== 'about:blank') ?? [], servers: state.settings.mcpServers.map((s) => s.name), settings: state.settings, onSetUp: (tool, panel) => (panel ? show('android') : openSettings(tool)) }}
            keep={thread.persistent ?? state.settings.persistent} onKeep={(persistent) => void api.updateThread(thread.id, { persistent }).catch(fail)} onBackground={() => { void start(thread.loose ? '' : thread.project, {}); setNotice('Sent. The thread works in the background.') }} onSource={openFile}
            onLine={(x) => void saveLine(x).catch(fail)} onLineSettings={() => openSettings('statusline')} onChanges={() => show('changes')} />
        </main>
      ) : (
        <main className="chat empty">
          <h1>What are we working on?</h1>
          <div className="row"><Button icon={<Plus />} kind="primary" onClick={() => void start()}>New thread</Button><MenuButton arrow label="Chat without a project" items={() => newChats((o) => void start('', o))}>Chat without a project</MenuButton></div>
          {trouble && !dialogOpen && <Trouble text={trouble} onClose={() => setTrouble(undefined)} />}
          {said}
        </main>
      )}

      {thread && second && second !== thread.id && (
        <SecondThread editors={state.editors} voice={!!state.settings.speechServer.url} key={second} id={second} run={statuses[second] ?? { status: 'idle' }} threads={state.threads} statuses={statuses} approvals={approvals} models={models}
          onClose={() => setSecond(undefined)} onOpenThread={(id) => void openThread(id).catch(fail)}
          onSwap={() => { const mine = thread.id; void openThread(second).then(() => setSecond(mine), fail) }} />
      )}
      {thread && panel.open && (
        <SidePane actions={appActions} onGoTo={openFile} members={state.threads.filter((t) => t.parentId === thread.id && !t.side).toSorted((a, b) => a.createdAt - b.createdAt).map((meta) => ({ meta, running: (statuses[meta.id]?.status ?? 'idle') !== 'idle' }))} panel={panel} onPanel={change} onShow={(kind, of) => (kind === 'file' && of ? openFile(of) : show(kind, of, true))} keys={(k) => (k === 'new' ? keysOf('newPane', own) : k in SHORTCUTS ? keysOf(k as ShortcutId, own) : '')} jump={jump} sides={state.threads.filter((t) => t.side && t.parentId === thread.id)}
          settings={state.settings} onSettings={(p) => void saveSettings(p).catch(fail)} onQuote={(q) => composer.current?.quote(q)} onQuoteText={quoteFrom} onVisit={visit}
          onMark={setMark} onRecordings={() => setFilms(true)} wide={wide} onWide={setWide} onOpenThread={(id) => void openThread(id).catch(fail)} thread={thread} hidden={dialogOpen} running={run.status !== 'idle'} browser={browsers[thread.id]} desktop={desktops[thread.id]} androidHand={phoneHands[thread.id]}
          terminals={terminals[thread.id] ?? []} onMention={(f) => composer.current?.insert(`@${f} `)} comments={pending} onComments={(c) => setComments((all) => ({ ...all, [thread.id]: c }))} onError={fail}
          side={(id) => <SecondThread side editors={state.editors} voice={!!state.settings.speechServer.url} key={id} id={id} run={statuses[id] ?? { status: 'idle' }} threads={state.threads} statuses={statuses} approvals={approvals} models={models} onClose={() => {}} onSwap={() => {}} onOpenThread={(x) => void openThread(x).catch(fail)} />} />
      )}
      </div>
      {thread && dock?.open && <Dock threadId={thread.id} terminals={terminals[thread.id] ?? []} at={dock.at} onAt={(at) => setDocks((d) => ({ ...d, [thread.id]: { open: true, at } }))} onQuote={quoteFrom} onError={fail} onClose={() => setDocks((d) => ({ ...d, [thread.id]: { ...dock, open: false } }))}
        onSide={() => void saveSettings({ terminals: 'side' }).then(() => setPanel(thread.id, (p) => { const all = terminals[thread.id] ?? [], q = sync(p, 'terminal', all.map((t) => t.id)); return dock.at ? showItem(q, itemOf('terminal', dock.at)) : { ...q, open: all.length > 0 } }), fail)} />}
      </div>
      </div>
      {isRemote && places}
      {usageOpen && <UsageHere settings={state.settings} onClose={() => setUsageOpen(false)} />}
      {hereOpen && <HereSettings line={line!} onClose={() => setHereOpen(false)} onError={fail} />}
      {settingsOpen && (
        <SettingsPage page={settingsPage} onOpen={(id) => { setSettingsOpen(false); void openThread(id).catch(fail) }} onVisit={thread ? (url) => { setSettingsOpen(false); visit(url) } : undefined} state={state} models={models} threadId={thread?.id} project={configuring ?? thread?.project} onClose={() => { setSettingsOpen(false); setConfiguring(undefined) }}
          onReload={() => { setModels({}); loadModels(state.settings) }}
          onSave={async (patch) => {
            await saveSettings(patch)
            if (patch.providers) { setModels({}); loadModels({ ...state.settings, ...patch }) }
          }} />
      )}
      {films && thread && <Recordings threadId={thread.id} onMark={(i) => { setFilms(false); setMark(i) }} onClose={() => setFilms(false)} onError={fail} />}
      {viewing && <Viewer {...viewing} onMark={(i) => { setViewing(undefined); setMark(i) }} onClose={() => setViewing(undefined)} onError={fail} />}
      {mark && <Annotate image={mark} onClose={() => setMark(undefined)} onDone={(image, text) => { composer.current?.attach(image, text); setMark(undefined) }} />}
      {meeting && <MeetingNotes settings={state.settings} onOpen={(id) => { setOpenPage(id); setPlace('space') }} onEnd={() => setMeeting(false)} onError={fail} />}
      {talking && state.settings.speechServer.url && <Talk key="talk" threadId={talking} threads={state.threads} statuses={statuses} approvals={approvals} settings={state.settings} onThread={(id) => { setTalking(id); void openThread(id).catch(fail) }} onEnd={() => setTalking(undefined)} onError={fail} />}
      {moving && thread && <MoveThread thread={thread} hosts={state.hosts} folders={[...new Set([...state.settings.recentWorkspaces, ...state.threads.map((t) => t.project)])]} onClose={() => setMoving(false)}
        onMoved={async (id) => { setMoving(false); await openThread(id); setNotice('The thread goes on here. The earlier one is in the archive.') }} />}
      {sshAsk[0] && <SshAsk key={sshAsk[0].id} {...sshAsk[0]} onDone={() => setSshAsk((x) => x.slice(1))} />}
      {prompting && <NewProject host={prompting.host} hosts={state.hosts.filter((h) => h.status === 'on').map((h) => h.name)} initial={prompting.initial && pathOn(prompting.initial)} settings={state.settings} onDone={addProject} onClose={() => { prefill.current = undefined; setPrompting(undefined) }} />}
      {removing && <RemoveProject project={removing} threads={state.threads} settings={state.settings} onSave={doings.save} onGone={gone} onDone={(said) => { setRemoving(undefined); setNotice(said) }} onClose={() => setRemoving(undefined)} />}
      {palette && <Palette key={palette} first={palette} commands={commands} threads={state.threads.filter((t) => !t.parentId && !t.empty)} placeOf={(t) => (t.loose ? 'Chat' : projectName(state.settings, t.project))} threadId={isRemote ? undefined : thread?.id} recent={panel.items.concat(panel.closed.toReversed()).filter((x) => x.kind === 'file').map((x) => x.of!)}
        projects={isRemote ? [] : state.settings.recentWorkspaces.filter((p) => !hostName(p))} nameOf={(p) => projectName(state.settings, p)} onThread={(id) => void openThread(id).catch(fail)} onFile={openFileIn} onClose={() => setPalette(undefined)} />}
      {help && <Help onClose={() => setHelp(false)} onKeys={() => { setHelp(false); openSettings('shortcuts') }} onError={fail} />}
      {setup && <Welcome away={settingsOpen || place === 'models'} settings={state.settings} models={models} extensions={state.extensions} shipped={state.shipped} onSave={saveSettings} onReload={() => void api.getState().then((s) => loadModels(s.settings), fail)} onError={fail}
        onFolder={(text) => { prefill.current = text; if (text) setPrompting({}); else openFolder() }} onChat={(text) => { prefill.current = text; void start('') }} />}
      {party > 0 && <Confetti key={party} onDone={() => setParty(0)} />}
      {trouble && dialogOpen && <Trouble over text={trouble} onClose={() => setTrouble(undefined)} />}
      <div className="spoken" role="status">{spoken}</div>
    </div>
    </LookContext>
  )
}
