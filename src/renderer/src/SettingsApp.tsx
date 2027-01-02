import { Copy, Download, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AppState } from '../../shared/api'
import { NAME } from '../../shared/brand'
import type { ApprovalMode, Colours, FontStyle, ReasoningEffort, Settings, UpdateInfo } from '../../shared/types'
import { api, bridge } from './api'
import { Button } from './Button'
import { EFFORTS } from './Composer'
import { names } from './i18n'
import { PRESETS, type Theme, colourMode, readTheme } from './look'
import { Pet } from './Pet'
import { ModeDefault } from './SettingsParts'
import { FolderPick, GlobalKeys, Num, type PageProps, Pick, Row, Section, Segments, Sheet, Slider, Switch, Text } from './SettingsParts'
import { GROUPS, SHORTCUTS, type ShortcutId, combosOf, comboOf } from './shortcuts'
import { SOUNDS, play } from './sounds'
import { contextShown } from './StatusLine'

const EDITORS: Record<string, string> = { '': 'None', 'code -g {file}:{line}': 'VS Code', 'codium -g {file}:{line}': 'VSCodium', 'cursor -g {file}:{line}': 'Cursor', 'zed {file}:{line}': 'Zed', 'subl {file}:{line}': 'Sublime Text', 'idea --line {line} {file}': 'IntelliJ IDEA' }

function Updates({ url, onUrl }: { url: string; onUrl(v: string): void }) {
  const [info, setInfo] = useState<UpdateInfo>(), [said, setSaid] = useState<string>(), [busy, setBusy] = useState(false), [system, setSystem] = useState<string>()
  useEffect(() => { void api.updatedBy().then(setSystem, () => {}) }, [])
  useEffect(() => bridge.onEvent((e) => { if (e.type === 'update') setInfo(e.info); else if (e.type === 'update-progress') setSaid(`${Math.round(e.done / 1e6)} MB so far`) }), [])
  const act = (job: () => Promise<string | undefined>) => { setBusy(true); setSaid(undefined); void job().then(setSaid, (e: Error) => setSaid(e.message)).finally(() => setBusy(false)) }
  if (system) return <Row label="New versions" note={<>They come with the updates of your system, or with <code translate="no">{system}</code></>} />
  return <>
    <Row label="New versions" note="Where the packages of Zeroth are published. Looked at once a day; empty means never."><Text value={url} placeholder="https://…" onChange={(v) => onUrl(v.trim())} />
      <Button type="button" disabled={busy || !url} onClick={() => act(async () => { const i = await api.checkUpdate(); setInfo(i); return i.version ? undefined : `${i.current} is the newest.` })}>Look now</Button></Row>
    {info?.version && <Row below label={`${info.version} is there`} note={info.available ? 'It is checked, then opened. Your system installs it, and asks you.' : 'There is no package of it for this computer.'}>
      {info.notes && <p className="release-notes" translate="no">{info.notes}</p>}
      {info.available && <Button type="button" kind="primary" disabled={busy} onClick={() => act(async () => { await api.getUpdate(); return 'The package was opened. Close Zeroth if the installation asks for it.' })}>Download and open{info.size ? ` (${Math.round(info.size / 1e6)} MB)` : ''}</Button>}</Row>}
    {said && <small className="nothing">{said}</small>}
  </>
}

export function General({ draft, set, state }: PageProps & { state: AppState }) {
  const [custom, setCustom] = useState(!(draft.editor in EDITORS)), [licences, setLicences] = useState<string>()
  const [levels, setLevels] = useState(false)
  const full = draft.defaultApprovalMode === 'full'
  return (
    <>
      <Section title="Permissions">
        <Row label="Default permissions" note={full ? 'New threads ask for nothing at the moment.' : 'Other than the projects with a choice of their own. You can change it in each thread.'}>
          <ModeDefault {...{ draft }} mode={draft.defaultApprovalMode} profile={draft.defaultProfile} onChange={(m, defaultProfile) => set({ defaultProfile, ...(m && { defaultApprovalMode: m }) })} /></Row>
        <Row label="Full access" note="Offers a choice in threads that lets the agent run anything on this computer, with the network and without asking. Files can be lost or leak that way. Switched off, threads and projects that have it go back to the default.">
          <Switch on={draft.fullAccess} onChange={(fullAccess) => set({ fullAccess, ...(!fullAccess && full && { defaultApprovalMode: 'review' }) })} /></Row>
      </Section>
      <Section title="General">
        <Row label="Folder for new projects" note="A project made with only a name gets a folder in it"><FolderPick value={draft.projectsFolder} usual={`${NAME}, in your home folder`} onPick={api.pickFolder} onChange={(projectsFolder) => set({ projectsFolder })} /></Row>
        <Row label="Folder for chats without a project" note="Each chat gets a folder in it for its files"><FolderPick value={draft.chatsFolder} usual={`${state.dataDir}/chats`} onPick={api.pickFolder} onChange={(chatsFolder) => set({ chatsFolder })} /></Row>
        <Row label="Terminals open" note="At the bottom they can stand side by side"><Pick value={draft.terminals} options={{ side: 'In the side panel', bottom: 'Across the bottom' }} onChange={(terminals: Settings['terminals']) => set({ terminals })} /></Row>
        <Row label="Open files in" note="Where a click on a file in a thread leads"><Pick value={draft.openFiles} options={{ here: 'The side panel', editor: 'Your editor', system: 'The file manager' }} onChange={(openFiles: Settings['openFiles']) => set({ openFiles })} /></Row>
        <Row label="Editor" note="Opens files at the right line">
          {custom && <Text label="Editor command" value={draft.editor} placeholder="my-editor --line {line} {file}" onChange={(editor) => set({ editor })} />}
          <Pick value={custom ? 'custom' : draft.editor} options={{ ...EDITORS, custom: 'Other command' }} onChange={(v) => { setCustom(v === 'custom'); if (v !== 'custom') set({ editor: v }) }} /></Row>
        <Language {...{ draft, set }} />
        <Row label="Start screen" note="What you see when Zeroth starts"><Pick value={draft.startScreen} options={{ last: 'The last thread', new: 'A new thread' }} onChange={(startScreen: Settings['startScreen']) => set({ startScreen })} /></Row>
        <Row label="Layout" note="The simple one leaves out what is only for code"><Pick value={draft.layout} options={{ full: 'Everything', simple: 'Simple' }} onChange={(layout: Settings['layout']) => set({ layout })} /></Row>
        <Row label="Side panel over the whole width" note="Opens files, pages and changes in full view"><Switch on={draft.fullView} onChange={(fullView) => set({ fullView })} /></Row>
        <Row label="Keep the computer awake" note="While an agent is working"><Switch on={draft.preventSleep} onChange={(preventSleep) => set({ preventSleep })} /></Row>
        <Row label="Keep running in the tray" note="When the window is closed, so that tasks and schedules go on. Without this, closing the window quits."><Switch on={draft.keepRunning} onChange={(keepRunning) => set({ keepRunning })} /></Row>
        <Row label="Archive quiet threads" note="Puts threads away that nobody used for a while. Pinned ones stay."><Pick value={draft.archiveAfter} options={[[0, 'Never'], [7, 'After a week'], [30, 'After a month'], [90, 'After three months'], [365, 'After a year']]} onChange={(archiveAfter) => set({ archiveAfter })} /></Row>
        <Row label="Pack old threads" note="Saves disk space for threads that were quiet for a month"><Switch on={draft.compressHistory} onChange={(compressHistory) => set({ compressHistory })} /></Row>
        <Row label="Reasoning levels on offer" note="Which ones the message box lists. Not every model knows all of them."><Button type="button" onClick={() => setLevels(true)}>{`${draft.efforts.length} selected`}</Button></Row>
        <Row label="Keep going" note="In every thread the agent goes on by itself while its plan has open steps, up to the limit for goals. The + menu has the same for one thread, also without a plan."><Switch on={draft.persistent} onChange={(persistent) => set({ persistent })} /></Row>
        <Row label="Messages between threads" note="Agents can ask other threads of their project, and get an answer. You are asked before the first message, unless you named the thread with @."><Switch on={draft.threadMessages} onChange={(threadMessages) => set({ threadMessages })} /></Row>
        <Row label="Stop when it goes in circles" note="A model that repeats the same steps or words is told so, and stopped if it goes on"><Switch on={draft.stopCircles} onChange={(stopCircles) => set({ stopCircles })} /></Row>
        <Row label="Wait for answers" note="After this the agent decides by itself what it asked"><Pick value={String(draft.questionMinutes)} options={{ 0: 'As long as it takes', 2: '2 minutes', 10: '10 minutes', 60: 'An hour' }} onChange={(m) => set({ questionMinutes: Number(m) })} /></Row>
        <Row label="Open what was made" note="Shows a page, document or picture beside the thread when a run made one"><Switch on={draft.openMade} onChange={(openMade) => set({ openMade })} /></Row>
        <Row label="Recap of quiet threads" note="Reminds you where things stand when you come back. The model writes it once a thread with three or more messages from you, or with a long run, has been quiet."><Pick value={draft.recap.on ? String(draft.recap.minutes) : '0'} options={{ 0: 'Never', 3: 'After 3 minutes', 5: 'After 5 minutes', 10: 'After 10 minutes', 30: 'After 30 minutes' }} onChange={(v) => set({ recap: { on: v !== '0', minutes: Number(v) || draft.recap.minutes } })} /></Row>
        <Row label="Suggestions for an empty thread" note="Ideas made from the state of the project"><Switch on={draft.suggestions.start} onChange={(start) => set({ suggestions: { ...draft.suggestions, start } })} /></Row>
        <Row label="Shell for terminals"><Text value={draft.terminalShell} placeholder="The one of the system" onChange={(v) => set({ terminalShell: v.trim() })} /></Row>
        <Updates url={draft.updates.url} onUrl={(url) => set({ updates: { url } })} />
        <Row label="Licences" note="Of Zeroth and the free software that it is made of"><Button type="button" onClick={() => void api.licences().then(setLicences, (e: Error) => setLicences(e.message))}>View</Button></Row>
        <Row label="Use plugins" note="One switch for all of them, with their skills, servers and hooks"><Switch on={draft.pluginsOn} onChange={(pluginsOn) => set({ pluginsOn })} /></Row>
      </Section>
      <Section title="Message box">
        <Row label="Suggest what to say next" note="After each run, which keeps the model busy for a moment. Tab takes the suggestion."><Switch on={draft.suggestions.followUp} onChange={(followUp) => set({ suggestions: { ...draft.suggestions, followUp } })} /></Row>
        <Row label="Plain messages" note="Leaves code and Markdown in your messages uncoloured, while you write and after sending"><Switch on={!draft.formatted} onChange={(plain) => set({ formatted: !plain })} /></Row>
        <Row label="Show the context in use" note="How close a thread is to its limit"><Switch on={contextShown(draft)} onChange={(showContext) => set({ showContext, ...(!showContext && { statusLine: { ...draft.statusLine, items: draft.statusLine.items.filter((i) => i !== 'context') } }) })} /></Row>
        <Row label="Send messages with" note="The other one starts a new line"><Pick value={draft.sendWith} options={{ enter: 'Enter', lines: 'Enter, or Ctrl+Enter for several lines', mod: 'Ctrl+Enter' }} onChange={(sendWith: Settings['sendWith']) => set({ sendWith })} /></Row>
        <Row label="A message while the agent works" note="Waits for the end of the run, or is read right away. Ctrl+Enter or Alt+Enter does the other one."><Segments value={draft.followUp} options={[['queue', 'Wait'], ['steer', 'Read now']]} onChange={(followUp) => set({ followUp })} /></Row>
      </Section>
      <Section title="Toys"><Row label="Confetti" note="Lets the agent throw some when you ask for it"><Switch on={draft.confetti} onChange={(confetti) => set({ confetti })} /></Row></Section>
      {levels && <Sheet title="Reasoning levels on offer" note="“Default” leaves it to the model server." onClose={() => setLevels(false)}>
        {(Object.entries(EFFORTS) as [ReasoningEffort, string][]).map(([k, name]) => <Row key={k} label={name}><Switch on={draft.efforts.includes(k)} disabled={draft.efforts.length === 1 && draft.efforts.includes(k)} onChange={(on) => set({ efforts: (Object.keys(EFFORTS) as ReasoningEffort[]).filter((x) => (x === k ? on : draft.efforts.includes(x))) })} /></Row>)}
      </Sheet>}
      {licences !== undefined && <Sheet wide title="Licences" onClose={() => setLicences(undefined)}><pre className="skill-text tall" translate="no">{licences}</pre></Sheet>}
    </>
  )
}

/** English, or what the user's model wrote. */
function Language({ draft, set }: PageProps) {
  const [made, setMade] = useState<string[]>([])
  const [code, setCode] = useState(''), [asking, setAsking] = useState(false)
  const [said, setSaid] = useState<string>()
  const load = () => api.languages().then(setMade, () => {})
  useEffect(() => { void load(); return bridge.onEvent((e) => { if (e.type === 'language') setSaid(`${e.done} of ${e.all} texts`) }) }, [])
  const all = [...new Set(['en', ...made])]
  const make = async () => {
    try { const c = code.trim(), n = await api.makeLanguage(c, new Intl.DisplayNames(['en'], { type: 'language' }).of(c) ?? c); setSaid(`${n} texts are translated. You can pick it now.`); setCode(''); await load() } catch (e) { setSaid((e as Error).message) }
  }
  return (
    <>
      <Row label="Display language" note="For menus and controls"><Button type="button" onClick={() => setAsking(true)}>Add one</Button><Pick value={draft.language} options={[['', 'Same as the system'], ...all.map((c): [string, string] => [c, names(c)])]} onChange={(language) => set({ language })} /></Row>
      {asking && <Sheet title="Another language" note="Your model translates the interface, which takes a few minutes. The result is a file in the folder “languages” next to the settings, where you can correct it." onClose={() => setAsking(false)}>
        <Row label="Code of the language" note="Such as fr, es or pt-BR"><input aria-label="Language code" placeholder="fr" size={6} value={code} onChange={(e) => setCode(e.target.value)} /><Button type="button" kind="primary" disabled={!code.trim()} onClick={() => void make()}>Translate</Button></Row>
        {said && <small role="status">{said}</small>}
      </Sheet>}
    </>
  )
}

const STYLES: [FontStyle | '', string][] = [['', 'Regular'], ['medium', 'Medium'], ['bold', 'Bold'], ['italic', 'Italic']]
/** Fonts that are often there; others can be typed. */
const FONTS = { text: ['Inter', 'Noto Sans', 'Segoe UI', 'Cantarell', 'Ubuntu', 'Helvetica Neue', 'Arial', 'Georgia', 'Noto Serif'], code: ['JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Source Code Pro', 'Hack', 'Menlo', 'Consolas', 'Noto Sans Mono', 'DejaVu Sans Mono'] }
function FontPick({ value, kind, usual, onChange }: { value?: string; kind: keyof typeof FONTS; usual: string; onChange(v?: string): void }) {
  const [typed, setTyped] = useState(false)
  const there = FONTS[kind].filter((f) => f === value || document.fonts.check(`12px "${f}"`))
  if (typed) return <Text label="Name of the font" value={value ?? ''} placeholder="As the system calls it" onChange={(v) => { onChange(v.trim() || undefined); setTyped(false) }} />
  return <Pick value={value ?? ''} options={[['', usual], ...[...new Set([...(value ? [value] : []), ...there])].map((f): [string, string] => [f, f]), ['other', 'Other…']]} onChange={(v) => (v === 'other' ? setTyped(true) : onChange(v || undefined))} />
}

function ColourRows({ base, value, onChange }: { base: 'light' | 'dark'; value: Colours; onChange(c: Colours, base?: Settings['theme']): void }) {
  const [said, setSaid] = useState<string>(), [pasting, setPasting] = useState(false)
  const now = Object.entries(PRESETS).find(([, t]) => (['accent', 'background', 'text', 'contrast'] as const).every((k) => t[k] === value[k]))?.[0] ?? ''
  const wear = (t: Theme) => onChange({ accent: t.accent, background: t.background, text: t.text, contrast: t.contrast }, t.base)
  const colour = (k: 'accent' | 'background' | 'text', label: string, note: string, usual: string) => (
    <Row label={label} note={note}>{value[k] && <Button type="button" onClick={() => onChange({ ...value, [k]: undefined })}>Reset</Button>}
      <span className="swatch"><input type="color" aria-label={label} value={value[k] ?? usual} onChange={(e) => onChange({ ...value, [k]: e.target.value })} /><code>{(value[k] ?? usual).toUpperCase()}</code></span></Row>
  )
  return (
    <>
      <Row label="Theme" note="Start with one of these, then change its colours"><Pick value={now} options={[...(now ? [] : [['', 'Your own'] as [string, string]]), ...Object.keys(PRESETS).map((n): [string, string] => [n, n])]} onChange={(n) => { if (n) wear(PRESETS[n]!) }} /></Row>
      {colour('accent', 'Accent colour', 'For highlights and selected controls', '#339cff')}
      {colour('background', 'Background', 'Behind everything', base === 'light' ? '#ffffff' : '#181818')}
      {colour('text', 'Text colour', 'For the main text', base === 'light' ? '#1a1a1a' : '#f0f0f0')}
      <Row label="Contrast" note="Of lines, panels and dimmed text">{value.contrast !== undefined && <Button type="button" onClick={() => onChange({ ...value, contrast: undefined })}>Reset</Button>}<Slider value={value.contrast ?? 50} onChange={(contrast) => onChange({ ...value, contrast })} /></Row>
      <Row label="Share this look" note={said ?? 'As a line of text to send to somebody, or to keep'}>
        <button type="button" className="icon" aria-label="Paste a look" title="Paste a look" onClick={() => setPasting(true)}><Download /></button>
        <button type="button" className="icon" aria-label="Copy this look" title="Copy this look" onClick={() => void navigator.clipboard.writeText(`zeroth-theme:${JSON.stringify({ base, ...value })}`).then(() => setSaid('Copied.'))}><Copy /></button>
      </Row>
      {pasting && <Sheet title="A look from somebody else" onClose={() => setPasting(false)}>
        <input className="grow" autoFocus aria-label="A look from somebody else" placeholder="zeroth-theme:…" onChange={(e) => { if (!e.target.value.trim()) return setSaid(undefined); try { wear(readTheme(e.target.value)); setSaid('Taken over.') } catch (x) { setSaid((x as Error).message) } }} />
        {said && <small role="status">{said}</small>}
      </Sheet>}
    </>
  )
}

function Sample({ kind }: { kind: 'light' | 'dark' }) {
  const c = kind === 'light' ? ['#ffffff', '#ececec', '#c4c4c4'] : ['#141414', '#333333', '#6a6a6a']
  return <svg viewBox="0 0 100 74" preserveAspectRatio="xMidYMid slice"><rect width="100" height="74" fill={c[0]} /><rect width="24" height="74" fill={c[1]} />{[14, 22, 30].map((y, i) => <rect key={y} x="32" y={y} width={[34, 44, 26][i]} height="3" rx="1.5" fill={c[2]} />)}<rect x="60" y="40" width="32" height="3" rx="1.5" fill="#339cff" /><rect x="32" y="56" width="60" height="9" rx="4.5" fill={c[1]} /><circle cx="86" cy="60.5" r="2.5" fill="#339cff" /></svg>
}

export function Appearance({ draft, set }: PageProps) {
  const a = draft.appearance, put = (p: Partial<typeof a>) => set({ appearance: { ...a, ...p } })
  const [more, setMore] = useState(true)
  const base = draft.theme === 'system' ? colourMode() : draft.theme
  const three = <K extends 'high' | 'motion'>(k: K) => <Segments value={a[k] ?? ''} options={[['', 'System'], ['on', 'On'], ['off', 'Off']]} onChange={(v) => put({ [k]: v || undefined })} />
  const style = (k: 'fontStyle' | 'contentStyle' | 'codeStyle', label: string) => <Pick label={label} value={a[k] ?? ''} options={STYLES} onChange={(v) => put({ [k]: v || undefined })} />
  return (
    <>
      <Section title="Look">
        <Row label="Colour mode" note="Light or dark, or as your system has it"><div className="modes" role="radiogroup" aria-label="Colour mode">
          {([['system', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']] as const).map(([k, name]) => <button type="button" key={k} role="radio" aria-checked={draft.theme === k} aria-label={name} title={name} onClick={() => set({ theme: k })}>{k === 'system' ? <><Sample kind="light" /><Sample kind="dark" /></> : <Sample kind={k} />}</button>)}</div></Row>
        <Row label="High contrast" note="Makes dimmed text, icons and lines easier to see">{three('high')}</Row>
        {!a.separate && <ColourRows base={base} value={a} onChange={(c, b) => set({ ...(b && { theme: b }), appearance: { ...a, accent: c.accent, background: c.background, text: c.text, contrast: c.contrast } })} />}
        <Row label="Font" note="For menus and controls. It has to be installed on this computer."><FontPick kind="text" value={a.font} usual="System" onChange={(font) => put({ font })} /></Row>
      </Section>
      {a.separate && (['light', 'dark'] as const).map((k) => <Section key={k} title={k === 'light' ? 'Light mode' : 'Dark mode'}><ColourRows base={k} value={a[k] ?? {}} onChange={(c) => put({ [k]: c })} />
        {([['font', 'Font', 'text'], ['contentFont', 'Font of conversations', 'text'], ['codeFont', 'Code font', 'code']] as const).map(([f, label, kind]) => <Row key={f} label={label}><FontPick kind={kind} value={a.fonts?.[k]?.[f]} usual="As for both" onChange={(v) => put({ fonts: { ...a.fonts, [k]: { ...a.fonts?.[k], [f]: v } } })} /></Row>)}</Section>)}
      <Section title={<Button type="button" kind="plain" aria-expanded={more} onClick={() => setMore(!more)}>Advanced</Button>}>
        {more && <>
          <Row label="Size of the interface" note="Of menus and controls"><Num min={11} max={20} unit="px" value={a.uiSize ?? 13.5} step={0.5} onChange={(n) => put({ uiSize: n === 13.5 ? undefined : n })} /></Row>
          <Row label="Text size in threads" note="Also with Ctrl and plus or minus"><Num min={11} max={22} unit="px" value={a.size ?? 14} onChange={(n) => put({ size: n === 14 ? undefined : n })} /></Row>
          <Row label="Size of code" note="In threads, changes and files"><Num min={9} max={22} unit="px" value={a.codeSize ?? 12.5} step={0.5} onChange={(n) => put({ codeSize: n === 12.5 ? undefined : n })} /></Row>
          <Row label="Reduce motion" note="Fewer animations">{three('motion')}</Row>
          <Row label="Separate light and dark modes" note="Colours and fonts of their own for each"><Switch on={!!a.separate} onChange={(on) => { const { accent, background, text, contrast } = a; put(on ? { separate: true, [base]: a[base] ?? { accent, background, text, contrast } } : { separate: undefined }) }} /></Row>
          <Row label="Style of the interface font">{style('fontStyle', 'Style of the interface font')}</Row>
          <Row label="Font of conversations" note="For messages and documents"><FontPick kind="text" value={a.contentFont} usual="Same as the interface" onChange={(contentFont) => put({ contentFont })} />{style('contentStyle', 'Style of the conversation font')}</Row>
          <Row label="Code font"><FontPick kind="code" value={a.codeFont} usual="System" onChange={(codeFont) => put({ codeFont })} />{style('codeStyle', 'Style of the code font')}</Row>
          <Row label="Width of the conversation"><Pick value={a.width ?? ''} options={{ '': 'Normal', wide: 'Wide', full: 'Whole window' }} onChange={(v) => put({ width: (v || undefined) as typeof a.width })} /></Row>
          <Row label="Thinking of the model" note="For models that think before they answer"><Pick value={a.thinking ?? ''} options={{ '': 'Folded', open: 'Shown', none: 'Not shown' }} onChange={(v: '' | 'open' | 'none') => put({ thinking: v || undefined })} /></Row>
          <Row label="Steps of the agent" note="What you see of tools and commands"><Pick value={a.detail ?? ''} options={{ '': 'Folded into one line when done', open: 'Always listed', full: 'Listed with their output' }} onChange={(v) => put({ detail: (v || undefined) as typeof a.detail })} /></Row>
          <Row label="Lines of command output" note="Shown without a click"><Num min={0} max={200} value={draft.outputLines} onChange={(outputLines) => set({ outputLines })} /></Row>
          <Row label="Smart punctuation" note="Turns straight quotes, double dashes, three dots, arrows like -> and signs like != into the proper ones while you type"><Switch on={!!a.smart} onChange={(on) => put({ smart: on || undefined })} /></Row>
          <Row label="Streamer mode" note="Covers keys, passwords, mail and network addresses and phone numbers that show up in threads. The files and the agent keep them."><Switch on={!!a.streamer} onChange={(on) => put({ streamer: on || undefined })} /></Row>
          <Row label="Marks for changed lines"><Segments value={a.markers ?? ''} options={[['', 'Colour'], ['signs', '+ and -']]} onChange={(v) => put({ markers: v || undefined })} /></Row>
          <Row label="Hand over buttons" note="Changes the mouse pointer over what can be clicked"><Switch on={!!a.pointers} onChange={(on) => put({ pointers: on || undefined })} /></Row>
          <Row label="Check spelling" note="In the message box. The word list for your language comes from Google, once."><Switch on={!!a.spell} onChange={(on) => put({ spell: on || undefined })} /></Row>
          <Row label="Read whole answers aloud" note="For screen readers, which otherwise only hear that there is one"><Switch on={!!a.announce} onChange={(on) => put({ announce: on || undefined })} /></Row>
        </>}
      </Section>
    </>
  )
}

export function Notifications({ draft, set }: PageProps) {
  const n = draft.notifyAbout
  return (
    <>
      <Section title="On the desktop">
        <Row label="A run is finished" note="Or has stopped with an error"><Pick value={draft.notify} options={{ unfocused: 'When Zeroth is in the background', always: 'Always', never: 'Never' }} onChange={(notify: Settings['notify']) => set({ notify })} /></Row>
        <Row label="Permission requests" note="When the agent waits for your approval"><Switch on={n.approvals} onChange={(approvals) => set({ notifyAbout: { ...n, approvals } })} /></Row>
        <Row label="Questions" note="When the agent wants to know something"><Switch on={n.questions} onChange={(questions) => set({ notifyAbout: { ...n, questions } })} /></Row>
      </Section>
      <Section title="Sounds">
        <Row label="Sound" note="For finished runs, requests and questions"><Pick value={draft.sounds ? draft.sound : ''} options={{ '': 'None', ...Object.fromEntries(Object.entries(SOUNDS).map(([k, v]) => [k, v.name])) }} onChange={(sound) => { const sounds = sound ? draft.sounds || 60 : 0; set({ ...(sound && { sound }), sounds }); if (sound) play('done', sounds, sound) }} /></Row>
        <Row label="Volume"><Slider step={5} value={draft.sounds} shown={draft.sounds || 'Off'} onChange={(sounds) => set({ sounds })} onDone={(v) => { if (v) play('done', v, draft.sound) }} /></Row>
      </Section>
    </>
  )
}

export function Shortcuts({ draft, set }: PageProps) {
  const [query, setQuery] = useState(''), [keys, setKeys] = useState<string>(), [listening, setListening] = useState(false)
  const [group, setGroup] = useState<string>()
  const [editing, setEditing] = useState<{ id: ShortcutId; at: number }>()
  const words = query.toLowerCase().trim()
  const ids = (Object.keys(SHORTCUTS) as ShortcutId[]).filter((id) => (keys ? combosOf(id, draft.shortcuts).includes(keys) : `${SHORTCUTS[id][0]} ${SHORTCUTS[id][2]}`.toLowerCase().includes(words)) && (!group || SHORTCUTS[id][3] === group))
  const change = (id: ShortcutId, list: string[]) => set({ shortcuts: { ...draft.shortcuts, [id]: [...new Set(list.filter(Boolean))].join(' ') } })
  return (
    <>
      <div className="shortcut-search">
        <Search /><input type="search" aria-label="Search shortcuts" placeholder="Search by name" value={query} onChange={(e) => { setKeys(undefined); setQuery(e.target.value) }} />
        <input readOnly aria-label="Search by keys" className={listening ? 'on' : ''} placeholder="Or press keys here" value={keys ?? ''} onFocus={() => setListening(true)} onBlur={() => setListening(false)} onKeyDown={(e) => { if (e.key === 'Tab' || e.key === 'Escape') return; e.preventDefault(); setQuery(''); setKeys(e.key === 'Backspace' ? undefined : comboOf(e)) }} />
      </div>
      <div className="chips">{[undefined, ...GROUPS].map((g) => <Button type="button" key={g ?? 'all'} aria-pressed={group === g} onClick={() => setGroup(g)}>{g ?? 'All'}</Button>)}</div>
      {!ids.length && <small>{keys ? `${keys} is free.` : 'Nothing found.'}</small>}
      {GROUPS.filter((g) => ids.some((id) => SHORTCUTS[id][3] === g)).map((g) => <Section key={g} title={g}>
        {ids.filter((id) => SHORTCUTS[id][3] === g).map((id) => {
          const list = combosOf(id, draft.shortcuts), name = SHORTCUTS[id][0]
          const field = (at: number) => <input readOnly autoFocus aria-label={`New keys for ${name}`} placeholder="Press keys" onBlur={() => setEditing(undefined)} onKeyDown={(e) => {
            if (e.key === 'Tab') return
            e.preventDefault(); e.stopPropagation()
            if (e.key === 'Escape') return setEditing(undefined)
            const combo = comboOf(e)
            if (combo) { change(id, list.toSpliced(at, 1, combo)); setEditing(undefined) }
          }} />
          return (
            <Row key={id} className="keys" label={name} note={SHORTCUTS[id][2] || undefined}>
              <div>{list.map((k, i) => <span key={k}>{editing?.id === id && editing.at === i ? field(i) : <><kbd>{k}</kbd><button type="button" className="icon" aria-label={`Change ${k} for ${name}`} title={`Change ${k} for ${name}`} onClick={() => setEditing({ id, at: i })}><Pencil /></button><button type="button" className="icon end" aria-label={`Remove ${k} from ${name}`} title={`Remove ${k} from ${name}`} onClick={() => change(id, list.toSpliced(i, 1))}><Trash2 /></button></>}</span>)}
                {editing?.id === id && editing.at === list.length ? field(list.length) : <span className={list.length ? 'another' : ''}>{!list.length && <small>None</small>}<button type="button" className="icon" aria-label={`Add keys for ${name}`} title="Add keys" onClick={() => setEditing({ id, at: list.length })}>{list.length ? <Plus /> : <Pencil />}</button></span>}</div>
            </Row>
          )
        })}
      </Section>)}
      <Section><Row label="Use the original shortcuts" note="Takes back all your changes"><Button type="button" disabled={!Object.keys(draft.shortcuts).length} onClick={() => { if (confirm('Take back all changes to the shortcuts?')) set({ shortcuts: {} }) }}>Reset</Button></Row></Section>
    </>
  )
}

function MakePet({ draft, set }: PageProps) {
  const [wish, setWish] = useState(''), [busy, setBusy] = useState(false), [image, setImage] = useState<string>(), [rows, setRows] = useState(1), [frames, setFrames] = useState(1), [problem, setProblem] = useState<string>()
  const pick = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/svg+xml,image/webp,image/gif,image/jpeg'; i.onchange = () => { const f = i.files?.[0]; if (!f) return; if (f.size > 800_000) return setProblem('Pictures up to 800 kB fit.'); const r = new FileReader(); r.onload = () => { setProblem(undefined); setImage(String(r.result)) }; r.readAsDataURL(f) }; i.click() }
  const draw = () => { setBusy(true); setProblem(undefined); api.drawPet(wish).then((x) => { setImage(x); setRows(1); setFrames(1) }, (e: Error) => setProblem(e.message)).finally(() => setBusy(false)) }
  const keep = () => { const id = Math.random().toString(36).slice(2, 8); set({ pets: [...draft.pets, { id, name: wish.trim().slice(0, 30) || 'My own', image: image!, rows, frames }], pet: `own:${id}` }); setImage(undefined); setWish('') }
  return <Section title="Make your own" note="Your model draws it, or you add a picture.">
    <Row label="Draw it"><Text value={wish} placeholder="A sleepy otter with a scarf" onChange={setWish} /><Button type="button" disabled={busy || !wish.trim()} onClick={draw}>{busy ? 'Drawing…' : 'Draw'}</Button></Row>
    <Row label="From a file" note="A sheet can have rows for resting, working, asking, done and failed, with several pictures side by side in each"><Button type="button" onClick={pick}>Choose a picture</Button></Row>
    {image && <><Row label="Rows and pictures in a row"><Num min={1} max={5} value={rows} onChange={setRows} /><Num min={1} max={24} value={frames} onChange={setFrames} /></Row>
      <Row label={<span className="moods">{(['rest', 'work', 'ask', 'done', 'fail'] as const).map((m) => <Pet key={m} kind="own:new" own={[{ id: 'new', name: '', image, rows, frames }]} size={54} mood={m} />)}</span>}><Button type="button" kind="primary" onClick={keep}>Use it</Button><Button type="button" onClick={() => setImage(undefined)}>Discard</Button></Row></>}
    {problem && <small className="bad">{problem}</small>}
  </Section>
}
const PETS: Record<string, [string, string]> = { '': ['None', 'Only the small bar'], kestrel: ['Kestrel', 'Keeps an eye on things from above'], cat: ['Cat', 'Naps until something happens'], ghost: ['Ghost', 'Floats along quietly'], fox: ['Fox', 'Ears up for news'], frog: ['Frog', 'Sits and waits'], robot: ['Robot', 'Blinks while it thinks'] }
export function Pets({ draft, set }: PageProps) {
  return (
    <>
      <Section title="Quick chat">
        <Row label="Quick chat from anywhere" note="Shows and hides the small window in every program. Backspace takes the keys away."><Button type="button" onClick={() => void api.quickChat()}>Show it</Button><GlobalKeys value={draft.quickKey} onChange={(quickKey) => set({ quickKey })} /></Row>
        <Row label="Ask about selected text" note="Takes what you have selected in any program, to translate, explain, shorten or improve it"><GlobalKeys value={draft.selectKey} onChange={(selectKey) => set({ selectKey })} /></Row>
        <Row label="Send the window in front" note="Takes a picture of the program you are using and adds it to your message"><GlobalKeys value={draft.appshotKey} onChange={(appshotKey) => set({ appshotKey })} /></Row>
      </Section>
      <Section title="Companion" note="Sits on the quick chat and shows whether an agent is working, waiting for you or done.">
        <div className="gallery" role="radiogroup" aria-label="Companion">{([...Object.entries(PETS), ...draft.pets.map((p) => [`own:${p.id}`, [p.name, 'Your own']])] as [Settings['pet'], [string, string]][]).map(([k, [name, text]]) => (
          <button type="button" key={k} role="radio" aria-checked={draft.pet === k} aria-label={name} onClick={() => (k && k === draft.pet ? void api.quickChat() : set({ pet: k }))}><span>{k ? <Pet kind={k} own={draft.pets} size={54} mood="rest" /> : <i />}</span><strong>{name}</strong><small>{text}</small></button>))}</div>
        <Row label="Size"><Slider min={36} max={180} step={2} shown={`${draft.petSize}`} value={draft.petSize} onChange={(petSize) => set({ petSize })} /></Row>
        <Row label="Place" note="It stays where you drag it"><Button type="button" disabled={!draft.quickAt} onClick={() => set({ quickAt: undefined })}>Back to the corner</Button></Row>
        {draft.pet.startsWith('own:') && <Row label="This one"><Text label="Name" value={draft.pets.find((p) => `own:${p.id}` === draft.pet)?.name ?? ''} onChange={(name) => set({ pets: draft.pets.map((p) => (`own:${p.id}` === draft.pet ? { ...p, name: name.slice(0, 40) } : p)) })} /><Button type="button" kind="danger" onClick={() => set({ pet: '', pets: draft.pets.filter((p) => `own:${p.id}` !== draft.pet) })}>Delete</Button></Row>}
      </Section>
      <MakePet draft={draft} set={set} />
    </>
  )
}
