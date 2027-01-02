import { ArrowLeft, ArrowRight, Ellipsis, Globe, KeyRound, Lock, LockOpen, Pencil, RotateCw, Star, TriangleAlert, Volume2, VolumeX, X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Bookmark, BrowserDownload, BrowserExtension, BrowserState, BrowserVisit, ChromeTab, Contact, ImageData, PageAction, PageDialog, PageInfo, PageView, Settings, SiteRight, SiteRule, Thread } from '../../shared/types'
import { addressOf } from './address'
import { OverPage } from './OverPage'
import { api, bridge, isRemote } from './api'
import { paneKey } from './panel'
import { Button } from './Button'
import { CommentForm } from './PlanPane'
import type { ReviewComment } from './Review'

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
export const RULES: Record<SiteRule, string> = { ask: 'Ask', allow: 'Allow', block: 'Block' }

const STYLES = { color: 'Text colour', 'background-color': 'Background', 'font-size': 'Text size', 'font-weight': 'Weight', padding: 'Padding', margin: 'Margin', 'border-radius': 'Corners' } as const
/** What pages may use, and what the choices mean. */
export const RIGHTS: Record<SiteRight, { name: string; note?: string; rules: Partial<Record<SiteRule, string>> }> = {
  camera: { name: 'Camera', rules: RULES }, microphone: { name: 'Microphone', rules: RULES }, location: { name: 'Location', rules: RULES }, notifications: { name: 'Notifications', rules: RULES },
  clipboard: { name: 'Read what was copied', rules: RULES }, popups: { name: 'Pop-ups', rules: { ask: 'After a click', allow: 'Allow', block: 'Block' } }, scripts: { name: 'Scripts', note: 'Most pages need them', rules: { allow: 'Allow', block: 'Block' } }, sound: { name: 'Sound', rules: { allow: 'Allow', block: 'Mute' } },
}
type Panel = 'menu' | 'site' | 'logins' | 'find' | 'chrome' | 'contacts' | 'view' | 'check'
type Picked = { url: string; path: string; text: string; marked?: boolean; image?: ImageData; area?: boolean }

export function Browser({ alone, thread, hidden, running, state, settings, onSettings, onMark, onRecordings, onComment, onQuote, onError }: {
  /** In a window of its own. */ alone?: boolean
  thread: Thread; hidden: boolean; running: boolean; state?: BrowserState; settings: Settings; onSettings(p: Partial<Settings>): void
  onComment(c: ReviewComment): void; onQuote(text: string): void; onError(e: unknown): void; onMark(image: ImageData): void; onRecordings(): void
}) {
  const [panel, setPanel] = useState<Panel>()
  const [view, setView] = useState<'history' | 'downloads' | 'bookmarks'>()
  const [marks, setMarks] = useState<Bookmark[]>([]), [contacts, setContacts] = useState<Contact[]>([]), [faults, setFaults] = useState<string[]>()
  useEffect(() => { api.browserBookmarks().then(setMarks, () => {}) }, [thread.id])
  const [chrome, setChrome] = useState<ChromeTab[]>()
  const [info, setInfo] = useState<PageInfo>()
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<Picked>()
  const [draft, setDraft] = useState<string>()
  const [typing, setTyping] = useState(false)
  const [guesses, setGuesses] = useState<BrowserVisit[]>([])
  const [at, setAt] = useState(-1)
  const slot = useRef<HTMLDivElement>(null), address = useRef<HTMLInputElement>(null), finder = useRef<HTMLInputElement>(null), fresh = useRef(false)
  const tab = state?.tabs.find((t) => t.id === state.active)
  const url = tab?.url === 'about:blank' ? '' : tab?.url ?? ''
  // The view for menus above the pages belongs to the main window, so here the page makes room for them.
  const covered = alone && (!!draft?.trim() || ['menu', 'site', 'logins', 'contacts', 'chrome'].includes(panel ?? ''))
  const away = covered || (!alone && !!state?.apart) || hidden || !!view || !!tab?.error || (!url && !tab?.loading)
  const over = !!draft?.trim() || ['menu', 'site', 'logins', 'contacts', 'chrome'].includes(panel ?? '')
  // The page is a native view that floats above the DOM; keep it glued to this element.
  useLayoutEffect(() => {
    if (away) { void api.browserPlace(thread.id); return }
    const place = () => {
      const r = slot.current!.getBoundingClientRect()
      void api.browserPlace(thread.id, { x: r.x, y: r.y, width: r.width, height: r.height })
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(slot.current!)
    window.addEventListener('resize', place)
    return () => { watch.disconnect(); window.removeEventListener('resize', place); void api.browserPlace(thread.id) }
  }, [thread.id, away])

  const nav = (action: Parameters<typeof api.browserNavigate>[1]) => { setView(undefined); return api.browserNavigate(thread.id, action).catch(onError) }
  const tabs = (action: Parameters<typeof api.browserTabs>[1]) => { setView(undefined); return api.browserTabs(thread.id, action).catch(onError) }
  const page = (action: PageAction) => api.browserPage(thread.id, action).catch(onError)
  const look = () => { if (url) api.browserInfo(thread.id).then(setInfo, () => setInfo(undefined)); else setInfo(undefined) }
  useEffect(look, [thread.id, state?.active, url, tab?.tools, state?.save])
  const show = (p: Panel) => { setPanel((x) => (x === p ? undefined : p)); if (p === 'site' || p === 'menu') look(); if (p === 'find') setTimeout(() => finder.current?.select(), 0) }

  const [addons, setAddons] = useState<BrowserExtension[]>([])
  useEffect(() => { if (panel === 'menu' && settings.browser.extensions.length && !isRemote) api.browserExtensions().then((l) => setAddons(l.filter((x) => x.on && x.popup)), () => {}) }, [panel, settings.browser.extensions])
  const starred = marks.some((m) => m.url === url)
  const star = () => { if (url) api.changeBookmarks({ toggle: url, title: tab?.title ?? '' }).then(setMarks, onError) }
  const pick = async (again = false) => {
    if (picking && !again) return void api.browserPick(thread.id, false).catch(onError)
    setPicking(true)
    setPicked(await api.browserPick(thread.id, true).catch((e) => { onError(e); return undefined }))
    setPicking(false)
  }
  const keys: Record<string, () => void> = {
    F: () => { setPanel('find'); setTimeout(() => finder.current?.select(), 0) }, L: () => address.current?.focus(), T: () => { void tabs('new'); address.current?.focus() }, W: () => { if (tab) void tabs({ close: tab.id }) },
    D: star, P: () => void page('print'), 'Shift+T': () => void tabs('reopen'), Tab: () => paneKey('next'), 'Shift+Tab': () => paneKey('previous'), ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, () => paneKey(n)])), R: () => void nav('reload'), 'Shift+R': () => void page('hardReload'), '+': () => void page('zoomIn'), '=': () => void page('zoomIn'), 'Shift++': () => void page('zoomIn'), '-': () => void page('zoomOut'), 0: () => void page('zoomReset'), 'Shift+C': () => void page('copyUrl'),
  }
  const onKey = useRef(keys)
  onKey.current = keys
  const quote = useRef(onQuote)
  quote.current = onQuote
  useEffect(() => bridge.onEvent((e) => {
    if (!('threadId' in e) || e.threadId !== thread.id) return
    if (e.type === 'browser-key') onKey.current[e.key]?.()
    else if (e.type === 'browser-selection') {
      if (e.action === 'quote') quote.current(`${e.text}\n(${e.url})`)
      else setPicked({ url: e.url, path: 'marked text', text: e.text, marked: true })
    }
  }), [thread.id])
  const keyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const run = keys[`${e.shiftKey ? 'Shift+' : ''}${e.key.length === 1 ? e.key.toUpperCase() : e.key}`]
    if (run) { e.preventDefault(); e.stopPropagation(); run() }
  }

  const type = (text: string) => {
    setDraft(text)
    setAt(-1)
    if (text.trim()) api.browserHistory(text, 6).then((l) => { const w = text.toLowerCase(), own = marks.filter((m) => `${m.url} ${m.title}`.toLowerCase().includes(w)).slice(0, 3); setGuesses([...own, ...l.filter((g) => !own.some((m) => m.url === g.url))].slice(0, 7)) }, () => setGuesses([])); else setGuesses([])
  }
  const go = (to = at >= 0 ? guesses[at]?.url ?? draft : draft) => { if (to?.trim()) void nav({ url: addressOf(to, settings.browser.search), focus: true }); setDraft(undefined); setGuesses([]); address.current?.blur() }
  const host = info?.host.replace(/:\d+$/, '') ?? '', given = settings.browser.siteRights.find((s) => s.host === host)
  const rightNow = (k: SiteRight) => given?.[k] ?? (k === 'camera' || k === 'microphone' ? settings.browser[k] : settings.browser.rights[k])
  const right = (k: SiteRight, r: SiteRule) => { onSettings({ browser: { ...settings.browser, siteRights: [...settings.browser.siteRights.filter((s) => s !== given), { ...given, host, [k]: r }] } }); if (k === 'scripts' || k === 'sound') setTimeout(() => void nav('reload'), 300) }
  const rule = (r: SiteRule) => {
    const { sites } = settings.siteRules, old = sites.find((x) => x.host === host)
    onSettings({ siteRules: { ...settings.siteRules, sites: [...sites.filter((x) => x !== old), { ...old, host, browse: r }] } })
  }

  return (
    <div className="browser" onKeyDown={keyDown}>
      <form className="bar" onSubmit={(e) => { e.preventDefault(); go() }}>
        <button type="button" title="Back" disabled={!tab?.canGoBack} className="icon" onClick={() => nav('back')}><ArrowLeft /></button>
        <button type="button" title="Forward" disabled={!tab?.canGoForward} className="icon" onClick={() => nav('forward')}><ArrowRight /></button>
        <button type="button" title="Reload" className="icon" onClick={() => nav('reload')}><RotateCw /></button>
        <span className="address">
          <button type="button" className="icon" disabled={!url} data-panel aria-label="About this page" title="About this page" onClick={() => show('site')}>{!url ? <Globe /> : /^https:/.test(url) ? <Lock /> : <LockOpen />}</button>
          <input ref={address} aria-label="Address" value={draft ?? (typing || settings.browser.fullUrl ? url : shortAddress(url))} placeholder="Search or enter an address" onFocus={(e) => { flushSync(() => setTyping(true)); e.target.select(); fresh.current = true }} onMouseUp={(e) => { const f = e.currentTarget; if (fresh.current && f.selectionStart === f.selectionEnd) f.select(); fresh.current = false }} onChange={(e) => type(e.target.value)} onBlur={() => { setTyping(false); /* A press on a guess takes the focus to the view it is in. */ if (document.hasFocus()) { setDraft(undefined); setGuesses([]) } }} onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((x) => Math.max(-1, Math.min(guesses.length - 1, x + (e.key === 'ArrowDown' ? 1 : -1)))) }
            if (e.key === 'Escape') { setDraft(undefined); setGuesses([]) }
          }} />
          {!!info?.logins.length && <button type="button" className="icon" data-panel aria-label="Fill in a saved password" title="Fill in a saved password" onClick={() => show('logins')}><KeyRound /></button>}
          {(tab?.audible || tab?.muted) && <button type="button" className="icon" aria-label={tab.muted ? 'Sound on' : 'Mute'} title={tab.muted ? 'Sound on' : 'Mute'} onClick={() => page('mute')}>{tab.muted ? <VolumeX /> : <Volume2 />}</button>}
          {url && <button type="button" className={`icon ${starred ? 'starred' : ''}`} aria-pressed={starred} aria-label="Bookmark" title={starred ? 'Remove the bookmark (Ctrl+D)' : 'Bookmark this page (Ctrl+D)'} onClick={star}><Star /></button>}
        </span>
        {url && <Button type="button" title="Point at something in the page, or draw a box around it, and tell the agent about it" className={picking ? 'on' : ''} onClick={() => pick()}>{picking ? 'Cancel' : 'Comment'}</Button>}
        {url && <Button type="button" title="Draw on a picture of the page and tell the agent about it" onClick={() => api.browserShot(thread.id).then(onMark, onError)}>Mark</Button>}
        {running && !state?.held && url && <Button type="button" title="The agent waits until you hand the browser back" onClick={() => tabs('take')}>Take over</Button>}
        <button type="button" className="icon" data-panel aria-label="More" title="More" onClick={() => show('menu')}><Ellipsis /></button>
      </form>
      <OverPage on={over} above={!away && !tab?.external} focus={!draft?.trim()} onClose={() => { setPanel(undefined); setDraft(undefined); setGuesses([]) }}>
        {!!draft?.trim() && <div className="guesses" onMouseDown={(e) => e.preventDefault()}>
          {guesses.map((g, i) => <button key={g.url} className={i === at ? 'on' : ''} onClick={() => go(g.url)}><span>{g.title || g.url}</span><small>{g.url}</small></button>)}
          {addressOf(draft, settings.browser.search) !== draft.trim() && <button onClick={() => go(draft)}><span>Search for "{draft.trim()}"</span><small>{URL.canParse(settings.browser.search) && new URL(settings.browser.search).host}</small></button>}
        </div>}
        {panel === 'menu' && <div className="more" onClick={(e) => { if (!(e.target as Element).closest('.zoom')) setPanel(undefined) }}>
          <Item disabled={!url} keys="Ctrl+F" onClick={() => setTimeout(() => show('find'), 0)}>Find in the page</Item>
          <span className="zoom">Zoom<Button aria-label="Smaller" onClick={() => page('zoomOut').then(look)}>−</Button><Button title="Reset" onClick={() => page('zoomReset').then(look)}>{info?.zoom ?? 100}%</Button><Button aria-label="Larger" onClick={() => page('zoomIn').then(look)}>+</Button></span>
          <Item keys={settings.browser.desktopWidth ? '✓' : undefined} title="In a narrow panel, pages are shown smaller and not as on a phone" onClick={() => onSettings({ browser: { ...settings.browser, desktopWidth: !settings.browser.desktopWidth } })}>Desktop layout</Item>
          <Item disabled={!url} keys="Ctrl+Shift+R" onClick={() => page('hardReload')}>Reload without the cache</Item>
          <Item disabled={!url} keys="Ctrl+Shift+C" onClick={() => page('copyUrl')}>Copy the address</Item>
          <Item disabled={!url} onClick={() => page('outside')}>Open in your own browser</Item>
          <Item disabled={!url} keys="Ctrl+P" onClick={() => page('print')}>Print</Item>
          <Item disabled={!url} onClick={() => setTimeout(() => show('view'), 0)}>Show as on a phone…</Item>
          <Item disabled={!url} title="Contrast, labels, pictures, sideways scrolling and the like" onClick={() => api.browserCheck(thread.id).then((f) => { setFaults(f); setPanel('check') }, onError)}>Check this page</Item>
          <Item disabled={!url} onClick={() => api.browserContacts().then((c) => { setContacts(c); if (c.length === 1) void page({ contact: c[0]!.id }); else setPanel('contacts') }, onError)}>Fill in my contact details</Item>
          <Item disabled={!state?.closed} keys="Ctrl+Shift+T" onClick={() => tabs('reopen')}>Bring back the closed tab</Item>
          {addons.map((x) => <Item key={x.path} title="Opens the window of this extension in a tab" onClick={() => void tabs('new').then(() => nav({ url: x.popup! }))}>{x.name}</Item>)}
          <Item onClick={() => setView('bookmarks')}>Bookmarks</Item>
          <Item onClick={() => setView('history')}>History</Item>
          <Item onClick={() => setView('downloads')}>Downloads</Item>
          <Item title="Do something here once, and the agent writes down how it is done" onClick={() => void api.browserTeach(thread.id, true).catch(onError)}>Teach a skill</Item>
          <Item title="Watch what the agent did in the browser" onClick={onRecordings}>Recordings</Item>
          <Item title="Let the agent work in your own Chrome, Edge, Brave, Vivaldi or Opera, with your logins" onClick={() => api.chromeTabs().then((t) => { setChrome(t); setPanel('chrome') }, onError)}>My own browser</Item>
        </div>}
        {panel === 'site' && info && <div className="site-info">
          <strong>{info.host}</strong>
          <span>{info.secure ? `The connection is encrypted.${info.certificate ? ` Certificate for ${info.certificate.subject} from ${info.certificate.issuer}, valid until ${new Date(info.certificate.until).toLocaleDateString()}.` : ''}` : /^(localhost|127\.|\[::1\])/.test(info.host) ? 'This page comes from this computer.' : 'The connection is not encrypted. Others on the network could read what you enter.'}</span>
          <label>The agent may use this site<select value={settings.siteRules.sites.find((x) => x.host === info.host.replace(/:\d+$/, ''))?.browse ?? settings.siteRules.defaults.browse} onChange={(e) => rule(e.target.value as SiteRule)}>{Object.entries(RULES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <details><summary>What this site may use</summary>{(Object.keys(RIGHTS) as SiteRight[]).map((k) => <label key={k}>{RIGHTS[k].name}<select value={rightNow(k)} onChange={(e) => right(k, e.target.value as SiteRule)}>{Object.entries(RIGHTS[k].rules).map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>)}</details>
          <span className="row"><span className="grow">{info.cookies === 1 ? '1 cookie' : `${info.cookies} cookies`}</span><Button onClick={() => void api.browserClearSite(info.host.replace(/:\d+$/, ''), thread.id).then(look, onError)}>Clear data of this site</Button></span>
          {info.tools.length > 0 && <span>Tools that this page offers the agent: {info.tools.map((t) => t.name).join(', ')}{settings.browser.siteTools ? '' : ' (turned off in the settings)'}</span>}
        </div>}
        {panel === 'logins' && !!info?.logins.length && <div className="more" onClick={() => setPanel(undefined)}>{info.logins.map((l) => <Item key={l.id} onClick={() => page({ fill: l.id })}>{l.username || 'Without a name'}</Item>)}</div>}
        {panel === 'contacts' && <div className="more" onClick={() => setPanel(undefined)}>{contacts.map((c) => <Item key={c.id} onClick={() => page({ contact: c.id })}>{[c.name, c.city].filter(Boolean).join(', ')}</Item>)}{!contacts.length && <p className="hint">None are saved. Add them in the settings under Browser.</p>}</div>}
        {panel === 'chrome' && chrome && <div className="chrome-tabs">
          <small>The agent can use only the tabs you pick here, and those it opens itself. It has your logins there, so it asks before each site, apart from what it may do elsewhere.</small>
          {[undefined, ...chrome].map((t) => <Button key={t?.id ?? ''} title={t?.url} onClick={() => { setPanel(undefined); api.chromeAttach(thread.id, t?.id).catch(onError) }}>{t ? t.title || t.url : 'New tab there'}</Button>)}
        </div>}
      </OverPage>

      {state?.taught !== undefined && <div className="teaching" role="status"><i className="dot waiting" /><span className="grow">Show how it is done. {state.taught ? `${state.taught} steps so far.` : 'Everything you click and type here is noted, except passwords.'}</span>
        <Button onClick={() => void api.browserTeach(thread.id, false).catch(onError)}>Cancel</Button><Button kind="primary" disabled={!state.taught} onClick={() => void api.browserTeach(thread.id, false).then((steps) => window.dispatchEvent(new CustomEvent('insert-text', { detail: `/record-skill \n\nWhat I did:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}` })), onError)}>Make the skill</Button></div>}

      {panel === 'view' && <ViewPanel now={tab?.view ?? {}} onView={(v) => page({ view: v })} onClose={() => setPanel(undefined)} />}
      {panel === 'check' && faults && <div className="site-info"><span className="row"><strong className="grow">{faults.length ? `${faults.length} things to look at` : 'Nothing was found'}</strong>{!!faults.length && <Button onClick={() => { onQuote(`Problems found on ${url}:\n${faults.join('\n')}`); setPanel(undefined) }}>Tell the agent</Button>}<Button onClick={() => setPanel(undefined)}>Close</Button></span><ul className="faults">{faults.map((f) => <li key={f} title={f}>{f.split('\n')[0]}</li>)}</ul></div>}
      {panel === 'find' && <form className="find" onSubmit={(e) => { e.preventDefault(); void page({ find: finder.current!.value }) }}>
        <input ref={finder} aria-label="Find in the page" placeholder="Find in the page" onChange={(e) => page({ find: e.target.value })} onKeyDown={(e) => {
          if (e.key === 'Escape') { void page({ find: '' }); setPanel(undefined) }
          if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); void page({ find: e.currentTarget.value, back: true }) }
        }} />
        <small>{state?.found && (state.found.of ? `${state.found.at} of ${state.found.of}` : 'Nothing found')}</small>
        <Button type="button" onClick={() => page({ find: finder.current!.value, back: true })}>Previous</Button><Button>Next</Button>
        <button type="button" className="icon" aria-label="Close search" title="Close search" onClick={() => { void page({ find: '' }); setPanel(undefined) }}><X /></button>
      </form>}

      {state?.dialog && <Asked key={state.dialog.message} host={host || 'The page'} dialog={state.dialog} onAnswer={(ok, text) => page({ dialog: ok, text })} />}
      {state?.popup && <div className="notice"><span>A pop-up was blocked: {shortAddress(state.popup)}</span><Button onClick={() => page('popup')}>Open it</Button></div>}
      {running && !state?.held && !!state?.acting && state.acting !== state.active && <div className="notice"><span>The agent works in another tab.</span><Button onClick={() => tabs({ select: state.acting! })}>Show it</Button></div>}
      {state?.save && <div className="notice"><span>Save the password{state.save.username && <> of <b>{state.save.username}</b></>} for {state.save.origin.replace(/^https?:\/\//, '')}?</span><Button kind="primary" onClick={() => page({ login: 'save' })}>Save</Button><Button onClick={() => page({ login: 'never' })}>Never here</Button><Button onClick={() => page({ login: 'later' })}>Not now</Button></div>}
      {state?.held && <div className="notice"><span>{state.signIn ? `The agent needs you to sign in to ${state.signIn}. It does not see what you type.` : 'You have the browser. The agent waits.'}</span><Button kind="primary" onClick={() => tabs('release')}>Hand back</Button></div>}
      {picking && <div className="notice"><span>Click something in the page, or draw a box. Esc ends it.</span></div>}
      {picked && <PickedForm key={picked.path + picked.text} id={thread.id} picked={picked} onError={onError} onDone={(text, changes) => {
        if (text || changes) onComment({ id: crypto.randomUUID(), image: settings.browser.commentPictures ? picked.image : undefined, file: picked.url, line: 0, code: `${picked.path}${picked.text ? ` "${picked.text}"` : ''}`, text: [text, changes && `I tried these changes in the page; make them in the source: ${changes}`].filter(Boolean).join('\n') })
        setPicked(undefined)
        // Comments seldom come alone.
        if (text && !picked.marked) void pick(true)
      }} />}

      {view === 'history' && <History onOpen={(u) => nav({ url: u, focus: true })} onClose={() => setView(undefined)} onError={onError} />}
      {view === 'bookmarks' && <Bookmarks list={marks} onList={setMarks} onOpen={(u) => nav({ url: u, focus: true })} onClose={() => setView(undefined)} onError={onError} />}
      {view === 'downloads' && <Downloads onClose={() => setView(undefined)} onError={onError} />}
      <div className={`page ${running ? 'driven' : ''} ${tab?.loading ? 'loading' : ''}`} hidden={!!view}>{tab?.external && <div className="elsewhere"><p>This tab is in your own Chrome. Watch it there.</p><Button onClick={() => tabs({ close: tab.id })}>Stop using it</Button></div>}<div ref={slot} hidden={tab?.external} />
        {!view && tab?.error && <div className="page-error"><TriangleAlert /><h2>This page cannot be shown</h2><p>{tab.error.text}</p><code translate="no">{tab.error.url}</code><div className="row"><Button kind="primary" onClick={() => nav({ url: tab.error!.url })}>Try again</Button>{tab.error.trust && <Button kind="danger" onClick={() => page('trust')}>Open it in spite of that</Button>}</div></div>}
        {!view && !tab?.error && !url && !tab?.loading && !tab?.external && <div className="page-start">{marks.length ? <><h2>Bookmarks</h2><div className="cards">{marks.slice(0, 18).map((m) => <button key={m.url} title={m.url} onClick={() => nav({ url: m.url, focus: true })} translate="no"><Globe /><span>{m.title}</span></button>)}</div></> : <p className="hint">Enter an address above, or ask the agent to open a page.</p>}</div>}</div>
    </div>
  )
}

/** Shows the page as another device would. */
function ViewPanel({ now, onView, onClose }: { now: PageView; onView(v: PageView): void; onClose(): void }) {
  const size = now.width === undefined ? '' : `${now.width}x${now.height}`
  return <div className="site-info">
    <label>Size<select value={size} onChange={(e) => { const [width, height] = e.target.value.split('x').map(Number); onView({ ...now, width: width || undefined, height, mobile: !!width }) }}>{[['', 'As wide as the panel'], ['360x740', 'Small phone'], ['390x844', 'Phone'], ['430x932', 'Large phone'], ['820x1180', 'Tablet']].map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
    <label>Colours<select value={now.dark === undefined ? '' : now.dark ? 'dark' : 'light'} onChange={(e) => onView({ ...now, dark: e.target.value ? e.target.value === 'dark' : undefined })}><option value="">As the app</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
    <label>Connection<select value={now.network ?? ''} onChange={(e) => onView({ ...now, network: (e.target.value || undefined) as PageView['network'] })}><option value="">As it is</option><option value="medium">Slow</option><option value="slow">Very slow</option><option value="offline">None</option></select></label>
    <span className="row"><small className="grow">Reload the page if it does not adapt.</small><Button onClick={() => { onView({}); onClose() }}>Back to normal</Button><Button onClick={onClose}>Done</Button></span>
  </div>
}

/** What a page asks in a dialog of its own. */
function Asked({ host, dialog, onAnswer }: { host: string; dialog: PageDialog; onAnswer(ok: boolean, text?: string): void }) {
  const [text, setText] = useState(dialog.value), asks = dialog.type === 'prompt', leaves = dialog.type === 'beforeunload'
  return <form className="page-asks" onSubmit={(e) => { e.preventDefault(); onAnswer(true, asks ? text : undefined) }}>
    <strong translate="no">{host}</strong>{leaves ? <p>Leave this page? What you entered there may be lost.</p> : <p translate="no">{dialog.message}</p>}
    {asks && <input autoFocus aria-label="Answer" value={text} onChange={(e) => setText(e.target.value)} />}
    <div className="row"><span className="grow" />{dialog.type !== 'alert' && <Button type="button" onClick={() => onAnswer(false)}>{leaves ? 'Stay' : 'Cancel'}</Button>}<Button autoFocus={!asks} kind="primary">{leaves ? 'Leave' : 'OK'}</Button></div>
  </form>
}

function Bookmarks({ list, onList, onOpen, onClose, onError }: { list: Bookmark[]; onList(l: Bookmark[]): void; onOpen(url: string): void; onClose(): void; onError(e: unknown): void }) {
  const [query, setQuery] = useState(''), [naming, setNaming] = useState<string>()
  const change = (c: Parameters<typeof api.changeBookmarks>[0]) => api.changeBookmarks(c).then(onList, onError)
  return <div className="browser-list">
    <div className="row"><input autoFocus className="grow" aria-label="Search the bookmarks" placeholder="Search the bookmarks" value={query} onChange={(e) => setQuery(e.target.value)} /><Button title="Every browser can export its bookmarks to a file" onClick={() => change('import')}>Import…</Button><Button onClick={onClose}>Done</Button></div>
    {!list.length && <p className="hint">No bookmarks yet. The star next to the address adds one.</p>}
    {list.filter((b) => `${b.url} ${b.title}`.toLowerCase().includes(query.toLowerCase())).map((b) => <div className="row" key={b.url}>
      {naming === b.url ? <input autoFocus className="grow" aria-label="Name of the bookmark" defaultValue={b.title} onKeyDown={(e) => { if (e.key === 'Escape') setNaming(undefined); if (e.key === 'Enter') e.currentTarget.blur() }} onBlur={(e) => { setNaming(undefined); if (e.target.value !== b.title) void change({ rename: b.url, title: e.target.value }) }} />
        : <button className="grow plain" title={b.url} translate="no" onClick={() => onOpen(b.url)}>{b.title}<small>{shortAddress(b.url)}</small></button>}
      <button className="icon" aria-label={`Rename ${b.title}`} title={`Rename ${b.title}`} onClick={() => setNaming(b.url)}><Pencil /></button><button className="icon" aria-label={`Remove ${b.title}`} title={`Remove ${b.title}`} onClick={() => change({ toggle: b.url, title: '' })}><X /></button></div>)}
  </div>
}

/** The site alone, which is what tells pages apart. */
const shortAddress = (url: string) => (/^https?:/.test(url) && URL.canParse(url) ? new URL(url).host.replace(/^www\./, '') : url)

const Item = ({ keys, children, ...rest }: { keys?: string; children: ReactNode; disabled?: boolean; title?: string; onClick(): void }) => <button {...rest}><span>{children}</span>{keys && <small aria-hidden>{keys}</small>}</button>

/** A comment on something in the page, and styles to try on it. */
function PickedForm({ id, picked, onDone, onError }: { id: string; picked: Picked; onDone(text: string, changes?: string): void; onError(e: unknown): void }) {
  const [adjusting, setAdjusting] = useState(false)
  const [before, setBefore] = useState<Record<string, string>>({})
  const [css, setCss] = useState<Record<string, string>>({})
  const change = (k: string, v: string) => { setCss((c) => ({ ...c, [k]: v })); api.browserStyle(id, { [k]: v }).catch(onError) }
  const hex = (c = '') => { const n = /\d+, \d+, \d+/.exec(c)?.[0].split(', '); return n ? `#${n.map((x) => Number(x).toString(16).padStart(2, '0')).join('')}` : '#000000' }
  const changed = Object.entries(css).filter(([k, v]) => v !== before[k]).map(([k, v]) => `${k}: ${v}${before[k] ? ` (was ${before[k]})` : ''}`).join('; ')
  return (
    <div className="picked">
      <div className="row"><code className="grow">{picked.path}{picked.marked && ` "${picked.text.slice(0, 80)}"`}</code>{!picked.marked && !adjusting && <Button onClick={() => api.browserStyle(id, {}).then((now) => { setBefore(now); setAdjusting(true) }, onError)}>Adjust</Button>}</div>
      {adjusting && <div className="adjust">
        {before.text !== undefined && <label className="text">Text<input value={css.text ?? before.text} onChange={(e) => change('text', e.target.value)} /></label>}
        {Object.entries(STYLES).map(([k, label]) => <label key={k}>{label}{k.includes('color') ? <input type="color" value={css[k] ?? hex(before[k])} onChange={(e) => change(k, e.target.value)} /> : <input value={css[k] ?? before[k] ?? ''} onChange={(e) => change(k, e.target.value)} />}</label>)}
      </div>}
      <CommentForm onDone={(text, cancelled) => {
        if (cancelled && Object.keys(css).length) void api.browserStyle(id, Object.fromEntries(Object.keys(css).map((k) => [k, k === 'text' ? before.text ?? '' : '']))).catch(onError)
        onDone(text, cancelled ? undefined : changed)
      }} />
    </div>
  )
}

export function History({ onOpen, onClose, onError }: { onOpen?(url: string): void; onClose?(): void; onError(e: unknown): void }) {
  const [query, setQuery] = useState('')
  const [list, setList] = useState<BrowserVisit[]>([])
  useEffect(() => { api.browserHistory(query, 300).then(setList, onError) }, [query, onError])
  return (
    <div className="browser-list">
      <div className="row"><input autoFocus className="grow" aria-label="Search the history" placeholder="Search the history" value={query} onChange={(e) => setQuery(e.target.value)} />{onClose && <Button onClick={onClose}>Done</Button>}</div>
      {!list.length && <p className="hint">{query ? 'Nothing was found.' : 'No pages yet.'}</p>}
      {list.map((v, i) => <div key={v.url}>{(!i || day(v.at) !== day(list[i - 1]!.at)) && <h3>{day(v.at)}</h3>}
        <div className="row"><small>{time(v.at)}</small><button className="grow plain" title={v.url} disabled={!onOpen} onClick={() => onOpen?.(v.url)}>{v.title || v.url}<small>{new URL(v.url).host}</small></button><button className="icon" aria-label={`Forget ${v.title || v.url}`} title={`Forget ${v.title || v.url}`} onClick={() => api.browserForget(v.url).then(() => setList((l) => l.filter((x) => x !== v)), onError)}><X /></button></div></div>)}
    </div>
  )
}

const LEFT = { running: 'Loading…', failed: 'Failed', done: '' }
export function Downloads({ onClose, onError }: { onClose?(): void; onError(e: unknown): void }) {
  const [list, setList] = useState<BrowserDownload[]>([])
  useEffect(() => {
    const load = () => void api.browserDownloads().then(setList, onError)
    load()
    const timer = setInterval(load, 1000)
    return () => clearInterval(timer)
  }, [onError])
  return (
    <div className="browser-list">
      {onClose && <div className="row"><strong className="grow">Downloads</strong><Button onClick={onClose}>Done</Button></div>}
      {!list.length && <p className="hint">No downloads yet.</p>}
      {list.map((d) => <div className="row" key={d.id}><span className="grow plain" title={d.path ?? d.url}>{d.name}<small>{d.gone ? 'Moved or deleted' : LEFT[d.state] || `${URL.canParse(d.url) ? new URL(d.url).host : ''}, ${day(d.at)}`}</small></span>{d.state === 'done' && !d.gone && <Button onClick={() => api.showDownload(d.id).catch(onError)}>Show in folder</Button>}</div>)}
    </div>
  )
}
