import { Copy, Play, RotateCcw, Square, TriangleAlert, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState } from '../../shared/api'
import type { CodeServer, Preset, ApprovalMode, HelperTool, Memory, ModelRef, ReasoningEffort, Settings, VoiceTake } from '../../shared/types'
import type { ModelsByProvider } from './App'
import { api } from './api'
import { Button } from './Button'
import { choosePicture } from './picture'
import { EFFORTS } from './Composer'
import { GlobalKeys, Num, type PageProps, Pick, Row, Section, Sheet, Switch, Text, ModeDefault } from './SettingsParts'
import { SearchSettings } from './SearchSettings'
import { SHORTCUTS, combosOf } from './shortcuts'

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

export function ModelPick({ value, draft, models, usual = 'Same as the thread', onChange, label }: { value?: ModelRef; draft: Settings; models: ModelsByProvider; usual?: string; label?: string; onChange(m?: ModelRef): void }) {
  const all = draft.providers.flatMap((p) => (models[p.id]?.models ?? []).map((m): [string, string] => [`${p.id}\n${m.id}`, m.name ?? m.id])), now = value ? `${value.providerId}\n${value.model}` : ''
  return <Pick label={label} value={now} options={[['', usual], ...(now && !all.some(([k]) => k === now) ? [[now, value!.model] as [string, string]] : []), ...all]} onChange={(v) => { const [providerId, model] = v.split('\n'); onChange(model ? { providerId: providerId!, model } : undefined) }} />
}

const when = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
/** What was said lately, to hear, copy or try again. */
function Recordings({ on }: { on: boolean }) {
  const [takes, setTakes] = useState<VoiceTake[]>([]), [playing, setPlaying] = useState<string>(), [problem, setProblem] = useState<string>()
  const sound = useRef<HTMLAudioElement>(undefined)
  const load = useCallback(() => api.voiceTakes().then(setTakes, () => {}), [])
  useEffect(() => { void load(); return () => sound.current?.pause() }, [load])
  const act = (job: Promise<unknown>) => { setProblem(undefined); void job.catch((e: Error) => setProblem(e.message)).then(load) }
  const listen = async (id: string) => {
    sound.current?.pause()
    if (playing === id) return setPlaying(undefined)
    sound.current = new Audio(`data:audio/wav;base64,${await api.voiceSound(id)}`)
    sound.current.onended = () => setPlaying(undefined)
    setPlaying(id)
    await sound.current.play()
  }
  return (
    <>
      {!takes.length && <small className="nothing">{on ? 'Nothing yet.' : 'Recordings are not kept.'}</small>}
      {takes.map((t) => <Row key={t.id} label={<span translate={t.text ? 'no' : undefined}>{t.text || 'Recording saved'}</span>} note={t.error ? `${when(t.at)}: ${t.error}` : when(t.at)}>
        <button type="button" className="icon" aria-label={playing === t.id ? 'Stop' : 'Play'} title={playing === t.id ? 'Stop' : 'Play'} onClick={() => void listen(t.id).catch((e: Error) => setProblem(e.message))}>{playing === t.id ? <Square /> : <Play />}</button>
        {t.text ? <button type="button" className="icon" aria-label="Copy" title="Copy" onClick={() => void navigator.clipboard.writeText(t.text!)}><Copy /></button> : <Button icon={<RotateCcw />} type="button" onClick={() => act(api.voiceRetry(t.id))}>Try again</Button>}
        <button type="button" className="icon" aria-label="Delete" title="Delete" onClick={() => act(api.voiceForget(t.id))}><Trash2 /></button></Row>)}
      {problem && <small className="bad">{problem}</small>}
    </>
  )
}

/** Those that Whisper knows best, by their names in the language of the interface. */
const SPOKEN = 'af ar az be bg bs ca cs cy da de el en es et fa fi fr gl he hi hr hu hy id is it ja kk kn ko lt lv mi mk mr ms ne nl no pl pt ro ru sk sl sr sv sw ta th tl tr uk ur vi zh'.split(' ')
const spoken = (now?: string) => { const names = new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }); return [...new Set([...SPOKEN, ...(now ? [now] : [])])].map((c): [string, string] => { try { return [c, names.of(c) ?? c] } catch { return [c, c] } }).sort((a, b) => a[1].localeCompare(b[1])) }

export function Voice({ draft, set, onPage }: PageProps & { onPage(p: 'shortcuts'): void }) {
  const v = draft.voice, put = (p: Partial<typeof v>) => set({ voice: { ...v, ...p } })
  const [mics, setMics] = useState<[string, string][]>([]), [voices, setVoices] = useState<string[]>([]), [words, setWords] = useState(false)
  const look = useCallback(() => navigator.mediaDevices?.enumerateDevices().then((l) => setMics(l.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default').map((d, i): [string, string] => [d.deviceId, d.label || `Microphone ${i + 1}`])), () => {}), [])
  useEffect(() => {
    void look()
    const own = () => setVoices(speechSynthesis.getVoices().map((x) => x.name))
    own()
    speechSynthesis.addEventListener('voiceschanged', own)
    return () => speechSynthesis.removeEventListener('voiceschanged', own)
  }, [look])
  const say = draft.voiceServer, speech = draft.speechServer
  const names = say.url ? ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'] : voices
  return (
    <>
      <Section title="General">
        <Row label="Speech server" note="Turns what you say into text. The recording goes to this address only. Empty hides the microphone."><Text value={speech.url} placeholder="http://localhost:8080" onChange={(url) => set({ speechServer: { ...speech, url: url.trim() } })} />
          <Pick label="Kind of speech server" value={speech.api} options={{ 'whisper.cpp': 'whisper.cpp', openai: 'OpenAI interface' }} onChange={(kind: 'openai' | 'whisper.cpp') => set({ speechServer: { ...speech, api: kind } })} /></Row>
        {speech.api === 'openai' && <Row label="Speech model"><Text value={speech.model ?? ''} placeholder="whisper-1" onChange={(m) => set({ speechServer: { ...speech, model: m.trim() || undefined } })} /></Row>}
        <Row label="Microphone" note="For messages and conversations"><Pick value={v.microphone} options={[['', 'The one of the system'], ...(v.microphone && !mics.some(([id]) => id === v.microphone) ? [[v.microphone, 'Not connected'] as [string, string]] : []), ...mics]} onChange={(microphone) => put({ microphone })} /></Row>
        <Row label="Spoken language" note="Naming it helps with short messages"><Pick value={speech.language ?? ''} options={[['', 'Found out by the server'], ...spoken(speech.language)]} onChange={(l) => set({ speechServer: { ...speech, language: l || undefined } })} /></Row>
      </Section>
      <Section title="Spoken conversation" note="You talk, the agent works, and its reply is read out.">
        <Row label="Server that speaks" note="With the OpenAI interface. If empty, a voice of this computer reads."><Text value={say.url} placeholder="A voice of this computer" onChange={(url) => set({ voiceServer: { ...say, url: url.trim() } })} /></Row>
        {say.url && <Row label="Model that speaks"><Text value={say.model ?? ''} placeholder="tts-1" onChange={(m) => set({ voiceServer: { ...say, model: m.trim() || undefined } })} /></Row>}
        <Row label="Voice" note={names.length ? undefined : 'This computer has no voices of its own.'}>
          {say.url && <Text label="Name of the voice" value={say.voice ?? ''} placeholder="alloy" onChange={(x) => set({ voiceServer: { ...say, voice: x.trim() || undefined } })} />}
          <Pick label="Voice from the list" value={names.includes(say.voice ?? '') ? say.voice! : ''} options={[['', say.voice && !names.includes(say.voice) ? 'Your own' : 'Usual'], ...names.map((x): [string, string] => [x, x])]} onChange={(voice) => set({ voiceServer: { ...say, voice: voice || undefined } })} /></Row>
        <Row label="Speed of the voice"><Num min={0.5} max={2} unit="times" value={v.speed} onChange={(speed) => put({ speed })} /></Row>
        <Row label="Speaking over it" note="Ends the reply and listens to you. Switch it off if the agent interrupts itself, as can happen without headphones."><Switch on={v.interrupt} onChange={(interrupt) => put({ interrupt })} /></Row>
        <Row label="Answer permissions by voice" note="“Yes” allows once, “no” refuses. Whoever is heard by the microphone can answer."><Switch on={v.approve} onChange={(approve) => put({ approve })} /></Row>
        <Row label="Show what is said"><Switch on={v.captions} onChange={(captions) => put({ captions })} /></Row>
        <Row label="What you can say" note="“Look at my screen” adds a picture of the window in front. “Switch to …”, “new chat”, “what is running”, “stop” and “goodbye” are for the app itself." />
        <Row label="Start a spoken conversation from anywhere" note="Works while another program is in front"><GlobalKeys value={v.hotkey} onChange={(hotkey) => put({ hotkey })} /></Row>
      </Section>
      <Section title="Speaking a message">
        <Row label="Shortcut for speaking" note={`${SHORTCUTS.dictate[0]}; change it with the other shortcuts`}><Button type="button" onClick={() => onPage('shortcuts')}>{combosOf('dictate', draft.shortcuts)[0] ?? 'None'}</Button></Row>
        <Row label="Show the words while I speak" note="Asks the server again every few seconds"><Switch on={v.live} onChange={(live) => put({ live })} /></Row>
        <Row label="Turn other programs down" note="While you speak. On a Mac everything, and only while you dictate."><Switch on={v.lower} onChange={(lower) => put({ lower })} /></Row>
      </Section>
      <Section title="Recent recordings" note="The last 20, on this computer only" actions={<Switch label="Keep recordings" on={v.keep} onChange={(keep) => { put({ keep }); if (!keep) void api.voiceForget('all') }} />}><Recordings key={String(v.keep)} on={v.keep} /></Section>
      <Section><Row label="Dictionary" note="Names and terms that the speech server should recognise"><Button type="button" onClick={() => setWords(true)}>Manage</Button></Row></Section>
      {words && <Sheet title="Dictionary" note="One word or name per line, spelled the way you want it." onClose={() => setWords(false)}><Text label="Words" lines={10} value={v.words.join('\n')} placeholder={'zeroth\nllama.cpp'} onChange={(t) => put({ words: lines(t) })} /></Sheet>}
    </>
  )
}

const SAMPLING: [keyof Preset & ('temperature' | 'topP' | 'topK' | 'minP' | 'repeatPenalty'), string, string, number][] = [['temperature', 'Temperature', 'Higher is more varied', 2], ['topP', 'Top P', 'Leaves out unlikely words', 1], ['topK', 'Top K', 'How many words it chooses from', 1000], ['minP', 'Min P', 'Leaves out words far less likely than the best one', 1], ['repeatPenalty', 'Repeat penalty', '1 is none', 2]]
/** Instructions and sampling under one name, to choose for a thread in its + menu. */
function PresetsPart({ draft, set }: PageProps) {
  const [open, setOpen] = useState<{ at: number; p: Preset }>(), [problem, setProblem] = useState<string>(), list = draft.presets
  const edit = (p: Partial<Preset>) => { setProblem(undefined); setOpen((o) => o && { ...o, p: { ...o.p, ...p } }) }
  const save = () => {
    const { at, p } = open!, name = p.name.trim()
    if (!name || list.some((x, i) => i !== at && x.name === name)) return setProblem(name ? 'There is one with this name.' : 'It needs a name.')
    set({ presets: at < list.length ? list.with(at, { ...p, name }) : [...list, { ...p, name }] }); setOpen(undefined)
  }
  return <Section title="Presets" note="Instructions and sampling under one name. Choose one for a thread in its + menu; it holds from the next message on." actions={<Button type="button" onClick={() => setOpen({ at: list.length, p: { name: '' } })}>Add</Button>}>
    {!list.length && <small className="nothing">None yet.</small>}
    {list.map((p, i) => <Row key={p.name} label={<span translate="no">{p.name}</span>} note={<span translate="no">{p.instructions?.slice(0, 120)}</span>}><Button type="button" aria-label={`Change ${p.name}`} onClick={() => setOpen({ at: i, p })}>Change</Button></Row>)}
    {open && <Sheet title="Preset" onClose={() => setOpen(undefined)} actions={<>{open.at < list.length && <Button type="button" kind="danger" onClick={() => { set({ presets: list.filter((_, i) => i !== open.at) }); setOpen(undefined) }}>Remove</Button>}{problem && <small className="bad grow">{problem}</small>}<Button type="button" kind="primary" onClick={save}>Save</Button></>}>
      <Row label="Name"><input aria-label="Name of the preset" value={open.p.name} placeholder="Careful reviewer" onChange={(e) => edit({ name: e.target.value })} /></Row>
      <Row below label="Instructions"><textarea rows={5} aria-label="Instructions of the preset" value={open.p.instructions ?? ''} placeholder="Answer in short sentences, and doubt what you read." onChange={(e) => edit({ instructions: e.target.value || undefined })} /></Row>
      {SAMPLING.map(([k, label, note, max]) => <Row key={k} label={label} note={note}><Text number value={open.p[k] === undefined ? '' : String(open.p[k])} placeholder="As for the model" onChange={(t) => { const n = Number(t.trim().replace(',', '.')); edit({ [k]: t.trim() && Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : undefined }) }} /></Row>)}
    </Sheet>}
  </Section>
}
function LanguageServersPart({ draft, set }: PageProps) {
  const [list, setList] = useState<CodeServer[]>([]), { on, off } = draft.codeServers
  useEffect(() => void api.codeServers().then(setList, () => {}), [])
  return (
    <Section title="Language servers" note="They know where a name in the code is defined and used. What is not on this computer has to be installed first." actions={<Switch label="Language servers" on={on} onChange={(v) => set({ codeServers: { on: v, off } })} />}>
      {on && list.toSorted((a, b) => Number(b.installed) - Number(a.installed)).map((s) => <Row key={s.name} label={<span translate="no">{s.name}</span>} note={<span translate="no">{s.languages}</span>}>
        {s.installed ? <Switch label={s.name} on={!off.includes(s.name)} onChange={(v) => set({ codeServers: { on, off: v ? off.filter((x) => x !== s.name) : [...off, s.name] } })} /> : <small>Not installed</small>}
      </Row>)}
    </Section>
  )
}
export function Configuration({ draft, set, state, models }: PageProps & { state: AppState; models: ModelsByProvider }) {
  const [scope, setScope] = useState('')
  const [tools, setTools] = useState<HelperTool[]>(), [busy, setBusy] = useState<string>(), [said, setSaid] = useState<string>()
  const known = [...new Set([...Object.keys(draft.projects), ...draft.recentWorkspaces])]
  const own = draft.projects[scope] ?? { actions: [] }, change = (p: Partial<typeof own>) => set({ projects: { ...draft.projects, [scope]: { ...own, ...p } } })
  const number = (key: 'requestTimeoutSec' | 'goalMaxTurns' | 'compactAt' | 'retries' | 'instructionLimit', min: number, unit: string) => <Num min={min} unit={unit} value={draft[key]} onChange={(n) => set({ [key]: n })} />
  const act = (what: string, job: () => Promise<string>) => { setBusy(what); setSaid(undefined); void job().then(setSaid, (e: Error) => setSaid(e.message)).finally(() => setBusy(undefined)) }
  const check = async () => { const list = await api.helperTools(); setTools(list); const gone = list.filter((t) => !t.version).map((t) => t.name); return gone.length ? `Missing: ${gone.join(', ')}.` : 'Everything is there.' }
  const image = draft.imageServer
  return (
    <>
      {!!state.unknown.length && <div className="warning"><TriangleAlert /><p>The settings file has names that mean nothing here. Check them for spelling mistakes: {state.unknown.map((u, i) => <span key={u}>{i > 0 && ', '}<code>{u}</code></span>)}</p></div>}
      {!!state.managed?.length && <div className="warning"><TriangleAlert /><p>An administrator decided these for this computer, so changes to them do not last: {state.managed.map((u, i) => <span key={u}>{i > 0 && ', '}<code>{u}</code></span>)}</p></div>}
      {!state.sandbox && <div className="warning"><TriangleAlert /><p>There is no sandbox on this system, so every command asks for approval first. On Linux it needs the program bubblewrap.</p></div>}
      <Section title="Where these hold">
        <Row label="Holds for"><Pick value={scope} options={[['', 'All projects'], ...known.map((k): [string, string] => [k, k.split(/[\\/]/).pop()!])]} onChange={(v) => setScope(v)} /></Row>
        <Row label="Settings file" note={scope ? `${scope}/.agents/settings.json. It goes along with the project, and can only make it stricter.` : `${state.dataDir}/settings.json. Changes made there hold as soon as the file is saved.`}><Button type="button" onClick={() => void api.showData('settings', scope || undefined).catch((e: Error) => setSaid(e.message))}>Open</Button></Row>
      </Section>
      <Section title="New threads">
        <Row label="Permissions" note="When the agent asks, and what its commands can reach">
          {scope ? <ModeDefault draft={draft} usual="As for all projects" mode={own.approvalMode} profile={own.profile} onChange={(approvalMode, profile) => change({ approvalMode, profile })} />
            : <ModeDefault draft={draft} mode={draft.defaultApprovalMode} profile={draft.defaultProfile} onChange={(m, defaultProfile) => set({ defaultProfile, ...(m && { defaultApprovalMode: m }) })} />}</Row>
        <Row label="Model"><ModelPick {...{ draft, models }} usual={scope ? 'As for all projects' : 'The one picked last'} value={scope ? own.model : draft.defaultModel} onChange={(m) => (scope ? change({ model: m }) : set({ defaultModel: m }))} /></Row>
        <Row label="Reasoning effort" note="How much the model thinks before it answers">
          {scope ? <Pick value={own.effort ?? ''} options={{ '': 'As for all projects', ...EFFORTS }} onChange={(v) => change({ effort: (v || undefined) as ReasoningEffort | undefined })} />
            : <Pick value={draft.defaultEffort} options={EFFORTS} onChange={(defaultEffort: ReasoningEffort) => set({ defaultEffort })} />}</Row>
        <Row label="Length of answers" note="How much the agent says at the end">
          {scope ? <Pick value={own.verbosity === undefined ? 'all' : own.verbosity} options={{ all: 'As for all projects', '': 'Up to the model', low: 'Short', high: 'Detailed' }} onChange={(v) => change({ verbosity: v === 'all' ? undefined : v as Settings['verbosity'] })} />
            : <Pick value={draft.verbosity} options={{ '': 'Up to the model', low: 'Short', high: 'Detailed' }} onChange={(verbosity: Settings['verbosity']) => set({ verbosity })} />}</Row>
      </Section>
      {!scope && <>
        <Section title="Web and pictures">
          <SearchSettings draft={draft} set={set} onError={setSaid} />
          <Row label="Picture server" note="Lets the agent make pictures"><Text value={image.url} placeholder="http://localhost:7860" onChange={(url) => set({ imageServer: { ...image, url: url.trim() } })} />
            <Pick label="Kind of picture server" value={image.api} options={{ openai: 'OpenAI interface', a1111: 'Stable Diffusion WebUI' }} onChange={(k: 'openai' | 'a1111') => set({ imageServer: { ...image, api: k } })} /></Row>
          {image.api === 'openai' && <Row label="Picture model"><Text value={image.model ?? ''} placeholder="Chosen by the server" onChange={(m) => set({ imageServer: { ...image, model: m.trim() || undefined } })} /></Row>}
        </Section>
        <Section title="Limits">
          <Row label="Context limit" note="The most a thread may hold, in tokens. Empty uses all that the model server offers."><Text number value={draft.contextLimit ? String(draft.contextLimit) : ''} placeholder="As the server has it" onChange={(t) => set({ contextLimit: Number(t) ? Math.max(4096, Math.round(Number(t))) : 0 })} /></Row>
          <Row label="Condense earlier messages at" note="How full the context is when the agent sums up what came before">{number('compactAt', 20, '%')}</Row>
          <Row below label="How to sum up" note="Your own words for the summary; the usual ones when empty"><Text lines={3} value={draft.compactPrompt} placeholder="For example: Keep all decisions, file names and open questions." onChange={(compactPrompt) => set({ compactPrompt })} /></Row>
          <Row label="Check goals separately" note="A second request confirms that a goal is really met"><Switch on={draft.goalJudge} onChange={(goalJudge) => set({ goalJudge })} /></Row>
          <Row label="Continuations of a goal" note="Before the agent stops and leaves it to you">{number('goalMaxTurns', 1, 'times')}</Row>
          <Row label="Give up after silence" note="When the model server sends nothing for so long">{number('requestTimeoutSec', 30, 'seconds')}</Row>
          <Row label="Try again" note="When the model server does not answer; 0 is never">{number('retries', 0, 'times')}</Row>
        </Section>
        <Section title="Connections of the app">
          <Row label="Proxy" note="For model servers, MCP servers and lists of plugins; not for localhost"><Text value={draft.proxy} placeholder="http://proxy.example:3128" onChange={(proxy) => set({ proxy: proxy.trim() })} /></Row>
          <Row label="Further certificates" note="A file in PEM format, for servers with certificates of your own"><Text value={draft.certificates} placeholder="/etc/ssl/own-ca.pem" onChange={(certificates) => set({ certificates: certificates.trim() })} /></Row>
          <Row label="Send timings to" note="A collector of your own that takes OpenTelemetry over http; nothing is sent without an address"><Text value={draft.telemetry.url} placeholder="http://localhost:4318" onChange={(url) => set({ telemetry: { ...draft.telemetry, url: url.trim() } })} /></Row>
          {draft.telemetry.url && <Row label="With contents" note="Also arguments and results of tools, and titles"><Switch on={draft.telemetry.content} onChange={(content) => set({ telemetry: { ...draft.telemetry, content } })} /></Row>}
        </Section>
        <PresetsPart {...{ draft, set }} />
      <LanguageServersPart {...{ draft, set }} />
        <Section title="Programs for the agent">
          <Row label="Commands find Node.js and Python" note="Those that Zeroth fetched, if your computer has none"><Switch on={draft.helpers} onChange={(helpers) => set({ helpers })} /></Row>
          <Row label="Check these programs" note={busy === 'check' ? 'Looking…' : said ?? 'Looks for what agents often need'}><Button type="button" disabled={!!busy} onClick={() => act('check', check)}>Check</Button></Row>
          {tools && <table className="site-rules"><tbody>{tools.map((t) => <tr key={t.name}><td>{t.name}</td><td>{t.version ?? (t.path ? 'Does not start' : 'Missing')}</td><td><code title={t.path}>{t.path}</code></td></tr>)}</tbody></table>}
          <Row label="Fetch them" note="Downloads Node.js from nodejs.org and Python from GitHub, about 80 MB, into a folder of their own. Nothing else on this computer changes.">
            {tools?.some((t) => t.own) && <Button type="button" disabled={!!busy} onClick={() => act('remove', async () => { await api.changeHelpers('remove'); await check(); return 'Removed.' })}>Remove</Button>}
            <Button type="button" disabled={!!busy} onClick={() => act('install', async () => { await api.changeHelpers('install'); return check() })}>{busy === 'install' ? 'Fetching…' : tools?.some((t) => t.own) ? 'Fetch again' : 'Fetch'}</Button></Row>
        </Section>
      </>}
    </>
  )
}

const TONES = { '': 'Usual', professional: 'Professional', friendly: 'Friendly', candid: 'Candid', quirky: 'Quirky', efficient: 'Efficient', nerdy: 'Nerdy', cynical: 'Cynical' }
function ModelText({ value, providers, onChange }: { value?: ModelRef; providers: string[]; onChange(m?: ModelRef): void }) {
  const [all, setAll] = useState<[string, string][]>([])
  useEffect(() => { void Promise.all(providers.map((p) => api.listModels(p).then((l) => l.map((m): [string, string] => [`${p}\n${m.id}`, m.id]), () => []))).then((l) => setAll(l.flat())) }, [providers.join()])
  const now = value ? `${value.providerId}\n${value.model}` : ''
  return <Pick label="Model" value={now} options={[['', 'Of the thread'], ...(now && !all.some(([k]) => k === now) ? [[now, value!.model] as [string, string]] : []), ...all]} onChange={(v) => { const [providerId, model] = v.split('\n'); onChange(model ? { providerId: providerId!, model } : undefined) }} />
}
const MORE = { '': 'Usual', more: 'More', less: 'Less' }
export function Personalization({ draft, set, notes = false }: PageProps & { notes?: boolean }) {
  const m = draft.memories, put = (p: Partial<typeof m>) => set({ memories: { ...m, ...p } }), s = draft.style, style = (p: Partial<typeof s>) => set({ style: { ...s, ...p } })
  const [list, setList] = useState<Memory[]>([]), [open, setOpen] = useState(notes), [writing, setWriting] = useState(false)
  const [problem, setProblem] = useState<string>(), [busy, setBusy] = useState(false)
  const load = () => api.memories().then(setList, (e: Error) => setProblem(e.message))
  useEffect(() => { void load() }, [])
  const change = (c: Parameters<typeof api.changeMemories>[0]) => void api.changeMemories(c).then(load, (e: Error) => setProblem(e.message))
  const describe = () => { setBusy(true); setProblem(undefined); void api.describeWriting().then((writing) => style({ writing, useWriting: true }), (e: Error) => setProblem(e.message)).finally(() => setBusy(false)) }
  const more = (k: 'warmth' | 'enthusiasm' | 'emoji' | 'lists', label: string, note: string) => <Row label={label} note={note}><Pick value={s[k]} options={MORE} onChange={(v: (typeof s)[typeof k]) => style({ [k]: v })} /></Row>
  return (
    <>
      <Section title="Memory" note="Notes from earlier threads. They stay on this computer; /memories off keeps a thread out of it.">
        <Row label="Give new threads the notes"><Switch on={m.use} onChange={(use) => put({ use })} /></Row>
        <Row label="Make notes from finished threads" note="Your model writes down what is worth knowing later, when a thread was quiet for 20 minutes and no agent is working"><Switch on={m.create} onChange={(create) => put({ create })} /></Row>
        <Row label="Notes from threads with outside tools" note="Also when the browser, web search or MCP servers brought in text of other people"><Switch on={m.tools} disabled={!m.create} onChange={(tools) => put({ tools })} /></Row>
        {m.create && <><Row label="Look at a thread once it was quiet for"><Num min={5} max={10080} unit="minutes" value={m.idle} onChange={(idle) => put({ idle })} /></Row>
          <Row label="Leave older threads alone"><Num min={1} max={365} unit="days" value={m.days} onChange={(days) => put({ days })} /></Row>
          <Row label="Merge notes that say the same" note="Once a week, when there are more than 20"><Switch on={m.tidy} onChange={(tidy) => put({ tidy })} /></Row>
          <Row label="Model that writes the notes" note="Empty is the one of the thread, whose memory of the conversation is then used again"><ModelText value={m.model} onChange={(model) => put({ model })} providers={draft.providers.map((p) => p.id)} /></Row></>}
        <Row label="Delete notes that no thread was given for" note="0 keeps them"><Num min={0} max={60} unit="months" value={m.forget} onChange={(forget) => put({ forget })} /></Row>
        <Row label="Notes" note={list.length ? `${list.length} kept` : 'None yet'}><Button type="button" onClick={() => setOpen(true)}>Manage</Button></Row>
        <Row label="Delete all notes"><Button type="button" kind="danger" disabled={!list.length} onClick={() => { if (confirm('Delete all notes?')) change({ clear: true }) }}>Delete</Button></Row>
      </Section>
      <Section title="Your instructions"><Row below label="Your instructions" note="Added to every thread, next to the AGENTS.md files of the project"><Text lines={8} value={draft.instructions} placeholder="For example: Answer briefly. Use pnpm, never npm." onChange={(instructions) => set({ instructions })} /></Row>
        <Row label="Other names for AGENTS.md" note="Read where a folder has no AGENTS.md"><Text value={draft.instructionNames.join(', ')} placeholder="CLAUDE.md" onChange={(t) => set({ instructionNames: t.split(/[\s,]+/).filter(Boolean) })} /></Row>
        <Row label="Most that instructions may hold" note="Longer ones are cut in the middle"><Num min={1000} unit="characters" value={draft.instructionLimit} onChange={(instructionLimit) => set({ instructionLimit })} /></Row>
        <small className="nothing">Instructions for all projects can also stand in <code>~/.agents/AGENTS.md</code>. A line that is only <code>@other.md</code> is replaced by that file.</small></Section>
      <Section title="How it talks" note="Holds from the next message of each thread on.">
        <Row label="Tone" note="The overall manner of its replies"><Pick value={s.tone} options={TONES} onChange={(tone) => style({ tone })} /></Row>
        {more('warmth', 'Warmth', 'How friendly it sounds')}{more('enthusiasm', 'Enthusiasm', 'How excited it sounds')}{more('emoji', 'Emoji', 'How many it uses')}{more('lists', 'Headings and lists', 'Instead of plain paragraphs')}
      </Section>
      <Section title="Writing">
        <Row label="Write like me" note="For texts that you send or publish. The description comes from messages you wrote here; you can change it."><Button type="button" onClick={() => setWriting(true)}>Description</Button><Switch on={s.useWriting} onChange={(useWriting) => { style({ useWriting }); if (useWriting && !s.writing) setWriting(true) }} /></Row>
      </Section>
      <Section title="Photos of you" note="For pictures that show you. The agent uses them only when you ask to be in a picture, and they go to your picture server and nowhere else." actions={<Button type="button" disabled={draft.photos.length >= 6} onClick={() => choosePicture(1024, (image) => { let n = draft.photos.length + 1; while (draft.photos.some((p) => p.name === `me ${n}`)) n++; set({ photos: [...draft.photos, { name: `me ${n}`, image }] }) }, true)}>Add</Button>}>
        {!draft.photos.length && <small className="nothing">{draft.imageServer.url ? 'None yet.' : 'None yet. Making pictures needs a picture server, under Configuration.'}</small>}
        {draft.photos.map((p, i) => <Row key={i} label={<img className="own-photo" src={p.image} alt="" />}><Text label="Name" value={p.name} onChange={(name) => set({ photos: draft.photos.map((x, n) => (n === i ? { ...x, name: name.replace(/["\n]/g, '').slice(0, 40) } : x)) })} /><Button type="button" onClick={() => set({ photos: draft.photos.filter((_, n) => n !== i) })}>Remove</Button></Row>)}
      </Section>
      {problem && <small className="bad">{problem}</small>}
      {open && <Sheet title="Notes" onClose={() => setOpen(false)}>
        <form className="row" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); change({ add: { text: String(f.get('text')), project: String(f.get('project')) || undefined } }); e.currentTarget.reset() }}>
          <input name="text" className="grow" aria-label="New note" placeholder="Tests need the database running" required /><select name="project" aria-label="Where"><option value="">everywhere</option>{draft.recentWorkspaces.map((w) => <option key={w} value={w}>{w}</option>)}</select><Button>Add</Button></form>
        {!list.length && <small>None yet.</small>}
        {list.map((x) => <div className="note" key={x.id}><textarea rows={2} aria-label="Note" defaultValue={x.text} onBlur={(e) => { if (e.target.value.trim() !== x.text) change({ edit: { id: x.id, text: e.target.value } }) }} /><small title={x.project}>{x.project ? x.project.split(/[\\/]/).pop() : 'Everywhere'}, {new Date(x.at).toLocaleDateString()}</small><Button onClick={() => change({ remove: x.id })}>Delete</Button></div>)}
      </Sheet>}
      {writing && <Sheet title="How you write" note="Your model reads your own messages to describe this. Only the description is kept." onClose={() => setWriting(false)} actions={<Button type="button" disabled={busy} onClick={describe}>{busy ? 'Reading…' : s.writing ? 'Describe again' : 'Describe from my messages'}</Button>}>
        <Text label="Description" lines={9} value={s.writing} placeholder="Short sentences. No exclamation marks." onChange={(writing) => style({ writing })} />
        {problem && <small className="bad">{problem}</small>}
      </Sheet>}
    </>
  )
}
