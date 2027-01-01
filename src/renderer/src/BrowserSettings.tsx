import { Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { BrowserExtension, ClearBrowserData, Contact, PasswordTool, SavedLogin, Settings, SiteAction, SiteRight, SiteRule } from '../../shared/types'
import { api } from './api'
import { Downloads, History, RIGHTS, RULES } from './Browser'
import { Button } from './Button'
import { FolderPick, type PageProps, Pick, Row, Section, Sheet, Switch, Text } from './SettingsParts'
import type { Page } from './settingsIndex'

const ENGINES = { 'https://duckduckgo.com/?q=%s': 'DuckDuckGo', 'https://www.google.com/search?q=%s': 'Google', 'https://www.bing.com/search?q=%s': 'Bing', 'https://search.brave.com/search?q=%s': 'Brave Search', 'https://www.startpage.com/do/search?q=%s': 'Startpage' }
const ACTIONS: Record<SiteAction, string> = { browse: 'Use', download: 'Download', upload: 'Upload', tools: 'Its tools' }
const HOUR = 3_600_000
const SINCE: [number, string][] = [[HOUR, 'The last hour'], [24 * HOUR, 'The last day'], [7 * 24 * HOUR, 'The last week'], [0, 'All time']]
const PLACES = { inside: 'In the side panel', outside: 'In your own browser' }

function Rule({ value, onChange, label, inherit }: { value?: SiteRule; label: string; inherit?: boolean; onChange(r?: SiteRule): void }) {
  return <Pick label={label} value={value ?? ''} options={{ ...(inherit && { '': 'As above' }), ...RULES }} onChange={(r) => onChange((r || undefined) as SiteRule | undefined)} />
}

/** Copies cookies out of the user's own Chrome, so that they are signed in here too. */
function TakeSignIns({ onNote }: { onNote(s: string): void }) {
  const [sites, setSites] = useState<{ site: string; count: number }[]>()
  const [on, setOn] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const failed = (e: Error) => onNote(e.message)
  return (
    <>
      <Button type="button" title="Chrome may ask whether to allow it" onClick={() => { onNote('Asking your Chrome…'); api.chromeCookies().then((l) => { onNote(''); setSites(l) }, failed) }}>Choose sites</Button>
      {sites && <Sheet title="Take over sign-ins" note="The cookies of the sites you pick are copied into this browser. The agent can then act on them as you, within the rules for websites." onClose={() => setSites(undefined)}
        actions={<Button type="button" kind="primary" disabled={!on.length} onClick={() => api.takeCookies(on).then((n) => { onNote(`${n} cookies copied.`); setSites(undefined); setOn([]) }, (e: Error) => { failed(e); setSites(undefined) })}>Copy</Button>}>
        <input type="search" autoFocus aria-label="Find a site" placeholder="Find a site" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="picks">{sites.filter((s) => s.site.includes(query.toLowerCase())).map((s) => <label key={s.site} className="check"><input type="checkbox" checked={on.includes(s.site)} onChange={(e) => setOn(e.target.checked ? [...on, s.site] : on.filter((x) => x !== s.site))} /><span>{s.site} <small>{s.count}</small></span></label>)}{!sites.length && <small>Your Chrome has no cookies.</small>}</div>
      </Sheet>}
    </>
  )
}

export function BrowserSettingsPage({ draft, set, onPage, onVisit }: PageProps & { onPage(p: Page): void; onVisit?(url: string): void }) {
  const b = draft.browser, put = (p: Partial<typeof b>) => set({ browser: { ...b, ...p } })
  const { defaults, sites } = draft.siteRules, rules = (p: Partial<typeof draft.siteRules>) => set({ siteRules: { ...draft.siteRules, ...p } })
  const [custom, setCustom] = useState(!(b.search in ENGINES)), [open, setOpen] = useState<'history' | 'downloads' | 'clear' | 'cookies'>()
  const [adding, setAdding] = useState(false), [note, setNote] = useState<string>()
  const failed = (e: unknown) => setNote((e as Error).message)
  return (
    <>
      <Section title="General">
        <Row label="Let the agent use the browser" note="It opens pages in the side panel, where you can watch and take over"><Switch on={b.agent} onChange={(agent) => put({ agent })} /></Row>
        <Row label="Links in threads open" note="Hold Ctrl or Cmd while clicking for the other one"><Pick value={b.links} options={PLACES} onChange={(links: typeof b.links) => put({ links })} /></Row>
        <Row label="Links to this computer open" note="Such as http://localhost:3000"><Pick value={b.localLinks} options={PLACES} onChange={(localLinks: typeof b.localLinks) => put({ localLinks })} /></Row>
        <Row label="Search with">{custom && <Text label="Address, with %s for the words" value={b.search} placeholder="http://localhost:8888/search?q=%s" onChange={(search) => put({ search: search.trim() })} />}
          <Pick value={custom ? 'custom' : b.search} options={{ ...ENGINES, custom: 'Another one' }} onChange={(v) => { setCustom(v === 'custom'); if (v !== 'custom') put({ search: v }) }} /></Row>
        <Row label="Whole address" note="Otherwise the bar shows only the site until you click it"><Switch on={b.fullUrl} onChange={(fullUrl) => put({ fullUrl })} /></Row>
        <Row label="Browsing data" note={note ?? 'Clears history, cookies and cached files'}><Button type="button" onClick={() => setOpen('cookies')}>Cookies by site</Button><Button type="button" onClick={() => setOpen('clear')}>Clear…</Button></Row>
        <Row label="Browsing history" note="The pages you and the agent opened"><Button type="button" onClick={() => setOpen('history')}>Show</Button></Row>
        <Row label="Sign-ins from my Chrome" note="Copies the cookies of sites that you choose"><TakeSignIns onNote={(s) => setNote(s || undefined)} /></Row>
        <Row label="Ask sites not to sell my data" note="Sends the signal called Global Privacy Control. In some places it is binding for websites."><Switch on={b.privacy} onChange={(privacy) => put({ privacy })} /></Row>
      </Section>
      <Section title="Autofill"><Row label="Password manager" note="Kept with the keyring of this computer"><Button type="button" onClick={() => onPage('passwords')}>Manage</Button></Row><Contacts onError={failed} /></Section>
      <Addons draft={draft} set={set} onVisit={onVisit} onError={failed} />
      <Section title="Downloads">
        <Row label="Save my downloads in" note="What the agent downloads goes to the folder “downloads” of its project"><FolderPick value={b.downloads} usual="The Downloads folder" onPick={api.pickFolder} onChange={(downloads) => put({ downloads })} /></Row>
        <Row label="Ask where to save each file"><Switch on={b.askDownloads} onChange={(askDownloads) => put({ askDownloads })} /></Row>
        <Row label="Download history"><Button type="button" onClick={() => setOpen('downloads')}>Show</Button></Row>
      </Section>
      <Section title="What websites may use" note="For pages that you use yourself. While the agent works in a tab, questions there are refused. The lock next to the address sets this for one site.">
        {(['camera', 'microphone'] as const).map((k) => <Row key={k} label={RIGHTS[k].name}><Pick value={b[k]} options={{ ask: 'Ask', block: 'Block' }} onChange={(v: 'ask' | 'block') => put({ [k]: v })} /></Row>)}
        {(Object.keys(b.rights) as (keyof typeof b.rights)[]).map((k) => <Row key={k} label={RIGHTS[k].name} note={RIGHTS[k].note}><Pick value={b.rights[k]} options={RIGHTS[k].rules as Record<string, string>} onChange={(v) => put({ rights: { ...b.rights, [k]: v as SiteRule } })} /></Row>)}
        <Row label="My location" note="What pages get that may know it: latitude, longitude. Nothing is looked up."><Text value={b.place} placeholder="52.52, 13.40" onChange={(place) => put({ place })} /></Row>
        {b.siteRights.map((s) => <Row key={s.host} label={<code>{s.host}</code>} note={(Object.keys(RIGHTS) as SiteRight[]).filter((k) => s[k]).map((k) => `${RIGHTS[k].name}: ${RIGHTS[k].rules[s[k]!] ?? s[k]}`).join(', ')}><Button type="button" onClick={() => put({ siteRights: b.siteRights.filter((x) => x !== s) })}>Remove</Button></Row>)}
      </Section>
      <Section title="What the agent may do on websites" note="“Ask” asks once per thread and site for using it, and every time for downloads and uploads. *.example.com includes everything below it. Pages of this computer never need asking for." actions={<Button type="button" onClick={() => setAdding(!adding)}>Add</Button>}>
        {adding && <form className="row" onSubmit={(e) => {
          e.preventDefault()
          // An address with http or a port means exactly that one.
          const typed = String(new FormData(e.currentTarget).get('host')).trim().toLowerCase().replace(/^https:\/\/([^/:]+)(\/.*)?$/, '$1'), host = /^https?:/.test(typed) ? typed.replace(/^(https?:\/\/[^/]+).*$/, '$1') : typed.replace(/\/.*$/, '')
          if (host && !sites.some((s) => s.host === host)) rules({ sites: [...sites, { host, browse: 'allow' }] })
          setAdding(false)
        }}><input name="host" autoFocus className="grow" aria-label="Site to add" placeholder="docs.python.org" /><Button kind="primary">Add site</Button></form>}
        <table className="site-rules"><thead><tr><th>Site</th>{Object.values(ACTIONS).map((a) => <th key={a}>{a}</th>)}<th /></tr></thead><tbody>
          <tr><td>All others</td>{(Object.keys(ACTIONS) as SiteAction[]).map((a) => <td key={a}><Rule label={`${ACTIONS[a]}, all others`} value={defaults[a] ?? 'ask'} onChange={(r) => rules({ defaults: { ...defaults, [a]: r! } })} /></td>)}<td /></tr>
          {sites.map((s, i) => <tr key={s.host}><td><code>{s.host}</code></td>{(Object.keys(ACTIONS) as SiteAction[]).map((a) => <td key={a}><Rule inherit label={`${ACTIONS[a]}, ${s.host}`} value={s[a]} onChange={(r) => rules({ sites: sites.with(i, { ...s, [a]: r }) })} /></td>)}<td><button type="button" className="icon" aria-label={`Remove ${s.host}`} title={`Remove ${s.host}`} onClick={() => rules({ sites: sites.filter((_, j) => j !== i) })}><Trash2 /></button></td></tr>)}
        </tbody></table>
        <Row label="Ask me before it" note="Whatever the site. Payments ask even with full access."><Pick value={b.confirm} options={{ pay: 'orders or pays', send: 'orders, pays or sends a form', never: 'Do not ask' }} onChange={(confirm: typeof b.confirm) => put({ confirm })} /></Row>
        <Row label="Desktop layout" note="In a narrow panel, pages are shown smaller and not as on a phone"><Switch on={b.desktopWidth} onChange={(desktopWidth) => put({ desktopWidth })} /></Row>
        <Row label="Work in a tab of its own" note="So that the page you are reading stays"><Switch on={b.ownTab} onChange={(ownTab) => put({ ownTab })} /></Row>
        <Row label="Read public pages without opening them" note="Quicker, and without your sign-ins. The same rules apply."><Switch on={b.fetch} onChange={(fetch) => put({ fetch })} /></Row>
        <Row label="Look into my browsing history" note="So that you can ask for a page you saw last week"><Pick value={b.historyAccess} options={RULES} onChange={(historyAccess: SiteRule) => put({ historyAccess })} /></Row>
        <Row label="Pictures in comments" note="When you point at something in a page, the agent also gets a picture of it"><Switch on={b.commentPictures} onChange={(commentPictures) => put({ commentPictures })} /></Row>
        <Row label="Tools that a page offers" note="Some websites offer their functions to agents (WebMCP). Each use asks first, unless the list above says otherwise."><Switch on={b.siteTools} onChange={(siteTools) => put({ siteTools })} /></Row>
      </Section>
      <Section title="In your own browser"><Row label="Extension for Chrome, Edge and their relatives" note="Threads in the side panel, and “Ask Zeroth” in the menu of pages, selections and videos. In the browser, open chrome://extensions, switch on developer mode, and load the folder that opens here. Then pair it as in Settings, Connections."><Button type="button" onClick={() => void api.showData('extension').catch(failed)}>Open the folder</Button></Row></Section>
      <Section title="For developers">
        <Row label="Whole DevTools protocol" note={<><span className="tag risk">More risk</span> Gives the agent everything the developer tools know about a page: its scripts, storage, network traffic and performance. It asks for each site.</>}><Switch on={b.developer} onChange={(developer) => put({ developer })} /></Row>
        <Row label="Record what the agent does" note="The last five recordings of each thread stay on this computer"><Switch on={draft.recordBrowser} onChange={(recordBrowser) => set({ recordBrowser })} /></Row>
        <Row label="Address of your own browser" note="Chrome, Edge, Brave, Vivaldi, Opera or Chromium, for letting the agent work there with your sign-ins"><Text value={draft.chromeAddress} placeholder="http://127.0.0.1:9222" onChange={(v) => set({ chromeAddress: v.trim() })} /></Row>
      </Section>
      {open === 'history' && <Sheet wide title="Browsing history" onClose={() => setOpen(undefined)}><History onOpen={onVisit} onError={failed} /></Sheet>}
      {open === 'downloads' && <Sheet wide title="Downloads" onClose={() => setOpen(undefined)}><Downloads onError={failed} /></Sheet>}
      {open === 'clear' && <Clear onClose={() => setOpen(undefined)} />}
      {open === 'cookies' && <Cookies onClose={() => setOpen(undefined)} />}
    </>
  )
}

const FIELDS: [keyof Contact, string][] = [['name', 'Name'], ['email', 'E-mail'], ['phone', 'Phone'], ['company', 'Company'], ['street', 'Street and number'], ['postcode', 'Postcode'], ['city', 'Town'], ['region', 'Region'], ['country', 'Country']]
/** Names and addresses for filling in forms. */
function Contacts({ onError }: { onError(e: unknown): void }) {
  const [list, setList] = useState<Contact[]>([]), [open, setOpen] = useState<Contact>()
  useEffect(() => { api.browserContacts().then(setList, onError) }, [])
  const keep = (next: Contact[]) => api.saveContacts(next).then(() => { setList(next); setOpen(undefined) }, onError)
  return <>
    <Row label="Contact details" note="For filling in forms. The agent asks each time before it uses them."><Button type="button" onClick={() => setOpen({ id: crypto.randomUUID(), name: '' })}>Add</Button></Row>
    {list.map((c) => <Row key={c.id} label={<span translate="no">{c.name}</span>} note={[c.street, c.city, c.email].filter(Boolean).join(', ')}><Button type="button" onClick={() => setOpen(c)}>Change</Button><button type="button" className="icon" aria-label={`Delete ${c.name}`} title={`Delete ${c.name}`} onClick={() => keep(list.filter((x) => x !== c))}><Trash2 /></button></Row>)}
    {open && <Sheet title="Contact details" onClose={() => setOpen(undefined)} actions={<Button type="submit" form="contact" kind="primary">Save</Button>}>
      <form id="contact" className="contact" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), next = { id: open.id, ...Object.fromEntries(FIELDS.map(([k]) => [k, String(f.get(k) ?? '').trim()])) } as Contact; void keep(list.some((x) => x.id === open.id) ? list.map((x) => (x.id === open.id ? next : x)) : [...list, next]) }}>
        {FIELDS.map(([k, label]) => <label key={k}>{label}<input name={k} defaultValue={open[k]} required={k === 'name'} autoFocus={k === 'name'} /></label>)}
      </form></Sheet>}
  </>
}

function Addons({ draft, set, onVisit, onError }: PageProps & { onVisit?(url: string): void; onError(e: unknown): void }) {
  const [list, setList] = useState<BrowserExtension[]>([]), wanted = draft.browser.extensions, key = JSON.stringify(wanted)
  // Settings are kept a moment after a change, and only then do extensions start.
  useEffect(() => { const look = () => void api.browserExtensions().then(setList, onError), timer = setTimeout(look, 900); look(); return () => clearTimeout(timer) }, [key])
  const put = (extensions: typeof wanted) => set({ browser: { ...draft.browser, extensions } })
  const add = (from: 'folder' | 'file') => api.pickExtension(from).then((path) => { if (path) put([...wanted.filter((e) => e.path !== path), { path, on: true }]) }, onError)
  return <Section title="Extensions" note="Those made for Chrome that work on pages, such as blockers and dark modes. They see every page you open here. Their buttons are in the menu of the browser and open as a tab, where those that act on the page in front may not work." actions={<><Button type="button" onClick={() => add('file')}>From a file</Button><Button type="button" onClick={() => add('folder')}>From a folder</Button></>}>
    {!wanted.length && <small className="nothing">None yet.</small>}
    {wanted.map((w) => { const e = list.find((x) => x.path === w.path); return <Row key={w.path} label={<span translate="no">{e?.name ?? w.path}</span>} note={e?.problem ?? e?.version} bad={!!e?.problem}>{e?.options && onVisit && <Button type="button" onClick={() => onVisit(e.options!)}>Open</Button>}<Switch label={`Use ${e?.name ?? w.path}`} on={w.on} onChange={(on) => put(wanted.map((x) => (x === w ? { ...x, on } : x)))} /><button type="button" className="icon" aria-label={`Remove ${e?.name ?? w.path}`} title={`Remove ${e?.name ?? w.path}`} onClick={() => put(wanted.filter((x) => x !== w))}><Trash2 /></button></Row> })}
  </Section>
}

/** Password managers the user already has. */
function OtherManagers({ draft, set }: PageProps) {
  const [tools, setTools] = useState<PasswordTool[]>([]), [secret, setSecret] = useState(''), [note, setNote] = useState<string>()
  const load = () => api.passwordTools().then(setTools, () => {})
  useEffect(() => { void load() }, [])
  const on = draft.browser.passwordTools
  return <Section title="Password managers you already have" note="Looked up through their own commands when you or the agent sign in. Nothing of them is copied to Zeroth, and the agent never sees a password.">
    {tools.map((t) => <Row key={t.id} label={t.name} note={!t.found ? `The command “${t.id}” was not found on this computer.` : t.problem} bad={!!t.problem && t.found}><Switch label={t.name} on={on.includes(t.id)} disabled={!t.found} onChange={(yes) => set({ browser: { ...draft.browser, passwordTools: yes ? [...on, t.id] : on.filter((x) => x !== t.id) } })} /></Row>)}
    {on.includes('bw') && tools.some((t) => t.id === 'bw' && t.locked) && <form className="row" onSubmit={(e) => { e.preventDefault(); setNote('Unlocking…'); api.unlockPasswords(secret).then(() => { setNote('Bitwarden is open until Zeroth is closed.'); setSecret(''); void load() }, (x: Error) => setNote(x.message)) }}><input type="password" className="grow" aria-label="Main password of Bitwarden" placeholder="Main password of Bitwarden" value={secret} onChange={(e) => setSecret(e.target.value)} /><Button kind="primary" disabled={!secret}>Unlock</Button></form>}
    {note && <small role="status">{note}</small>}
  </Section>
}

function Cookies({ onClose }: { onClose(): void }) {
  const [cookies, setCookies] = useState<{ site: string; count: number }[]>(), [note, setNote] = useState<string>()
  const failed = (e: Error) => setNote(e.message)
  useEffect(() => { api.browserCookies().then(setCookies, failed) }, [])
  return <Sheet title="Cookies by site" onClose={onClose}>
    {cookies?.length === 0 && <small>No cookies.</small>}
    {cookies?.map((c) => <Row key={c.site} label={<code>{c.site}</code>}><small>{c.count}</small><Button type="button" aria-label={`Clear ${c.site}`} onClick={() => api.browserClearSite(c.site).then(() => setCookies((l) => l?.filter((x) => x !== c)), failed)}>Clear</Button></Row>)}
    {note && <small className="bad">{note}</small>}
  </Sheet>
}
function Clear({ onClose }: { onClose(): void }) {
  const [what, setWhat] = useState<ClearBrowserData>({ since: HOUR, history: true, cookies: true, cache: true, downloads: false })
  const [note, setNote] = useState<string>()
  const box = (k: 'history' | 'cookies' | 'cache' | 'downloads', label: string, text?: string) => <Row label={label} note={text}><Switch on={what[k]} onChange={(on) => setWhat({ ...what, [k]: on })} /></Row>
  return (
    <Sheet title="Clear browsing data" onClose={onClose} actions={<>{note && <small role="status" className="grow">{note}</small>}<Button type="button" kind="primary" onClick={() => { setNote('Clearing…'); api.browserClear(what).then(() => setNote('Cleared.'), (e: Error) => setNote(e.message)) }}>Clear now</Button></>}>
      <Row label="From"><Pick label="Clear data from" value={what.since} options={SINCE} onChange={(since) => setWhat({ ...what, since })} /></Row>
      {box('history', 'History')}{box('cookies', 'Cookies and site data', 'Signs you out')}{box('cache', 'Cached files', 'Always all of them')}{box('downloads', 'List of downloads', 'The files stay')}
    </Sheet>
  )
}

export function Passwords({ draft, set }: { draft: Settings; set(patch: Partial<Settings>): void }) {
  const [kept, setKept] = useState<{ problem?: string; logins: SavedLogin[]; never: string[] }>()
  const [query, setQuery] = useState(''), [adding, setAdding] = useState(false)
  const [shown, setShown] = useState<Record<string, string>>({})
  const [note, setNote] = useState<string>()
  const load = useCallback(() => api.savedLogins().then(setKept, (e: Error) => setNote(e.message)), [])
  useEffect(() => { void load() }, [load])
  const change = (c: Parameters<typeof api.changeLogins>[0]) => api.changeLogins(c).then(() => { setNote(undefined); return load() }, (e: Error) => setNote(e.message))
  const list = (kept?.logins ?? []).filter((l) => `${l.origin} ${l.username}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => a.origin.localeCompare(b.origin))
  return (
    <>
      {kept?.problem && <div className="warning"><p>{kept.problem}</p></div>}
      <Section title="Saving">
        <Row label="Offer to save passwords" note="They are encrypted with the keyring of this computer. The agent can ask to sign in with one, but never sees it."><Switch on={draft.browser.passwords} disabled={!!kept?.problem} onChange={(passwords) => set({ browser: { ...draft.browser, passwords } })} /></Row>
        <Row label="Import from another browser" note="Export them there as a CSV file first"><Button type="button" disabled={!!kept?.problem} onClick={() => api.importLogins().then((n) => { if (n !== undefined) setNote(`${n === 1 ? 'One password was' : `${n} passwords were`} imported. Delete the exported file now, since anybody can read it.`); return load() }).catch((e: Error) => setNote(e.message))}>Import</Button></Row>
      </Section>
      <OtherManagers draft={draft} set={set} />
      {note && <small role="status">{note}</small>}
      <Section title="Saved" actions={<><input type="search" aria-label="Search passwords" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /><Button type="button" disabled={!!kept?.problem} onClick={() => setAdding(!adding)}>Add</Button></>}>
        {adding && <form className="row" onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget), site = String(f.get('site')).trim()
          void change({ add: { origin: /^https?:/.test(site) ? site : `https://${site}`, username: String(f.get('user')).trim(), password: String(f.get('password')) } })
          setAdding(false)
        }}><input name="site" autoFocus className="grow" aria-label="Site of the password" placeholder="example.com" required /><input name="user" aria-label="User name" placeholder="User name" /><input name="password" type="password" aria-label="Password" placeholder="Password" required /><Button kind="primary">Save password</Button></form>}
        {!list.length && <small className="nothing">{query ? 'Nothing found.' : 'None yet.'}</small>}
        <div className="logins" translate="no">{list.map((l) => <Row key={l.id} label={l.origin.replace(/^https:\/\//, '')} note={l.username}><code>{shown[l.id] ?? '••••••••'}</code>
          <Button type="button" onClick={() => { if (shown[l.id] !== undefined) setShown(({ [l.id]: _, ...rest }) => rest); else api.showPassword(l.id).then((p) => setShown((s) => ({ ...s, [l.id]: p })), (e: Error) => setNote(e.message)) }}>{shown[l.id] === undefined ? 'Show' : 'Hide'}</Button>
          <button type="button" className="icon" aria-label={`Delete the password for ${l.origin.replace(/^https:\/\//, '')}`} title={`Delete the password for ${l.origin.replace(/^https:\/\//, '')}`} onClick={() => change({ remove: l.id })}><Trash2 /></button></Row>)}</div>
      </Section>
      {!!kept?.never.length && <Section title="Never saved for">{kept.never.map((o) => <Row key={o} label={<code>{o}</code>}><Button type="button" onClick={() => change({ allowAgain: o })}>Remove</Button></Row>)}</Section>}
    </>
  )
}
