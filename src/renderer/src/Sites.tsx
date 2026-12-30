import { Copy, ExternalLink, MoreHorizontal, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type SiteChange, type SiteGuess, type SiteState, STARTERS } from '../../shared/sites'
import { Place } from './Place'
import { api, bridge, isRemote } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { Num, Pick, Row, Section, Switch, Text, size } from './SettingsParts'

const when = (n: number) => new Date(n).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const WHO = { me: 'Only this computer', link: 'Whoever has the link', password: 'Whoever knows the password', all: 'Everyone on the network' }

/** Views by day, for the last month or the last three. */
function Visits({ site: s }: { site: SiteState }) {
  const [span, setSpan] = useState(30), [on, setOn] = useState<number>()
  const days = Array.from({ length: span }, (_, i) => { const d = new Date(Date.now() - (span - 1 - i) * 86_400_000).toISOString().slice(0, 10); return s.visits.find((v) => v.day === d) ?? { day: d, views: 0, visitors: 0 } })
  const most = Math.max(1, ...days.map((d) => d.views)), at = on === undefined ? undefined : days[on], sum = (k: 'views' | 'visitors') => days.reduce((n, d) => n + d[k], 0)
  return <><div className="visit-head"><span><b>{sum('views').toLocaleString()}</b> views</span><span><b>{sum('visitors').toLocaleString()}</b> visitors, counted by day</span><span className="grow" /><Pick label="Days" value={String(span)} options={[['7', '7 days'], ['30', '30 days'], ['90', '90 days']]} onChange={(v) => setSpan(Number(v))} /></div>
    <div className="visit-bars" role="img" aria-label={`Views by day, at most ${most}`} onMouseLeave={() => setOn(undefined)}>{days.map((d, i) => <span key={d.day} onMouseEnter={() => setOn(i)}><i style={{ height: `${d.views / most * 100}%` }} /></span>)}</div>
    <div className="visit-foot"><span>{at ? `${new Date(`${at.day}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' })}: ${at.views} views, ${at.visitors} visitors` : new Date(`${days[0]!.day}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span><span>{at ? '' : 'today'}</span></div>
    {s.top.length > 0 && <table className="visit-pages"><thead><tr><th>Page, 30 days</th><th>Views</th></tr></thead><tbody>{s.top.map(([p, n]) => <tr key={p}><td translate="no">{p}</td><td>{n}</td></tr>)}</tbody></table>}</>
}

function Begin({ projects, onDone, onAsk, onError }: { projects: string[]; onDone(id: string): void; onAsk(folder: string, text: string): void; onError(e: unknown): void }) {
  const [folder, setFolder] = useState(''), [guess, setGuess] = useState<SiteGuess>(), [name, setName] = useState(''), [wish, setWish] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { setGuess(undefined); if (folder) api.guessSite(folder).then((g) => { setGuess(g); setName((n) => n || g.name) }, onError) }, [folder])
  const make = async (which?: number) => {
    setBusy(true)
    try {
      if (which === undefined) { const id = await api.createSite(folder, { name: name || guess!.name, build: guess!.build, output: guess!.output, start: guess!.start, single: guess!.single }); return onDone(id) }
      const s = await api.starterSite(name || STARTERS[which]!.name, which), id = await api.createSite(s.folder, { name: name || STARTERS[which]!.name, start: s.start, build: '', output: '.' })
      if (wish.trim()) onAsk(s.folder, `Make this into a site: ${wish.trim()}\n\nBegin from what is in this folder. When it works, publish it with the "sites" tool.`)
      onDone(id)
    } catch (e) { onError(e) } finally { setBusy(false) }
  }
  return <div className="dot-body">
    <Section title="New site"><Row label="Name"><Text value={name} placeholder="Name" onChange={setName} /></Row></Section>
    <Section title="From a project" note="A copy of its pages is served, so work on the project changes nothing until you publish again.">
      <Row label="Project"><Pick label="Project" value={folder} options={[['', 'Pick one'], ...projects.map((p): [string, string] => [p, p.split(/[\\/]/).at(-1)!])]} onChange={(v) => setFolder(String(v))} />{!isRemote && <Button type="button" onClick={() => void api.pickFolder().then((f) => f && setFolder(f), onError)}>Other folder</Button>}</Row>
      {guess && <><Row label={guess.fits ? 'This fits' : 'This does not look like a site yet'} note={guess.why} bad={!guess.fits} />
        <Row label="Build" note="Run before each new version, by you or with your click, outside the sandbox"><Text placeholder="No build" value={guess.build} onChange={(build) => setGuess({ ...guess, build })} /></Row>
        <Row label="Folder with the pages"><Text value={guess.output} onChange={(output) => setGuess({ ...guess, output })} /></Row>
        <Row label="Server" note="Only if files are not enough. It listens on $PORT, keeps its data in $DATA_DIR, and runs outside the sandbox."><Text placeholder="Files only" value={guess.start} onChange={(start) => setGuess({ ...guess, start })} /></Row>
        <Row label=""><Button type="button" kind="primary" disabled={busy} onClick={() => void make()}>Make the site</Button></Row></>}</Section>
    <Section title="From nothing" note="Say what it should be and an agent makes it, or leave that empty and change the files yourself.">
      <Row below label="What it should be"><Text lines={3} value={wish} placeholder="A page where my team signs up for lunch" onChange={setWish} /></Row>
      <Row label="Begin with">{STARTERS.map((x, i) => <Button key={x.name} type="button" disabled={busy} onClick={() => void make(i)}>{x.name}</Button>)}</Row></Section>
  </div>
}

/** Sites that this computer serves. */
export function Sites({ projects, onAsk, onShow, onClose, onError }: { projects: string[]; onAsk(folder: string, text: string): void; onShow(url: string): void; onClose(): void; onError(e: unknown): void }) {
  const [sites, setSites] = useState<SiteState[]>(), [id, setId] = useState<string>(), [fresh, setFresh] = useState(false), [note, setNote] = useState(''), [password, setPassword] = useState(''), [wish, setWish] = useState('')
  const load = () => void api.sites().then(setSites, onError)
  useEffect(() => { load(); return bridge.onEvent((e) => { if (e.type === 'sites') load() }) }, [])
  const s = fresh ? undefined : sites?.find((x) => x.id === id) ?? sites?.[0], act = (p: Promise<unknown>) => void p.catch(onError)
  const set = (c: SiteChange) => act(api.changeSite(s!.id, c)), live = s?.versions.find((v) => v.id === s.live)
  return (
    <Place label="Sites" className="pulls sites" onClose={onClose}>
        <div className="list"><button className="primary with-icon" onClick={() => setFresh(true)}><Plus /> New site</button>
          {sites?.map((x) => <button key={x.id} className={`pull ${x.id === s?.id ? 'on' : ''}`} onClick={() => { setFresh(false); setId(x.id) }}><span translate="no">{x.name}</span><small>{x.busy ?? (x.error ? 'Problem' : x.running ? `Served, ${WHO[x.sharing].toLowerCase()}` : 'Not served')}</small></button>)}</div>
        <div className="detail">
          <header>{s && <><b className="grow" translate="no">{s.name}</b>{s.running && <button className="with-icon" onClick={() => { onShow(s.urls[0]!); onClose() }}><ExternalLink /> Open</button>}<Button kind="primary" disabled={!!s.busy} onClick={() => act(api.siteVersion(s.id, note, true).then(() => setNote('')))}>{s.busy ?? (s.versions.length ? 'Publish again' : 'Publish')}</Button>
            <MenuButton icon={<MoreHorizontal />} className="icon" label="More for this site" title="More for this site" items={() => [{ label: 'Keep a version without serving it', off: !!s.busy, run: () => act(api.siteVersion(s.id, note, false).then(() => setNote(''))) }, !isRemote && { label: 'Copy as a new project…', off: !s.versions.length, run: () => act(api.pickFolder().then((f) => (f ? api.copySite(s.id, f).then((to) => onAsk(to, '')) : undefined))) }, !!s.live && { label: 'Take down', run: () => act(api.publishSite(s.id)) }, '-', { label: 'Delete the site…', bad: true, run: () => { if (window.confirm(`Delete “${s.name}” with ${s.versions.length} versions, its data (${size(s.dataSize)}) and visits? The project stays.`)) act(api.removeSite(s.id)) } }]} /></>}{!s && <span className="grow" />}<button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button></header>
          {!s ? sites && <Begin projects={projects} onError={onError} onDone={(n) => { setFresh(false); setId(n); load() }} onAsk={(f, t) => { onAsk(f, t); onClose() }} /> : <div className="dot-body" key={s.id}>
            {s.error && <p className="bad site-error" role="alert">{s.error}</p>}
            {s.running && <Section title="Where it is">{s.urls.map((u) => <Row key={u} label={<code translate="no">{u}</code>}><button type="button" className="icon" aria-label={`Copy ${u}`} title={`Copy ${u}`} onClick={() => act(navigator.clipboard.writeText(u))}><Copy /></button></Row>)}</Section>}
            <Section title="Who may open it"><Row label="Open to" note={s.sharing === 'me' ? 'Other computers cannot reach it' : 'Whoever can reach this computer in the network. To reach it from elsewhere, put your own proxy or tunnel in front.'}><Pick label="Open to" value={s.sharing} options={WHO} onChange={(sharing) => { if (sharing !== 'password' || s.locked) set({ sharing }); else if (password) set({ sharing, password }); else onError(new Error('Enter a password below first.')) }} /></Row>
              <Row label="Password" note={s.locked ? 'One is set. A new one signs everyone out.' : undefined}><Text secret value={password} placeholder={s.locked ? 'New password' : 'Password'} onChange={setPassword} /><Button type="button" disabled={!password} onClick={() => { set({ password }); setPassword('') }}>Set</Button></Row>
              {s.sharing === 'link' && <Row label="New link" note="The old one stops working"><Button type="button" onClick={() => set({ renew: true })}>Make a new link</Button></Row>}
              <Row label="Encrypted (https)" note="With the app's own certificate, which other devices must be told to trust"><Switch on={s.https} onChange={(https) => set({ https })} /></Row>
              <Row label="Port"><Num min={1024} max={65535} value={s.port} onChange={(port) => set({ port })} /></Row>
              <Row label="Address of your proxy" note="If you make it known elsewhere"><Text placeholder="https://example.com" value={s.address} onChange={(address) => set({ address })} /></Row></Section>
            <Section title="Change it"><Row below label="Say what should change" note="An agent works on the project; you publish when you like it."><Text lines={2} value={wish} onChange={setWish} /><Button type="button" disabled={!wish.trim()} onClick={() => { onAsk(s.folder, `Change the site "${s.name}", which is made from this project: ${wish.trim()}`); onClose() }}>Start</Button></Row></Section>
            <Section title="Versions"><Row label="Note for the next one"><Text value={note} placeholder="What is new" onChange={setNote} /></Row>{s.versions.toReversed().map((v) => <Row key={v.id} label={<>{v.note || 'Version'} {v.id === s.live && <b className="served">served</b>}</>} note={`${when(v.at)}, ${v.files} files, ${size(v.size)}${v.commit ? `, commit ${v.commit}` : ''}`}>{v.id !== s.live && <Button type="button" onClick={() => act(api.publishSite(s.id, v.id))}>Serve this</Button>}</Row>)}</Section>
            {(live || s.visits.length > 0) && <Section title="Visits"><Visits site={s} /></Section>}
            <Section title="How it is made"><Row label="Name"><Text value={s.name} onChange={(name) => name.trim() && set({ name: name.trim() })} /></Row><Row label="Project"><code translate="no">{s.folder}</code></Row><Row label="Build"><Text placeholder="No build" value={s.build} onChange={(build) => set({ build })} /></Row><Row label="Folder with the pages"><Text value={s.output} onChange={(output) => set({ output })} /></Row><Row label="Server" note="Listens on $PORT, keeps data in $DATA_DIR"><Text placeholder="Files only" value={s.start} onChange={(start) => set({ start })} /></Row><Row label="One page for all addresses" note="For apps that have their own addresses"><Switch on={s.single} onChange={(single) => set({ single })} /></Row>{s.dataSize > 0 && <Row label="Data it keeps">{size(s.dataSize)}</Row>}</Section>
            <Section title="Values" note="Given to the build and the server as environment variables, such as keys. Kept encrypted on this computer.">{s.env.map((e, i) => <Row key={i} label={<Text label="Name" placeholder="NAME" value={e.name} onChange={(name) => set({ env: s.env.map((x, j) => (j === i ? { ...x, name } : x)) })} />}><Text secret label={`Value of ${e.name}`} value={e.value} onChange={(value) => set({ env: s.env.map((x, j) => (j === i ? { ...x, value } : x)) })} /><button type="button" className="icon" aria-label={`Remove ${e.name}`} title={`Remove ${e.name}`} onClick={() => set({ env: s.env.filter((_, j) => j !== i) })}><Trash2 /></button></Row>)}<Row label=""><Button type="button" onClick={() => set({ env: [...s.env, { name: `VALUE_${s.env.length + 1}`, value: '' }] })}>Add a value</Button></Row></Section>
            {s.log && <Section title="Log"><pre className="site-log" translate="no">{s.log}</pre></Section>}
          </div>}
        </div>
    </Place>
  )
}
