import { AppWindow, Monitor, FileDiff, FileText, FolderOpen, Globe, ListChecks, Megaphone, Maximize2, MessageCircle, Minimize2, PanelRightClose, Pin, PinOff, Plus, SlidersHorizontal, Search, Smartphone, SquareTerminal, X, Puzzle } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { AndroidHand } from '../../shared/android'
import type { BrowserState, DesktopView, ImageData, Settings, TerminalInfo, Thread, ThreadMeta } from '../../shared/types'
import { addressOf } from './address'
import { Android } from './Android'
import { api, isRemote } from './api'
import { inEditor } from './editorBridge'
import { Browser } from './Browser'
import { Files } from './Files'
import { Menu, MenuButton, type MenuEntry, useCovered } from './Menu'
import { folderName } from './places'
import { type PaneItem, type PaneKey, type PaneKind, type Panel, close, itemAt, itemOf, move, pin, reopen, select, show, step } from './panel'
import { PlanPane } from './PlanPane'
import { Board } from './Board'
import { Button } from './Button'
import { Empty } from './Empty'
import { type AppActions, McpApp } from './McpApp'
import { TerminalPane } from './TerminalPane'
import { FarBrowser } from './FarBrowser'
import { Review, type ReviewComment } from './Review'

export const KINDS: Record<PaneKind, string> = { new: 'New tab', side: 'Side chat', terminal: 'Terminal', files: 'Files', file: 'File', changes: 'Changes', browser: 'Browser', plan: 'Plan', board: 'Board', app: 'View', desktop: 'Desktop', android: 'Android' }
export const ICONS: Record<PaneKind, ReactNode> = { new: <Plus />, side: <MessageCircle />, terminal: <SquareTerminal />, files: <FolderOpen />, file: <FileText />, changes: <FileDiff />, browser: <Globe />, plan: <ListChecks />, board: <Megaphone />, app: <Puzzle />, desktop: <Monitor />, android: <Smartphone /> }
/** Hidden in the simple layout. */
export const codeOnly = (t: string) => (t === 'changes' || t === 'terminal' ? 'code-only' : '')

interface Props {
  panel: Panel; onPanel(change: (p: Panel) => Panel): void; /** Shows a kind of thing, making one where needed. */ onShow(kind: PaneKind, of?: string): void; onGoTo(file: string, line: number): void
  thread: Thread; hidden: boolean; running: boolean; browser?: BrowserState; desktop?: DesktopView; androidHand?: AndroidHand; keys(kind: PaneKind): string
  /** Where to go in a file. */ jump?: { file: string; line: number }; sides: ThreadMeta[]; members: { meta: ThreadMeta; running: boolean }[]
  comments: ReviewComment[]; onComments(c: ReviewComment[]): void; terminals: TerminalInfo[]; onMention(f: string): void
  onError(e: unknown): void; onOpenThread(id: string): void; onVisit(url: string): void
  onQuoteText(name: string, text: string, source?: boolean): void; onMark(image: ImageData): void; onRecordings(): void; onQuote(text: string): void; side(id: string): ReactNode
  /** In a window of its own. */ alone?: boolean
  settings: Settings; onSettings(p: Partial<Settings>): void; wide: boolean; onWide(on: boolean): void; actions: AppActions
}

export function SidePane({ alone, actions, jump, sides, members, panel: all, onPanel, onShow, onGoTo, keys, onQuoteText, onVisit, side, onOpenThread, settings, onSettings, onQuote, onMark, onRecordings, wide, onWide, thread, hidden, running, browser, desktop, androidHand, comments, onComments, terminals, onMention, onError }: Props) {
  const [width, setWidth] = useState(() => Math.max(420, Math.round(window.innerWidth * 0.46)))
  const [menu, setMenu] = useState<{ x: number; y: number; item: PaneItem }>()
  const pane = useRef<HTMLElement>(null), strip = useRef<HTMLDivElement>(null), dragged = useRef<string>(undefined)
  const covered = useCovered(() => pane.current?.getBoundingClientRect())
  // A side chat can be deleted elsewhere.
  const panel = useMemo(() => ({ ...all, items: all.items.filter((x) => x.kind !== 'side' || sides.some((t) => t.id === x.of)) }), [all, sides])
  const now = itemAt(panel)
  useEffect(() => { strip.current?.querySelector('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }) }, [panel.at, panel.items.length])
  const viewOf = (id?: string) => { const app = thread.messages.find((m) => m.toolCallId === id)?.app, call = thread.messages.flatMap((m) => m.toolCalls ?? []).find((c) => c.id === id); return app && call && { app, call } }
  const page = (x: PaneItem) => browser?.tabs.find((t) => String(t.id) === x.of), shell = (x: PaneItem) => terminals.find((t) => t.id === x.of)
  const nameOf = (x: PaneItem) => ({ browser: page(x)?.title || page(x)?.url.replace(/^about:blank$/, '') || (x.of ? 'New page' : KINDS.browser), terminal: shell(x)?.name ?? KINDS.terminal, file: folderName(x.of ?? ''), app: viewOf(x.of)?.app.tool } as Partial<Record<PaneKind, string>>)[x.kind] ?? KINDS[x.kind]
  const goTo = (x: PaneItem) => { if (x.id !== panel.low) onPanel((p) => select(p, x.id)); if (x.kind === 'browser' && x.of && Number(x.of) !== browser?.active) void api.browserTabs(thread.id, { select: Number(x.of) }).catch(onError) }
  const shut = (x: PaneItem) => {
    if (x.kind === 'terminal' && x.of) void api.terminalClose(x.of).catch(onError)
    if (x.kind === 'browser' && x.of) void api.browserTabs(thread.id, { close: Number(x.of) }).catch(onError)
    // One in which nothing was asked would only be in the way later.
    if (x.kind === 'side' && sides.find((t) => t.id === x.of)?.empty) void api.deleteThread(x.of!).catch(onError)
    onPanel((p) => close(p, x.id))
  }
  const shutOthers = (x: PaneItem) => { goTo(x); for (const y of panel.items) if (y.id !== x.id && !y.pin) shut(y) }
  const onKey = useRef((_: PaneKey) => {})
  onKey.current = (what) => {
    if (what === 'close') { if (now) shut(now) }
    else if (what === 'others') { if (now) shutOthers(now) }
    else if (what === 'reopen') onPanel(reopen)
    else { const to = typeof what === 'number' ? panel.items[what - 1] : itemAt(step(panel, what === 'next' ? 1 : -1)); if (to) goTo(to) }
    // The next key is meant for the panel too, whatever had the keyboard here is gone.
    setTimeout(() => { if (!pane.current?.contains(document.activeElement)) strip.current?.querySelector<HTMLElement>('.on [role=tab]')?.focus() })
  }
  useEffect(() => { const hear = (e: Event) => onKey.current((e as CustomEvent<PaneKey>).detail); window.addEventListener('pane-key', hear); return () => window.removeEventListener('pane-key', hear) }, [])
  const low = panel.items.find((x) => x.id === panel.low && x !== now && !(x.kind === 'browser' && now?.kind === 'browser'))
  const part = (x: PaneItem, beside: boolean) => onPanel((p) => { const rest = p.items.filter((y) => y.id !== x.id); return rest.length ? { ...p, low: x.id, beside, at: p.at === x.id ? rest.at(-1)!.id : p.at } : { ...p, items: [itemOf('new'), x], at: undefined, low: x.id, beside } })
  const view = (x: PaneItem): ReactNode => (<>
    {x.kind === 'new' && <NewTab thread={thread} settings={settings} keys={keys} onShow={onShow} onVisit={onVisit} onError={onError} />}
    {x.kind === 'browser' && isRemote && <FarBrowser key={thread.id} thread={thread} state={browser} search={settings.browser.search} may={settings.remoteControl.may.includes('browser')} onError={onError} />}
    {x.kind === 'browser' && !isRemote && !alone && browser?.apart && <Empty icon={<AppWindow />} title="These pages are in a window of their own"><Button onClick={() => void api.popOutPane(thread.id, 'browser')}>Show it</Button></Empty>}
    {x.kind === 'browser' && !isRemote && (alone || !browser?.apart) && <Browser alone={alone} key={thread.id} settings={settings} onSettings={onSettings} onQuote={onQuote} thread={thread} hidden={hidden || covered} running={running} state={browser} onMark={onMark} onRecordings={onRecordings} onComment={(c) => onComments([...comments, c])} onError={onError} />}
    {x.kind === 'changes' && <Review key={thread.id} git={settings.git} onOpenThread={onOpenThread} thread={thread} onFile={(f) => onShow('file', f)} running={running} comments={comments} onComments={onComments} onError={onError} />}
    {x.kind === 'files' && <Files usual={settings.projects[thread.project]?.editor ?? settings.editor} onEditor={(editor) => onSettings({ projects: { ...settings.projects, [thread.project]: { actions: [], ...settings.projects[thread.project], editor } } })} key={thread.id} onQuote={(n, t) => onQuoteText(n, t, true)} onComment={(c) => onComments([...comments, c])} thread={thread} onFile={(f, line) => (line ? onGoTo(f, line) : onShow('file', f))} onChanges={() => onShow('changes')} onMention={onMention} onError={onError} />}
    {x.kind === 'file' && <Files usual={settings.projects[thread.project]?.editor ?? settings.editor} onEditor={(editor) => onSettings({ projects: { ...settings.projects, [thread.project]: { actions: [], ...settings.projects[thread.project], editor } } })} onQuote={(n, t) => onQuoteText(n, t, true)} onComment={(c) => onComments([...comments, c])} thread={thread} file={x.of} line={jump?.file === x.of ? jump?.line : undefined} onFile={(f, line) => (line ? onGoTo(f, line) : onShow('file', f))} onChanges={() => onShow('changes')} onMention={onMention} onError={onError} />}
    {x.kind === 'terminal' && shell(x) && <TerminalPane info={shell(x)!} onQuote={onQuoteText} onError={onError} />}
    {x.kind === 'plan' && <PlanPane key={thread.id} thread={thread} running={running} comments={comments} onComments={onComments} onError={onError} />}
    {x.kind === 'side' && side(x.of!)}
    {x.kind === 'app' && (() => { const v = viewOf(x.of); return v ? <McpApp key={x.of} threadId={thread.id} call={v.call} app={v.app} actions={actions} beside /> : <p className="hint">This view is gone.</p> })()}
    {x.kind === 'desktop' && <Watch id={thread.id} view={desktop} running={running} onError={onError} />}
    {x.kind === 'android' && <Android hand={androidHand} settings={settings.android} microphone={settings.voice.microphone} onSettings={(p) => onSettings({ android: { ...settings.android, ...p } })} onTerminal={() => void api.androidTerminal(thread.id).then((t) => onShow('terminal', t.id), onError)} onMark={onMark} onError={onError} />}
    {x.kind === 'board' && <Board key={thread.id} thread={thread} members={members} onThread={onOpenThread} onError={onError} />}
  </>)
  const choices = (x: PaneItem): MenuEntry[] => [
    x.id !== panel.low && { label: 'Show below the others', off: panel.items.length < 2 && x.kind === 'new', run: () => part(x, false) },
    x.id !== panel.low && { label: 'Show beside the others', off: panel.items.length < 2 && x.kind === 'new', run: () => part(x, true) },
    x.id === panel.low && { label: 'Show in one part again', run: () => onPanel((p) => ({ ...p, low: undefined })) },
    '-',
    { label: x.pin ? 'Unpin' : 'Pin', icon: x.pin ? <PinOff /> : <Pin />, run: () => onPanel((p) => pin(p, x.id)) },
    { label: 'Close', run: () => shut(x) },
    { label: 'Close the others', off: panel.items.every((y) => y.id === x.id || y.pin), run: () => shutOthers(x) },
    { label: 'Close those on the right', off: panel.items.at(-1)?.id === x.id, run: () => { for (const y of panel.items.slice(panel.items.indexOf(x) + 1)) shut(y) } },
    '-',
    { label: 'Reopen the last one closed', off: !panel.closed.length, run: () => onPanel(reopen) },
    // The two windows would talk through what the browser writes to disk.
    !alone && !isRemote && !inEditor && !thread.temporary && x.kind !== 'new' && { label: 'In a window of its own', icon: <AppWindow />, run: () => void api.popOutPane(thread.id, x.kind, x.of).then(() => { if (!['browser', 'terminal', 'android', 'desktop'].includes(x.kind)) onPanel((p) => close(p, x.id)) }, onError) },
    x.kind === 'side' && { label: 'Go on as a thread of its own', run: () => void api.fork(x.of!).then((t) => onOpenThread(t.id)).catch(onError) },
  ]
  return (
    <aside ref={pane} className={`pane ${wide ? 'wide' : ''}`} aria-label="Side panel" style={wide ? undefined : { width }}>
      <div className="strip">
        <div className="pane-tabs" role="tablist" aria-label="Side panel" ref={strip} onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY }}>{panel.items.map((x) => (
          <span key={x.id} className={x.id === panel.at || x === low ? 'on' : ''} draggable onDragStart={() => { dragged.current = x.id }} onDragOver={(e) => e.preventDefault()} onDrop={() => { if (dragged.current) onPanel((p) => move(p, dragged.current!, x.id)) }}
            onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) shut(x) }} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, item: x }) }}>
            <button role="tab" aria-selected={x.id === panel.at} title={x.kind === 'browser' ? page(x)?.url : x.kind === 'file' ? x.of : shell(x)?.command ?? nameOf(x)} onClick={() => goTo(x)}>
              {x.kind === 'terminal' && shell(x) && (shell(x)!.exitCode === undefined ? shell(x)!.agent : shell(x)!.exitCode) ? <i className={`dot ${shell(x)!.exitCode ? 'waiting' : 'live'}`} /> : x.pin ? <Pin /> : ICONS[x.kind]}<span translate={x.kind === 'browser' || x.kind === 'terminal' || x.kind === 'file' ? 'no' : undefined}>{nameOf(x)}</span></button>
            <button className="icon" aria-label={`Close tab ${nameOf(x)}`} title={x.kind === 'terminal' && shell(x)?.exitCode === undefined ? 'Close, and end what runs in it' : 'Close'} onClick={() => shut(x)}><X /></button>
          </span>
        ))}</div>
        <button className="icon" aria-label="New tab" title={`New tab${keys('new') ? ` (${keys('new')})` : ''}`} onClick={() => onPanel((p) => show(p, itemOf('new')))}><Plus /></button>
        <span className="grow" />
        {!alone && <><button className="icon" aria-label={wide ? 'Make narrow' : 'Make wide'} title={wide ? 'Show the thread again' : 'Use the whole window'} onClick={() => onWide(!wide)}>{wide ? <Minimize2 /> : <Maximize2 />}</button>
        <button className="icon" aria-label="Hide the side panel" title="Hide the side panel" onClick={() => { onPanel((p) => ({ ...p, open: false })); onWide(false) }}><PanelRightClose /></button></>}
      </div>
      <div className="grip" onPointerDown={(e) => {
        const grip = e.currentTarget
        grip.setPointerCapture(e.pointerId)
        grip.onpointermove = (m) => setWidth(Math.min(window.innerWidth - 620, Math.max(360, window.innerWidth - m.clientX)))
        grip.onpointerup = () => { grip.onpointermove = null }
      }} />
      {/* Files stay in place while another tab is shown, because they can hold unsaved text. */}
      <div className={`parts ${low ? (panel.beside ? 'beside' : 'below') : ''}`}>
        {!now && <div className="pane-body"><NewTab thread={thread} settings={settings} keys={keys} onShow={onShow} onVisit={onVisit} onError={onError} /></div>}
        {panel.items.filter((x) => x.kind === 'file' || x.kind === 'app' || x === now || x === low).map((x) => <div key={x.kind === 'browser' ? 'browser' : x.id} className="pane-body" style={{ order: x === low ? 1 : 0 }} hidden={x !== now && x !== low}>
          {x === low && <div className="part-head">{ICONS[x.kind]}<span className="grow">{nameOf(x)}</span><button className="icon" aria-label="Show in one part again" title="Show in one part again" onClick={() => onPanel((p) => ({ ...p, low: undefined }))}><X /></button></div>}{view(x)}</div>)}
      </div>
      {menu && <Menu at={menu} label="This tab" items={choices(menu.item)} onClose={() => setMenu(undefined)} />}
    </aside>
  )
}

/** What the agent sees of the desktop, with the means to stop its hand. */
function Watch({ id, view, running, onError }: { id: string; view?: DesktopView; running: boolean; onError(e: unknown): void }) {
  return <div className="watch">
    <div className="bar"><span className="grow" translate="no">{view?.note || 'The whole screen'}</span>
      {running && !view?.held && <Button onClick={() => api.desktopTake(id, true).catch(onError)}>Take over</Button>}{running && <Button onClick={() => api.stop(id).catch(onError)}>Stop</Button>}</div>
    {view?.held && <div className="notice"><span>You have the desktop. The agent waits.</span><Button kind="primary" onClick={() => api.desktopTake(id, false).catch(onError)}>Hand back</Button></div>}
    {view?.image ? <figure><img alt="What the agent saw last" src={`data:${view.image.mime};base64,${view.image.base64}`} />{view.at && <i style={{ left: `${view.at.x * 100}%`, top: `${view.at.y * 100}%` }} />}</figure> : <p className="hint">Here you see what the agent sees of the desktop while it works there.</p>}
  </div>
}

/** A field that finds files and opens pages, and what else can be shown. */
function NewTab({ thread, settings, keys, onShow, onVisit, onError }: { thread: Thread; settings: Settings; keys(kind: PaneKind): string; onShow(kind: PaneKind, of?: string): void; onVisit(url: string): void; onError(e: unknown): void }) {
  const [query, setQuery] = useState(''), [files, setFiles] = useState<string[]>([]), [index, setIndex] = useState(0)
  const words = query.trim(), url = words ? addressOf(words, settings.browser.search) : ''
  // "notes.md" could be either, so a file of that name goes first.
  const address = !!words && url === words, sure = /:\/\/|:\d|^localhost\b/.test(words)
  useEffect(() => {
    if (!words) return setFiles([])
    let live = true
    const timer = setTimeout(() => api.findFiles(thread.id, words).then((f) => { if (live) { setFiles(f); setIndex(0) } }, onError), 80)
    return () => { live = false; clearTimeout(timer) }
  }, [words, thread.id])
  const rows = [
    ...(sure && address && !isRemote ? [{ key: 'url', icon: <Globe />, text: words, note: 'Open this page', run: () => onVisit(url) }] : []),
    ...files.map((f) => ({ key: f, icon: <FileText />, text: folderName(f), note: f.slice(0, -folderName(f).length), run: () => onShow('file', f) })),
    ...(words && !(sure && address) && url && !isRemote ? [{ key: 'web', icon: address ? <Globe /> : <Search />, text: words, note: address ? 'Open this page' : 'Search the web', run: () => onVisit(url) }] : []),
  ]
  const may = settings.remoteControl.may
  const cards = (['side', 'terminal', 'files', 'changes', 'browser'] as const).filter((k) => !isRemote || (k !== 'terminal' && k !== 'browser') || may.includes(k === 'terminal' ? 'terminals' : 'browser'))
  // The cards the user wants to see; those of the thread itself always are.
  const every = [...cards, ...(settings.computerUse ? ['desktop' as const] : []), ...(isRemote || inEditor ? [] : ['android' as const])]
  const [away, setAway] = useState<PaneKind[]>(() => { try { return JSON.parse(localStorage.getItem('cards-away') ?? '[]') } catch { return [] } })
  const turn = (k: PaneKind) => { const n = away.includes(k) ? away.filter((x) => x !== k) : [...away, k]; localStorage.setItem('cards-away', JSON.stringify(n)); setAway(n) }
  return (
    <div className="new-tab">
      <label className="find-any"><Search /><input autoFocus={!isRemote} aria-label="Search files or enter a URL" placeholder="Search files or enter a URL" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]
        if (by && rows.length) { e.preventDefault(); setIndex((index + by + rows.length) % rows.length) }
        if (e.key === 'Enter') { e.preventDefault(); rows[index]?.run() }
      }} /></label>
      {words ? <div className="found" role="listbox" aria-label="Found">{rows.map((r, i) => <button key={r.key} role="option" aria-selected={i === index} className={i === index ? 'on' : ''} onPointerEnter={() => setIndex(i)} onClick={r.run}>{r.icon}<span translate="no">{r.text}</span><small>{r.note}</small></button>)}</div> : <>
        <h2>Open <MenuButton icon={<SlidersHorizontal />} className="icon" label="What to offer here" title="What to offer here" items={() => every.map((k) => ({ label: KINDS[k], icon: ICONS[k], on: !away.includes(k), run: () => turn(k) }))} /></h2>
        <div className="cards">{[...every.filter((k) => !away.includes(k)), ...(thread.planDoc || thread.plan.length ? ['plan' as const] : []), ...(thread.board?.length ? ['board' as const] : [])].map((k) => <Button icon={ICONS[k]} key={k} className={codeOnly(k)} title={keys(k) || undefined} onClick={() => onShow(k)}>{KINDS[k]}</Button>)}</div>
      </>}
    </div>
  )
}
