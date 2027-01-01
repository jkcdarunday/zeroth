import { ArrowLeft, ChevronDown, Cpu, HardDrive, MemoryStick, MoreHorizontal, Plus, Search, X } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { type Download, type LlamaVariant, type MemoryInfo, type ModelServer, type ModelsState, type OfferedFamily, type OfferedModel, type StoredModel, best, fits, slow, suggest } from '../../shared/models'
import type { ModelRef, Settings, ShippedExtension } from '../../shared/types'
import { Place } from './Place'
import { api, bridge } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { Bar, addLlama, gb } from './ModelParts'
import { QVAC } from './RunHere'
import { Pick, Row, Section, Sheet } from './SettingsParts'
import { TrialSheet, VERDICT } from './Trial'

/** Memory is counted in other units than disks. */
const gib = (n: number) => `${(n / 1073741824).toFixed(n >= 1.07e10 ? 0 : 1)} GB`
const KIND: Record<LlamaVariant, string> = { vulkan: 'AMD, Intel or NVIDIA (Vulkan)', cuda: 'NVIDIA (CUDA)', cpu: 'Processor only', metal: 'Mac' }

function Meter({ icon, name, total, free, say = gib }: { icon: ReactNode; name: string; total: number; free?: number; say?(n: number): string }) {
  const used = free === undefined ? undefined : Math.max(0, total - free)
  return <div className="meter-card">{icon}<div><span>{name}</span><small>{used === undefined ? say(total) : `${say(free!)} free of ${say(total)}`}</small>{used !== undefined && <i className={used / total > .92 ? 'full' : ''}><b style={{ width: `${used / total * 100}%` }} /></i>}</div></div>
}

/** What is on the disk and in memory, for all servers that allow a look. */
export function Models({ setup, at, settings, shipped, onSave, onSettings, onUse, onChanged, onClose }: { /** Opened from the first start, which it leads back to. */ setup?: boolean; /** The server to begin with. */ at?: string; settings: Settings; shipped: ShippedExtension[]; /** A new thread with this model. */ onUse(ref: ModelRef): void; onSave(p: Partial<Settings>): Promise<void>; onSettings(): void; /** The lists of models are out of date. */ onChanged(): void; onClose(): void }) {
  const [state, setState] = useState<ModelsState>(), [problem, setProblem] = useState<string>(), [note, setNote] = useState<string>(), [busy, setBusy] = useState<string[]>([])
  const [tab, setTab] = useState<'mine' | 'get'>('mine'), [shop, setShop] = useState<string>(), [log, setLog] = useState<{ name: string; text: string }>(), [variant, setVariant] = useState<LlamaVariant>(), [newest, setNewest] = useState<string>(), [trying, setTrying] = useState<ModelRef>()
  const asking = useRef(false), [access, setAccess] = useState<Access>()
  const load = useCallback(async () => { if (asking.current) return; asking.current = true; try { setState(await api.modelsState()) } catch (e) { setProblem((e as Error).message) } finally { asking.current = false } }, [])
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 3000)
    const off = bridge.onEvent((e) => { if (e.type === 'models') { asking.current = false; void load() } else if (e.type === 'downloads') setState((s) => s && { ...s, downloads: e.downloads }) })
    return () => { clearInterval(timer); off() }
  }, [load, settings.providers])
  const ready = !!state
  // Somebody sent here for a server without models, or from the setup, wants to get one.
  useEffect(() => { const s = state?.servers.find((x) => x.id === at); if (ready && s?.can.find && !s.error && (!s.models.length || !settings.welcomed)) { setShop(s.id); setTab('get') } }, [at, ready])
  useEffect(() => { if (at && ready) document.querySelector(`.models-page [data-server="${CSS.escape(at)}"]`)?.closest('.group')?.scrollIntoView({ block: 'start' }) }, [at, ready])
  const act = (key: string, job: () => Promise<unknown>, said?: (x: unknown) => string | undefined) => {
    setBusy((b) => [...b, key]); setProblem(undefined); setNote(undefined)
    void job().then((x) => setNote(said?.(x)), (e: Error) => setProblem(e.message)).finally(() => { setBusy((b) => b.filter((x) => x !== key)); void load(); onChanged() })
  }
  const isUsual = (ref: ModelRef) => settings.defaultModel?.providerId === ref.providerId && settings.defaultModel.model === ref.model

  const row = (s: ModelServer, m: StoredModel) => {
    const tried = state?.trials[`${s.id}/${m.id}`]
    const key = `${s.id} ${m.id}`, working = busy.includes(key), ref = { providerId: s.id, model: m.id }, live = m.state === 'loaded' || m.state === 'sleeping'
    const held = m.state === 'loaded' ? (m.graphics && m.memory && m.graphics < m.memory * .97 ? `In memory: ${gib(m.memory)}, of that ${gib(m.graphics)} on the graphics card` : m.memory ? `In memory: ${gib(m.memory)}` : 'In memory') : { loading: 'Loading…', sleeping: 'Asleep, its memory is free', stored: '' }[m.state]
    return <Row key={m.id} className={`model-row ${m.state}`} label={<><i className={`dot ${m.state === 'loaded' ? 'good' : m.state === 'loading' || working ? 'running' : 'idle'}`} /><span translate="no">{m.name ?? m.id}</span>{isUsual(ref) && <small className="tag">Usual</small>}</>}
      note={<>{m.about && <span>{m.about}</span>}<span>{[held || (working && 'Loading…'), m.bytes && gb(m.bytes), m.vision && 'sees pictures', m.note].filter(Boolean).join(' · ')}</span>{tried && <span className="tried"><i className={`dot ${tried.verdict === 'good' ? 'good' : tried.verdict === 'fair' ? 'waiting' : 'bad'}`} />{[VERDICT[tried.verdict!], tried.speed && `${Math.round(tried.speed)} tok/s`].filter(Boolean).join(' · ')}</span>}</>}>
      {live && s.can.unload && <Button type="button" disabled={working} onClick={() => act(key, () => api.modelAct(s.id, 'unload', m.id))}>Unload</Button>}
      <Button type="button" onClick={() => onUse(ref)}>{setup ? 'Use' : 'New thread'}</Button>
      <MenuButton icon={<MoreHorizontal />} className="icon" label={`More for ${m.name ?? m.id}`} title={`More for ${m.name ?? m.id}`} items={() => [
        { label: 'Try it out', run: () => setTrying(ref) },
        { label: 'Use for new threads', on: isUsual(ref), run: () => void onSave({ defaultModel: ref }).catch((e: Error) => setProblem(e.message)) },
        ...(m.state === 'stored' && s.can.load ? [{ label: 'Load into memory now', run: () => act(key, () => api.modelAct(s.id, 'load', m.id)) }] : []),
        { label: 'Context and other settings', run: onSettings },
        ...(s.can.remove && m.removable ? ['-' as const, { label: 'Delete from the disk', bad: true, run: () => { if (confirm(`Delete ${m.name ?? m.id}?${m.bytes ? ` That frees ${gb(m.bytes)}.` : ''}`)) act(key, () => api.modelAct(s.id, 'remove', m.id)) } }] : []),
      ]} />
    </Row>
  }
  const own = state?.servers.find((s) => s.own), getting = state?.downloads.find((d) => d.key === 'llama.cpp' && d.state === 'running'), llama = state?.llama
  const fetchLlama = () => act('llama', () => api.changeLlama(variant ?? llama!.usual))
  const addOwn = () => addLlama(settings, llama!, onSave, variant ?? llama!.usual)
  const qvac = shipped.find((x) => x.id === QVAC && x.runs), hasQvac = settings.providers.some((p) => p.kind === QVAC), installing = state?.downloads.some((d) => d.key === `extension:${QVAC}` && d.state === 'running')
  const addQvac = async () => { await api.changeExtension(QVAC, 'install'); setTab('get'); setShop((await api.modelsState()).servers.find((x) => x.kind === QVAC)?.id) }
  const offerQvac = qvac && !hasQvac, bare = !state?.servers.some((x) => x.models.length)
  const kinds = llama && llama.variants.length > 1 && <Pick label="Kind of build" value={variant ?? llama.usual} options={llama.variants.map((v): [LlamaVariant, string] => [v, KIND[v]])} onChange={(v) => setVariant(v as LlamaVariant)} />
  // An installed extension shows by what it offers.
  const fetched = state?.downloads.filter((d) => !(d.state === 'done' && d.key.startsWith('extension:')))
  const shops = state?.servers.filter((s) => s.can.find) ?? [], running = state?.downloads.filter((d) => d.state === 'running').length
  const loaded = state?.servers.some((s) => s.can.unload && s.models.some((m) => m.state === 'loaded'))

  const runHere = state && (offerQvac || !own) && <Section title="Let Zeroth run models" note="Without a server of your own. Servers that you run stay as they are.">
    {offerQvac && <Row label={<><span translate="no">QVAC</span> <small className="tag">Suggested</small></>} note={`Runs models inside Zeroth. Fetches ${qvac.size ?? 'its packages'} once.`}><Button type="button" kind="primary" disabled={installing} onClick={() => act('qvac', addQvac)}>{installing ? 'Installing…' : 'Install'}</Button></Row>}
    {!own && <Row label={<span translate="no">llama.cpp</span>} note={llama?.program ? <>Uses <code>{llama.program}</code></> : 'A server that Zeroth fetches, starts, and stops when nothing uses it. Less than 100 MB, unless it is for NVIDIA'}>{!llama?.program && kinds}<Button type="button" className={offerQvac ? '' : 'primary'} disabled={busy.includes('own')} onClick={() => act('own', addOwn)}>Set up</Button></Row>}
  </Section>

  return (
    <Place label="Models" className="settings-look models-page" onClose={onClose}>
      {setup && <Button icon={<ArrowLeft />} type="button" className="flat back-up" onClick={onClose}>Back to the setup</Button>}
      <header className="models-head"><h1>Models</h1><div className="segments" role="tablist" aria-label="Models"><Button type="button" role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>Your models</Button><Button type="button" role="tab" aria-selected={tab === 'get'} className={tab === 'get' ? 'on' : ''} onClick={() => setTab('get')}>{running ? `Get models (${running})` : 'Get models'}</Button></div><span className="grow" />
        {!setup && <Button type="button" disabled={!loaded || busy.includes('free')} title="Unloads all models that Zeroth may unload, for example before a game" onClick={() => act('free', () => api.freeModels(), (n) => (n ? 'The memory is free again.' : 'Nothing was in memory.'))}>Free the memory</Button>}
        {!setup && <button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button>}</header>
      {!state && !problem && <p className="hint">Looking at the servers…</p>}
      {(problem || note) && <p className={problem ? 'warning' : 'hint'} role="status">{problem ?? note}</p>}
      {state && tab === 'mine' && <div className="meters">
        {state.memory.graphics.map((g, i) => <Meter key={i} icon={<Cpu />} name={state.memory.graphics.length > 1 ? `Graphics card ${i + 1}` : 'Graphics card'} total={g.total} free={g.free} />)}
        <Meter icon={<MemoryStick />} name="Memory" {...state.memory.ram} />{state.memory.disk.total > 0 && <Meter icon={<HardDrive />} name="Disk" say={gb} {...state.memory.disk} />}
      </div>}
      {!!state && !!fetched?.some((d) => tab === 'mine' || d.state === 'failed' || !d.providerId) && <Section title="Downloads">
        {fetched.map((d) => <Row key={d.key} label={<span translate="no">{d.name}</span>} bad={d.state === 'failed'} note={d.state === 'failed' ? d.error : d.state === 'done' ? ['Done', state.servers.find((s) => s.id === d.providerId)?.name].filter(Boolean).join(' · ') : d.total ? [`${gb(d.done)} of ${gb(d.total)}`, state.servers.find((s) => s.id === d.providerId)?.name].filter(Boolean).join(' · ') : d.key.startsWith('extension:') ? 'Installing…' : 'Starting…'}>
          {d.state === 'running' && !d.key.startsWith('extension:') && <Bar d={d} />}
          {d.state === 'failed' && d.providerId && <Button type="button" onClick={() => act(d.key, () => api.getModel(d.providerId!, d.id, d.name))}>Try again</Button>}
          <button type="button" className="icon" aria-label={d.state === 'running' ? `Stop ${d.name}` : `Take ${d.name} off the list`} title={d.state === 'running' ? 'Stop. The next try goes on from here.' : 'Take off the list'} onClick={() => void api.stopDownload(d.key)}><X /></button>
        </Row>)}
      </Section>}
      {state && tab === 'get' && (shops.some((x) => !off(x)) || !runHere && shops.length ? <Find setup={setup} servers={shops} from={shop} onFrom={setShop} memory={state.memory} downloads={state.downloads} onUse={onUse} onGet={(s, m, name) => act(`${s.id} ${m.id}`, () => api.getModel(s.id, m.id, name))} />
        : runHere || <p className="hint">None of your servers takes new models.</p>)}
      {tab === 'mine' && <>{(bare || offerQvac) && runHere}{state?.servers.filter((s) => !off(s)).map((s) => <Section key={s.id} title={<span translate="no" data-server={s.id}>{s.name}</span>} actions={<>
        {s.can.find && !off(s) && <Button icon={<Plus />} type="button" onClick={() => { setShop(s.id); setTab('get') }}>Get models</Button>}
        {s.can.access && !setup && <Button type="button" title="For editors and scripts that speak the API of OpenAI" onClick={() => void api.serverAccess(s.id).then((a) => setAccess({ ...a, name: s.name, model: s.models[0]?.id }), (e: Error) => setProblem(e.message))}>Use elsewhere</Button>}
        {s.can.log && <Button type="button" onClick={() => void api.serverLog(s.id).then((text) => setLog({ name: s.name, text }), (e: Error) => setProblem(e.message))}>Log</Button>}
        </>}>
        {s.error && !(s.own && getting) && <Row label={s.own && !llama?.program ? 'llama.cpp is needed for this' : 'Not available'} bad={!(s.own && !llama?.program)} note={s.own && !llama?.program ? 'The program that runs the models, from the llama.cpp project' : s.error}>{s.own && !llama?.program && <>{kinds}<Button type="button" kind="primary" onClick={fetchLlama}>Fetch it</Button></>}</Row>}
        {s.models.map((m) => row(s, m))}
        {!s.error && !s.models.length && <small className="nothing">{s.can.find ? <>No models yet. <Button type="button" kind="link" onClick={() => { setShop(s.id); setTab('get') }}>Get models</Button></> : 'No models.'}</small>}
      </Section>)}
      {!!state?.servers.some(off) && <Section title="Not running" note="Servers that do not answer. Take those you do not use out of the settings." actions={<Button type="button" onClick={onSettings}>Change servers</Button>}>
        {state.servers.filter(off).map((s) => <Row key={s.id} label={<span translate="no" data-server={s.id}>{s.name}</span>} note={s.error} />)}</Section>}
      {!bare && !offerQvac && runHere}
      {state && llama && own && <Section title="The program llama.cpp" note="Runs the models of servers that Zeroth starts. New models often need a new build.">
        <Row label="In use" note={!llama.program ? 'None' : <><span>{[llama.build, llama.variant && KIND[llama.variant], llama.own ? 'fetched by Zeroth' : 'your own'].filter(Boolean).join(' · ')}</span><br /><code>{llama.program}</code></>}>
          {llama.before && <Button type="button" disabled={!!getting || busy.includes('llama')} onClick={() => act('llama', () => api.changeLlama('back'))}>{`Back to ${llama.before}`}</Button>}
          {llama.fetched && <Button type="button" disabled={!!getting || busy.includes('llama')} onClick={() => { if (confirm('Delete the llama.cpp that Zeroth fetched? Models stay.')) act('llama', () => api.changeLlama('remove')) }}>Delete</Button>}
        </Row>
        <Row label={newest && newest === llama.build ? 'This is the newest build' : newest ? `Build ${newest} is there` : 'Another build'} note={llama.own || !llama.program ? 'From the releases of the project on GitHub. The one in use can come back.' : 'Your own goes first as long as it is on the path. Name the program in the settings of the server to use another.'}>
          {kinds}{newest ? <Button type="button" disabled={!!getting} onClick={fetchLlama}>Fetch it</Button> : <Button type="button" disabled={busy.includes('newest')} onClick={() => act('newest', () => api.newestLlama().then(setNewest))}>Look for a new one</Button>}
        </Row>
      </Section>}
      </>}
      {trying && <TrialSheet of={trying} onPoints={(points) => { const key = `${trying.providerId}/${trying.model}`; return onSave({ modelSettings: { ...settings.modelSettings, [key]: { ...settings.modelSettings[key], points } } }) }} onClose={() => { setTrying(undefined); void load() }} />}
      {access && <AccessSheet of={access} onSettings={onSettings} onClose={() => setAccess(undefined)} />}
      {log && <Sheet title={`Log of ${log.name}`} onClose={() => setLog(undefined)}><pre className="server-log" translate="no">{log.text || 'Nothing yet.'}</pre></Sheet>}
    </Place>
  )
}

interface Access { name: string; url: string; key: string; model?: string }
/** How other programs on this computer use the models of Zeroth. */
function AccessSheet({ of: a, onSettings, onClose }: { of: Access; onSettings(): void; onClose(): void }) {
  const [copied, setCopied] = useState<string>(), copy = (what: string, text: string) => void navigator.clipboard.writeText(text).then(() => setCopied(what), () => {})
  const row = (what: string, text: string, note?: string, secret = false) => <Row label={what} note={<>{note && <span>{note}<br /></span>}<code translate="no">{secret ? '••••••••' : text}</code></>}><Button type="button" onClick={() => copy(what, text)}>{copied === what ? 'Copied' : 'Copy'}</Button></Row>
  const example = `curl ${a.url}/chat/completions -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '${JSON.stringify({ model: a.model ?? 'MODEL', messages: [{ role: 'user', content: 'Hello' }] })}'`
  return <Sheet title={`Use ${a.name} in other programs`} onClose={onClose} actions={<Button type="button" onClick={onSettings}>Fixed port and key</Button>}>
    {row('Address', a.url, 'Of the API of OpenAI, which most programs for models understand. Only this computer reaches it.')}
    {row('Key', a.key, undefined, true)}{a.model && row('Model', a.model, 'Any other in the list works as well. It is read in when it is asked for.')}
    {row('To try it', example)}
    <p className="hint">It runs while Zeroth runs. Port and key change with each start, unless you set them in the settings of the server.</p>
  </Sheet>
}

/** Whether a server has this size already; servers name what they fetched in their own ways. */
const has = (s: ModelServer, id: string) => s.models.find((m) => m.note !== 'not downloaded yet' && (m.id === id || m.id === `${id}:latest` || m.id === id.split(':').at(-1)!.split('/').pop()))

/** Many come in twenty sizes that hardly differ: one for each step is enough to choose from. */
const few = (all: OfferedModel[], keep?: OfferedModel) => {
  if (all.length < 6) return all
  const steps = new Map<string, OfferedModel>()
  for (const m of all) { const step = /^(?:UD-)?Q([2-8])(?:_K_(?:M|XL)|_0|_K)$/i.exec(m.name)?.[1]; if (step && (step !== '4' || !/_0$/.test(m.name))) steps.set(step, m) }
  const some = all.filter((m) => m === keep || (steps.get(/Q(\d)/i.exec(m.name)?.[1] ?? '') === m && !(keep && /Q(\d)/i.exec(keep.name)?.[1] === /Q(\d)/i.exec(m.name)?.[1])))
  return some.length > 1 ? some : all
}

const off = (s: ModelServer) => !!s.error && !s.own

function Find({ setup, servers, from, onFrom, memory: mine, downloads, onGet, onUse }: { setup?: boolean; servers: ModelServer[]; from?: string; onFrom(id: string): void; memory: MemoryInfo; downloads: Download[]; onGet(s: ModelServer, m: OfferedModel, name: string): void; onUse(ref: ModelRef): void }) {
  const server = servers.find((s) => s.id === from && !off(s)) ?? servers.find((s) => !off(s)) ?? servers[0]!, none = off(server)
  // What this computer has says nothing about a server on another one.
  const memory = server.elsewhere ? undefined : mine
  const [words, setWords] = useState(''), [list, setList] = useState<OfferedFamily[]>(), [problem, setProblem] = useState<string>(), [tag, setTag] = useState<string>(), [open, setOpen] = useState<string>(), [every, setEvery] = useState(false), [asked, setAsked] = useState<Record<string, OfferedModel[] | string>>({})
  const turn = useRef(0), [order, setOrder] = useState<'' | 'downloads' | 'small' | 'large'>(''), [fitting, setFitting] = useState(false)
  useEffect(() => { setList(undefined); setTag(undefined); setOpen(undefined); setAsked({}) }, [server.id])
  useEffect(() => {
    if (none) return
    const mine = ++turn.current, timer = setTimeout(() => {
      setProblem(undefined)
      api.findModels(server.id, words.trim()).then((l) => { if (mine === turn.current) setList(l) }, (e: Error) => { if (mine === turn.current) { setProblem(e.message); setList([]) } })
    }, words ? 350 : 0)
    return () => clearTimeout(timer)
  }, [server.id, words, none])
  const name = (f: OfferedFamily, m: OfferedModel) => (f.sizes?.length === 1 ? f.name : `${f.name} ${m.name}`)
  const show = (f: OfferedFamily) => {
    if (open === f.id) return setOpen(undefined)
    setOpen(f.id); setEvery(false)
    if (!f.sizes && !Array.isArray(asked[f.id])) api.modelSizes(server.id, f.id).then((s) => setAsked((x) => ({ ...x, [f.id]: s })), (e: Error) => setAsked((x) => ({ ...x, [f.id]: e.message })))
  }
  /** One button for a size, whatever has become of it. */
  const button = (f: OfferedFamily, m: OfferedModel, main?: boolean) => {
    const d = downloads.find((x) => x.providerId === server.id && x.id === m.id), here = has(server, m.id), room = !m.bytes || !memory || memory.disk.free > m.bytes + 5e8
    if (d?.state === 'running') return <span className="getting"><small>{d.total ? `${gb(d.done)} of ${gb(d.total)}` : 'Starting…'}</small><Bar d={d} /><button type="button" className="icon" aria-label={`Stop ${d.name}`} title="Stop. The next try goes on from here." onClick={() => void api.stopDownload(d.key)}><X /></button></span>
    if (here) return <Button type="button" onClick={() => onUse({ providerId: server.id, model: here.id })}>{setup ? 'Use' : 'New thread'}</Button>
    if (m.bytes && memory && fits(m.bytes, memory) === 'no') return <small className="dim">Too large for this computer</small>
    return <Button type="button" className={main ? 'primary' : ''} disabled={!room} title={room ? undefined : 'There is not enough room on the disk'} aria-label={`Get ${name(f, m)}`} onClick={() => onGet(server, m, name(f, m))}>Get</Button>
  }
  const line = (f: OfferedFamily) => {
    const sizes = f.sizes ?? (Array.isArray(asked[f.id]) ? asked[f.id] as OfferedModel[] : undefined), why = typeof asked[f.id] === 'string' ? asked[f.id] as string : undefined
    const taken = sizes?.find((m) => downloads.some((d) => d.providerId === server.id && d.id === m.id && d.state === 'running')) ?? sizes?.find((m) => has(server, m.id)), pick = taken ?? (sizes && (best(sizes, memory) ?? sizes[0])), many = !f.sizes || f.sizes.length > 1
    return <div key={f.id} className={`offer ${open === f.id ? 'open' : ''}`}>
      <div className="offer-line">
        <div className="about"><b translate="no">{f.name}</b><small>{f.about && <span>{f.about}</span>}{!f.about && [f.note, f.downloads && `${Intl.NumberFormat([], { notation: 'compact' }).format(f.downloads)} downloads`].filter(Boolean).join(' · ')}{f.tags?.includes('Pictures') && <span>, sees pictures</span>}</small></div>
        {pick && pick.bytes > 0 && <span className="weight">{gb(pick.bytes)}{slow(pick.bytes, memory) && <small className="slow">Slow here</small>}</span>}
        {pick ? button(f, pick, true) : <Button type="button" aria-expanded={open === f.id} onClick={() => show(f)}>Choose a size</Button>}
        {pick && many ? <button type="button" className="icon" aria-expanded={open === f.id} aria-label={`Other sizes of ${f.name}`} title="Other sizes" onClick={() => show(f)}><ChevronDown /></button> : <i className="icon-room" />}
      </div>
      {open === f.id && (why ? <p className="bad">{why}</p> : !sizes ? <small className="nothing">Looking at the sizes…</small> : !sizes.length ? <small className="nothing">It has no files that fit.</small>
        : <ul>{(every ? sizes : few(sizes, pick)).map((m) => { const first = best(sizes, memory); return <li key={m.id}><b>{m.bytes ? gb(m.bytes) : m.name}</b><small>{m === first ? (memory ? 'Recommended for this computer' : 'The usual choice') : !first || !m.bytes ? '' : m.bytes < first.bytes ? 'Smaller, less exact' : 'More exact, needs more memory'}</small><small className="quant" translate="no">{m.name}</small>{m.bytes > 0 && slow(m.bytes, memory) && <small className="slow">Slow here</small>}<span className="grow" />{button(f, m)}</li> })}{!every && few(sizes, pick).length < sizes.length && <li><Button type="button" kind="link" onClick={() => setEvery(true)}>{`All ${sizes.length} sizes`}</Button></li>}</ul>)}
    </div>
  }
  const tags = [...new Set(list?.flatMap((f) => f.tags ?? []))], shown = list?.filter((f) => !tag || !tags.includes(tag) || f.tags?.includes(tag))
  const sizeOf = (f: OfferedFamily) => { const all = f.sizes ?? (Array.isArray(asked[f.id]) ? asked[f.id] as OfferedModel[] : undefined); return all && (best(all, memory) ?? all[0])?.bytes }
  const first = order || fitting ? [] : suggest(shown ?? [], memory), rest = (shown ?? []).filter((f) => !first.includes(f) && !(fitting && memory && ((b) => b && fits(b, memory) === 'no')(sizeOf(f))))
  if (order) rest.sort((a, b) => (order === 'downloads' ? (b.downloads ?? 0) - (a.downloads ?? 0) : order === 'small' ? (sizeOf(a) ?? Infinity) - (sizeOf(b) ?? Infinity) : (sizeOf(b) ?? 0) - (sizeOf(a) ?? 0)))
  return <div className="find-models">
    <div className="shops" role="radiogroup" aria-label="For which server">{servers.map((s) => <button type="button" key={s.id} role="radio" aria-checked={s === server && !none} disabled={off(s)} title={off(s) ? s.error : undefined} onClick={() => onFrom(s.id)}>
      <span>For <b translate="no">{s.name}</b></span><small>{off(s) ? 'Not running' : s.source ? <>From {s.source}</> : ''}</small></button>)}</div>
    {none ? <p className="hint">Start one of these servers to get models for it, or let Zeroth run models, under "Your models".</p> : <><label className="find-box"><Search /><input type="search" autoFocus aria-label="Find a model" placeholder="Find a model" value={words} onChange={(e) => setWords(e.target.value)} /></label>
    {list && list.length > 1 && <div className="find-order">{memory && <label><input type="checkbox" checked={fitting} onChange={(e) => setFitting(e.target.checked)} /> Only what fits this computer</label>}<Pick label="Order" value={order} options={{ '': 'Suggested first', downloads: 'Most downloaded first', small: 'Smallest first', large: 'Largest first' }} onChange={(v) => setOrder(v as typeof order)} /></div>}
    {tags.length > 1 && <div className="chips"><Button type="button" aria-pressed={!tag || !tags.includes(tag)} onClick={() => setTag(undefined)}>All</Button>{tags.map((t) => <Button type="button" key={t} aria-pressed={t === tag} onClick={() => setTag(t)}>{t}</Button>)}</div>}
    <p className="hint">{!memory ? <>This server runs on <span translate="no">{server.elsewhere}</span>. Zeroth does not know its memory and disk, so check that a model fits there.</> : <span>{`${gb(memory.disk.free)} free on the disk.`}</span>}{memory && !memory.graphics.length && !memory.shared && <> Zeroth sees no graphics card here, so models run on the processor. Small ones are much quicker.</>}</p>
    {problem && <p className="bad" role="status">{problem}</p>}
    {!list && <small className="nothing">Searching…</small>}
    {list && !shown?.length && !problem && <small className="nothing">Nothing found.</small>}
    {first.length > 0 && <><h2>Good for this computer</h2>{first.map(line)}</>}
    {rest.length > 0 && <>{first.length > 0 && <h2>More models</h2>}{rest.map(line)}</>}</>}
  </div>
}
