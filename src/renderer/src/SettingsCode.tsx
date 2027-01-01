import { USUAL } from '../../shared/picture'
import { contextOf } from '../../shared/context'
import { NAME } from '../../shared/brand'
import { ContainerSettings } from './ContainerParts'
import { AddByAddress, FoundServers } from './FoundServers'
import { TrialSheet } from './Trial'
import { Box, Server, Settings2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { OptionField, OptionValue } from '../../extension-api'
import type { AppState } from '../../shared/api'
import type { ExtensionInfo, Hook, ModelRef, ModelSettings, ProjectEnvironment, ProjectSettings, ProviderConfig, ReasoningEffort, Settings } from '../../shared/types'
import { FOREIGN_EVENTS } from '../../core/foreignHooks'
import { api, isRemote } from './api'
import type { ModelsByProvider } from './App'
import { folderName, hostName } from './places'
import { Button } from './Button'
import { EFFORTS, manageModels } from './Pickers'
import { MenuButton } from './Menu'
import { ACTION_ICONS, actionIcon } from './actionIcons'
import { QVAC } from './RunHere'
import { ModelPick } from './SettingsAgent'
import { Num, type PageProps, Pick, Row, Section, Segments, Sheet, Switch, Text } from './SettingsParts'

export const defaults = (ext?: ExtensionInfo) => Object.fromEntries((ext?.options ?? []).filter((o) => o.default !== undefined).map((o) => [o.key, o.default]))

export function Models({ draft, set, state, models, onReload }: PageProps & { state: AppState; models: ModelsByProvider; onReload(): void }) {
  const { extensions, extensionsDir } = state
  const [open, setOpen] = useState<string>(), [busy, setBusy] = useState<string>(), [said, setSaid] = useState<string>()
  const pack = (id: string, what: 'install' | 'remove') => { setBusy(id); setSaid(undefined); void api.changeExtension(id, what).then(() => setSaid(what === 'install' ? 'It is ready, and is listed under Servers. Get a model for it under Manage models.' : undefined), (e: Error) => setSaid(e.message)).finally(() => setBusy(undefined)) }
  const change = (id: string, p: Partial<ProviderConfig>) => set({ providers: draft.providers.map((x) => (x.id === id ? { ...x, ...p } : x)) })
  const usable = extensions.filter((e) => e.enabled && !e.error), external = extensions.filter((e) => e.source === 'external')
  const offered = state.shipped.filter((x) => x.runs && x.id !== QVAC && !external.some((e) => e.id === x.id))
  const qvac = isRemote ? undefined : state.shipped.find((s) => s.id === QVAC && s.runs && !external.some((e) => e.id === s.id))
  const now = draft.providers.find((p) => p.id === open)
  const say = (p: ProviderConfig) => { const s = models[p.id]; return !s ? 'Asking…' : s.error ?? `${s.models.length} model${s.models.length === 1 ? '' : 's'}` }
  return (
    <>
      <Section title="Servers" actions={<>{!isRemote && <Button type="button" onClick={() => manageModels()}>Manage models</Button>}<Button type="button" onClick={onReload}>Look again</Button><Button type="button" onClick={() => { if (!usable[0]) return; const id = `p${Date.now().toString(36)}`; set({ providers: [...draft.providers, { id, name: 'New server', kind: usable[0].id, options: defaults(usable[0]) }] }); setOpen(id) }}>Add server</Button></>}>
        {qvac && <Row className="server" label={<><Box /><span translate="no">QVAC</span><small className="tag">Suggested</small></>} note="Runs models inside Zeroth, without a server"><Button type="button" kind="primary" disabled={!!busy} onClick={() => pack(qvac.id, 'install')}>{busy === qvac.id ? 'Installing…' : `Install (${qvac.size})`}</Button></Row>}
        {said && <small className="nothing" role="status">{said}</small>}
        {!draft.providers.length && <small className="nothing">None yet.</small>}
        {draft.providers.map((p) => { const s = models[p.id]; return <Row key={p.id} className="server" label={<><Server /><span translate="no">{p.name}</span></>} note={<span translate="no">{p.via && `${p.via}: `}{String(p.options.run === 'start' ? 'Started by Zeroth' : p.options.baseUrl ?? (p.kind === 'qvac' ? 'Inside Zeroth' : extensions.find((e) => e.id === p.kind)?.name ?? p.kind))}</span>}>
          <span className={`state ${!s ? '' : s.error ? 'off' : 'on'}`} title={s?.error}>{say(p)}</span><button type="button" className="icon" aria-label={`Settings of ${p.name}`} title={`Settings of ${p.name}`} onClick={() => setOpen(p.id)}><Settings2 /></button></Row> })}
      </Section>
      {!isRemote && <Section title="On another computer" note="By its address in your network, or over SSH. Over SSH, the server there can stay closed to everybody else."><AddByAddress {...{ extensions }} providers={draft.providers} onSave={(providers) => set({ providers })} /></Section>}
      {!isRemote && <FoundServers {...{ models, extensions }} providers={draft.providers} onSave={(providers) => set({ providers })} onReload={onReload} />}
      <Section title="Which model does what">
        <Row label="Subagents, reviews and checks"><ModelPick {...{ draft, models }} value={draft.subagentModel} onChange={(subagentModel) => set({ subagentModel })} /></Row>
        <Row label="Planning" note="Used in plan mode"><ModelPick {...{ draft, models }} value={draft.planModel} onChange={(planModel) => set({ planModel })} /></Row>
        <Row label="Click points" note="How models say where in a picture to click. The Android phone always uses the square, unless a model has its own setting below."><Pick value={draft.coordinateSpace} options={POINTS} onChange={(coordinateSpace: Settings['coordinateSpace']) => set({ coordinateSpace })} /></Row>
      </Section>
      <OneModel {...{ draft, set, models }} />
      <Section title="What the model gets" note="Descriptions of all tools take about 8,000 tokens of every conversation. With the short list it is about 2,000: the model starts with files, commands and questions, and looks up the rest when it needs it.">
        <Row label="Describe only the basic tools at first"><Pick value={draft.tools.light} options={{ auto: 'For models with less than 48k', always: 'Always', never: 'Never' }} onChange={(light: Settings['tools']['light']) => set({ tools: { ...draft.tools, light } })} /></Row>
        {TOOLS.map(([id, label, note]) => <Row key={id} label={label} note={note}><Switch on={!draft.tools.off.includes(id)} onChange={(on) => set({ tools: { ...draft.tools, off: on ? draft.tools.off.filter((x) => x !== id) : [...draft.tools.off, id] } })} /></Row>)}
      </Section>
      <Section title="Provider extensions" note={<>Extensions connect other runtimes. An enabled one can do anything you can on this computer, so only enable ones you trust. Switching one on or off here applies after a restart. Others can be put in the folder <code>{extensionsDir}</code></>}>
        {!external.length && !offered.length && <small className="nothing">None there.</small>}
        {offered.map((s) => <Row key={s.id} label={s.name} note={s.description}><Button type="button" disabled={!!busy} onClick={() => pack(s.id, 'install')}>{busy === s.id ? 'Installing…' : s.size ? `Install (${s.size})` : 'Install'}</Button></Row>)}
        {external.map((e) => <Row key={e.id} label={`${e.name} ${e.version ?? ''}`} bad={!!e.error} note={e.error ? `Failed to load: ${e.error}` : e.description}>{state.shipped.some((s) => s.id === e.id) && <Button type="button" disabled={!!busy} onClick={() => { if (confirm(`Remove ${e.name}? Models that it downloaded stay on this computer.`)) pack(e.id, 'remove') }}>{busy === e.id ? 'Working…' : 'Remove'}</Button>}<Switch on={draft.enabledExtensions.includes(e.id)} onChange={(on) => set({ enabledExtensions: on ? [...draft.enabledExtensions, e.id] : draft.enabledExtensions.filter((i) => i !== e.id) })} /></Row>)}
      </Section>
      {now && <Sheet title={now.name} onClose={() => setOpen(undefined)} actions={<Button type="button" kind="danger" onClick={() => { set({ providers: draft.providers.filter((x) => x.id !== now.id) }); setOpen(undefined) }}>Remove</Button>}>
        <Row label="Name"><Text value={now.name} onChange={(name) => change(now.id, { name })} /></Row>
        <Row label="Type"><Pick value={now.kind} options={[...(usable.some((e) => e.id === now.kind) ? [] : [[now.kind, `${now.kind} (unavailable)`] as [string, string]]), ...usable.map((k): [string, string] => [k.id, k.name])]} onChange={(kind) => change(now.id, { kind, options: defaults(extensions.find((x) => x.id === kind)) })} /></Row>
        {extensions.find((e) => e.id === now.kind)?.options.filter((o) => !o.when || (now.options[o.when.key] ?? extensions.find((e) => e.id === now.kind)?.options.find((x) => x.key === o.when!.key)?.default) === o.when.is).map((o) => <Field key={`${now.kind} ${o.key}`} field={o} value={now.options[o.key]} onChange={(v) => change(now.id, { options: { ...now.options, [o.key]: v } })} />)}
        {!isRemote && <Row label="Models" note="What is on the disk and in memory"><Button type="button" onClick={() => manageModels(now.id)}>Manage models</Button></Row>}
        {now.via && <Row label="Computer" note="Its address holds there; Zeroth reaches it over SSH"><code translate="no">{now.via}</code></Row>}
        <Request key={now.id} of={now} onChange={(request) => change(now.id, { request })} />
        <small className={models[now.id]?.error ? 'bad' : ''} role="status">{say(now)}</small>
        {!!models[now.id]?.models.length && <small translate="no">{models[now.id]!.models.map((m) => `${m.id}${m.contextWindow ? ` (${Math.round(m.contextWindow / 1000)}k)` : ''}`).join(', ')}</small>}
      </Sheet>}
    </>
  )
}
/** The groups in core/tools/light.ts, for people. */
const TOOLS: [string, string, string][] = [
  ['browser', 'Browser', 'Opening pages, clicking and typing in them'], ['web', 'Web search', 'Searching, and reading pages as text'], ['desktop', 'Computer use', 'Seeing and using programs on the desktop'], ['android', 'Android', 'Using apps on the phone in the side panel'],
  ['terminals', 'Terminals', 'Servers and other programs that keep running'], ['helpers', 'Subagents and workflows', 'Handing out separate pieces of work'], ['threads', 'Threads and schedules', 'Earlier threads, and work at set times'],
  ['documents', 'Documents, pages and pictures', 'Word, Excel, PDF, sites and pictures'], ['code', 'Code navigation', 'Definitions and uses, from language servers'],
]
/** How a model says where in a picture something is. */
const POINTS = { pixel: 'Pixels', norm1000: '0–1000 grid', square: 'Square picture, fits both' }
const NUMBERS: [Exclude<keyof ModelSettings, 'tools' | 'points' | 'efforts' | 'draft'>, string, string | undefined, number, number][] = [
  ['contextWindow', 'Context', 'Tokens a thread may hold. More needs more memory; Ollama loads the model again when this changes.', 2048, 10_000_000],
  ['temperature', 'Temperature', 'Low keeps to the likely, high surprises', 0, 5], ['topP', 'Top P', undefined, 0, 1], ['topK', 'Top K', undefined, 0, 1000], ['minP', 'Min P', undefined, 0, 1], ['repeatPenalty', 'Repeat penalty', '1 is none', 0, 3],
  ['pictureWidth', 'Pictures, at most across', 'Of pages, the desktop and the phone, in pixels', 320, 4096], ['pictureHeight', 'Pictures, at most down', 'Qwen 4 clicked beside things in pictures higher than about 850', 320, 4096],
]
/** Settings that hold for one model wherever it is used. Empty means what the server does by itself. */
function OneModel({ draft, set, models }: PageProps & { models: ModelsByProvider }) {
  const [trying, setTrying] = useState<ModelRef>()
  const [picked, setPicked] = useState<ModelRef>(), first = draft.providers.flatMap((p) => (models[p.id]?.models ?? []).map((m): ModelRef => ({ providerId: p.id, model: m.id })))[0]
  const ref = picked ?? draft.defaultModel ?? first
  if (!ref) return null
  const key = `${ref.providerId}/${ref.model}`, own = draft.modelSettings[key] ?? {}, info = models[ref.providerId]?.models.find((m) => m.id === ref.model)
  const put = (p: Partial<ModelSettings>) => { const next = Object.fromEntries(Object.entries({ ...own, ...p }).filter(([, v]) => v !== undefined)), { [key]: _, ...rest } = draft.modelSettings; set({ modelSettings: Object.keys(next).length ? { ...rest, [key]: next } : rest }) }
  const usual = (k: (typeof NUMBERS)[number][0]) => (k === 'contextWindow' ? contextOf(ref, info, { ...draft, modelSettings: {} }) : k === 'pictureWidth' ? USUAL.width : k === 'pictureHeight' ? USUAL.height : info?.sampling?.[k])
  return <><Section title="Settings for one model" actions={Object.keys(own).length ? <Button type="button" onClick={() => { const { [key]: _, ...rest } = draft.modelSettings; set({ modelSettings: rest }) }}>Reset</Button> : undefined} note="What is empty is left to the server.">
    <Row label="Model"><ModelPick {...{ draft, models }} value={ref} usual="Pick a model" onChange={(m) => m && setPicked(m)} /></Row>
    {!isRemote && <Row label="Try it out" note="Whether it is good enough for agent work, and how fast it is here"><Button type="button" onClick={() => setTrying(ref)}>Try it out</Button></Row>}
    {NUMBERS.map(([k, label, note, min, max]) => <Row key={`${key} ${k}`} label={label} note={note}><Text number value={own[k] === undefined ? '' : String(own[k])} placeholder={String(usual(k) ?? 'As the server has it')} onChange={(t) => { const n = Number(t.trim().replace(',', '.')); put({ [k]: t.trim() && Number.isFinite(n) ? Math.min(max, Math.max(min, k === 'contextWindow' || k === 'topK' || k.startsWith('picture') ? Math.round(n) : n)) : undefined }) }} /></Row>)}
    <Row label="Click points of this model" note="The square costs a little more context and works whichever way a model counts"><Pick value={own.points ?? ''} options={{ '': 'As set above', ...POINTS }} onChange={(v) => put({ points: (v || undefined) as ModelSettings['points'] })} /></Row>
    <Row label="Amounts of thinking" note={info?.efforts ? 'The server names those that this model knows' : 'Which ones this model knows. The server does not tell.'}><MenuButton arrow label="Amounts of thinking" items={() => (Object.entries(EFFORTS) as [ReasoningEffort, string][]).filter(([k]) => k !== 'default').map(([k, name]) => { const now = own.efforts ?? info?.efforts ?? draft.efforts; return { label: name, on: now.includes(k), run: () => { const next = (Object.keys(EFFORTS) as ReasoningEffort[]).filter((e) => e !== 'default' && (e === k) !== now.includes(e)); put({ efforts: next.length ? next : undefined }) } } })}>{(own.efforts ?? info?.efforts ?? draft.efforts).filter((e) => e !== 'default').map((e) => EFFORTS[e]).join(', ')}</MenuButton></Row>
    {draft.providers.find((p) => p.id === ref.providerId)?.options.run === 'start' && <Row label="Guess ahead" note="Writes faster when the guesses are right, which changes nothing in the answers. Another model has to be a much smaller one of the same family, and takes memory as well. What was said before helps when text is repeated, as in edits of code."><Pick value={own.draft ?? ''} options={[['', 'No'], ['text', 'From what was said before'], ...(models[ref.providerId]?.models ?? []).filter((m) => m.id !== ref.model).map((m): [string, string] => [m.id, `With ${m.name ?? m.id}`])]} onChange={(v) => put({ draft: v || undefined })} /></Row>}
    <Row label="Tools described at first"><Pick value={own.tools ?? ''} options={{ '': 'As set below', light: 'Only the basic ones', full: 'All' }} onChange={(v) => put({ tools: (v || undefined) as ModelSettings['tools'] })} /></Row>
  </Section>{trying && <TrialSheet of={trying} onPoints={(points) => put({ points })} onClose={() => setTrying(undefined)} />}</>
}
/** Things that some servers want along with every request. */
function Request({ of, onChange }: { of: ProviderConfig; onChange(r: ProviderConfig['request']): void }) {
  const r = of.request ?? {}, put = (p: Partial<typeof r>) => onChange({ ...r, ...p })
  const [headers, setHeaders] = useState(() => Object.entries(r.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n')), [body, setBody] = useState(() => (r.body ? JSON.stringify(r.body, null, 2) : '')), [bad, setBad] = useState(false)
  return <details className="more-options"><summary>More for this server</summary>
    <Row below label="Key from a command" note="Runs this program and uses what it prints as the key; asked again every five minutes"><Text value={r.keyCommand ?? ''} placeholder="pass show models/server" onChange={(keyCommand) => put({ keyCommand: keyCommand || undefined })} /></Row>
    <Row below label="Headers" note="One per line. ${NAME} stands for a variable of this computer."><Text lines={2} value={headers} placeholder="X-Team: research" onChange={(t) => { setHeaders(t); const all = t.split('\n').flatMap((l) => { const m = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(l); return m ? [[m[1]!, m[2]!] as const] : [] }); put({ headers: all.length ? Object.fromEntries(all) : undefined }) }} /></Row>
    <Row below label="Added to each request" bad={bad} note={bad ? 'This is not a JSON object yet.' : 'Options that only this server knows, as JSON'}><Text lines={3} value={body} placeholder={'{ "temperature": 0.6, "top_k": 20 }'} onChange={(t) => { setBody(t); if (!t.trim()) { setBad(false); return put({ body: undefined }) } try { const o = JSON.parse(t); if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0; setBad(false); put({ body: o }) } catch { setBad(true) } }} /></Row>
  </details>
}
function Field({ field, value, onChange }: { field: OptionField; value?: OptionValue; onChange(v?: OptionValue): void }) {
  if (field.type === 'boolean') return <Row label={field.label}><Switch on={value === true} onChange={onChange} /></Row>
  if (field.type === 'choice') return <Row label={field.label} note={field.note}><Pick value={String(value ?? field.default ?? '')} options={(field.choices ?? []).map((c): [string, string] => [c.value, c.label])} onChange={onChange} /></Row>
  return <Row label={field.label} note={field.note}><Text number={field.type === 'number'} choices={field.choices} secret={field.type === 'secret'} value={value === undefined ? '' : String(value)} placeholder={field.placeholder ?? (field.default === undefined ? '' : String(field.default))} onChange={(t) => onChange(t === '' ? undefined : field.type === 'number' ? Number(t) || undefined : t)} /></Row>
}

export const EVENTS: Record<Hook['event'], string> = { thread_start: 'A thread starts', user_message: 'You send a message', before_tool: 'Before a tool runs', after_tool: 'After a tool ran', approval: 'Something needs approval', before_compact: 'Before earlier messages are condensed', after_compact: 'After they were condensed', subagent_start: 'A subagent starts', subagent_end: 'A subagent finishes', run_end: 'The agent finishes', thread_end: 'A thread is archived', before_model: 'Before each request to the model', after_model: 'After each answer of the model', interrupt: 'You stop the work' }
export function Hooks({ draft, set }: PageProps) {
  const [brought, setBrought] = useState<{ name: string; on: boolean; hooks: string[] }[]>([])
  useEffect(() => {
    void Promise.all([
      api.listPlugins().then((l) => l.map((p) => ({ name: p.name, on: draft.pluginsOn && p.enabled, hooks: p.contents?.hooks ?? [] }))),
      ...draft.recentWorkspaces.map((p) => api.projectPack(p).then((x) => [{ name: folderName(p), on: !!x?.trusted, hooks: x?.hooks ?? [] }], () => [])),
    ]).then((all) => setBrought(all.flat().filter((b) => b.hooks.length)), () => {})
  }, [draft.pluginsOn, draft.recentWorkspaces])
  const [open, setOpen] = useState<{ at: number; hook: Hook }>(), [problem, setProblem] = useState<string>()
  const edit = (p: Partial<Hook>) => { setProblem(undefined); setOpen((o) => o && { ...o, hook: { ...o.hook, ...p } }) }
  const save = () => {
    const { at, hook } = open!
    if (hook.mcp ? !hook.mcp.server.trim() || !hook.mcp.tool.trim() : !hook.command.trim()) return setProblem(hook.mcp ? 'The server or the tool is missing.' : 'The command is missing.')
    try { new RegExp(hook.tools ?? '') } catch { return setProblem(`"${hook.tools}" is not a valid tool filter.`) }
    try { new RegExp(hook.matches ?? '') } catch { return setProblem(`"${hook.matches}" is not a valid pattern.`) }
    set({ hooks: at < draft.hooks.length ? draft.hooks.with(at, hook) : [...draft.hooks, hook] })
    setOpen(undefined)
  }
  return (
    <>
      <Section title="Your hooks" actions={<Button type="button" onClick={() => setOpen({ at: draft.hooks.length, hook: { event: 'before_tool', enabled: true, command: '' } })}>Add hook</Button>}>
        {!draft.hooks.length && <small className="nothing">None yet.</small>}
        {draft.hooks.map((h, i) => <Row key={i} label={`${EVENTS[h.event]}${h.tools ? `: ${h.tools}` : ''}`} note={<code translate="no">{h.mcp ? `${h.mcp.tool} (${h.mcp.server})` : h.command}</code>}><button type="button" className="icon" aria-label={`Settings of hook ${i + 1}`} title={`Settings of hook ${i + 1}`} onClick={() => setOpen({ at: i, hook: h })}><Settings2 /></button><Switch on={h.enabled} onChange={(enabled) => set({ hooks: draft.hooks.with(i, { ...h, enabled }) })} /></Row>)}
      </Section>
      {brought.length > 0 && <Section title="From plugins and projects" note="They are switched on and off together with what brings them.">{brought.map((b) => b.hooks.map((h, i) => <Row key={b.name + i} label={b.name} note={<code translate="no">{h}</code>}><small>{b.on ? 'On' : 'Off'}</small></Row>))}</Section>}
      <Section title="How they work"><p className="prose">A hook receives JSON on standard input and can print JSON: <code>{'{"decision": "deny", "reason": "…"}'}</code> blocks a tool, <code>{'{"text": "…"}'}</code> tells the agent something. If the command fails, the tool does not run. Plugins and projects can bring hooks as well; those run once you trust them.</p></Section>
      {open && <Sheet title={open.at < draft.hooks.length ? 'Hook' : 'Add a hook'} onClose={() => { setOpen(undefined); setProblem(undefined) }} actions={<>{open.at < draft.hooks.length && <Button type="button" kind="danger" onClick={() => { set({ hooks: draft.hooks.filter((_, j) => j !== open.at) }); setOpen(undefined) }}>Remove</Button>}{problem && <small className="bad grow">{problem}</small>}<Button type="button" kind="primary" onClick={save}>Save</Button></>}>
        <Row label="When"><Pick value={open.hook.event} options={EVENTS} onChange={(event: Hook['event']) => edit({ event, ...(open.hook.foreign && { foreign: Object.entries(FOREIGN_EVENTS).find(([, e]) => e === event)?.[0] }) })} /></Row>
        <Row label="Does"><Segments value={open.hook.mcp ? 'mcp' : 'command'} options={[['command', 'Run a command'], ['mcp', 'Ask an MCP server']]} onChange={(v) => edit({ mcp: v === 'mcp' ? { server: draft.mcpServers[0]?.name ?? '', tool: '' } : undefined })} /></Row>
        {open.hook.mcp ? <>
          <Row below label="Server"><input aria-label="Server" value={open.hook.mcp.server} onChange={(e) => edit({ mcp: { ...open.hook.mcp!, server: e.target.value } })} /></Row>
          <Row below label="Tool" note="It gets what a command would read, and may answer with the same JSON"><input aria-label="Tool" value={open.hook.mcp.tool} onChange={(e) => edit({ mcp: { ...open.hook.mcp!, tool: e.target.value } })} /></Row>
        </> : <>
          <Row below label="Command"><input aria-label="Command" value={open.hook.command} placeholder="~/bin/check-command" onChange={(e) => edit({ command: e.target.value })} /></Row>
          <Row below label="Command on Windows" note="Only if it has to be another one there"><input aria-label="Command on Windows" value={open.hook.windows ?? ''} onChange={(e) => edit({ windows: e.target.value || undefined })} /></Row>
        </>}
        <Row label="Wait for it" note="Otherwise it runs beside the work, and what it prints counts for nothing"><Switch on={!open.hook.async} onChange={(wait) => edit({ async: wait ? undefined : true })} /></Row>
        {open.hook.event.endsWith('_tool') && <Row below label="Only for tools"><input aria-label="Only for tools" value={open.hook.tools ?? ''} placeholder={open.hook.foreign ? 'All, or for example: Bash|Edit' : 'All, or for example: write_file|edit_file'} onChange={(e) => edit({ tools: e.target.value || undefined })} /></Row>}
        {!open.hook.foreign && <Row below label="Only when it contains" note="A pattern for the arguments of the tool, or for the text"><input aria-label="Only when it contains" value={open.hook.matches ?? ''} placeholder="Always, or for example: git push|rm -rf" onChange={(e) => edit({ matches: e.target.value || undefined })} /></Row>}
        <Row label="Time limit" note="After that it counts as failed"><Num min={1} unit="seconds" value={open.hook.timeout ?? 60} onChange={(timeout) => edit({ timeout: timeout === 60 ? undefined : timeout })} /></Row>
        <Row label="Written for" note="Which JSON it reads and prints"><Pick value={open.hook.foreign ? 'foreign' : ''} options={{ '': NAME, foreign: 'Claude Code or Codex' }} onChange={(v) => edit({ foreign: v ? Object.entries(FOREIGN_EVENTS).find(([, e]) => e === open.hook.event)?.[0] : undefined })} /></Row>
      </Sheet>}
    </>
  )
}

export function Git({ draft, set, models }: PageProps & { models: ModelsByProvider }) {
  const g = draft.git, put = (p: Partial<typeof g>) => set({ git: { ...g, ...p } })
  return (
    <>
      <Section title="Branches and pull requests">
        <Row label="Start of branch names" note="Suggested for new branches, and told to the agent"><Text value={g.branchPrefix} placeholder="ada/" onChange={(v) => put({ branchPrefix: v.trim() })} /></Row>
        <Row label="How pull requests are merged" note="When you merge one from here"><Segments value={g.mergeMethod} options={[['merge', 'Merge'], ['squash', 'Squash'], ['rebase', 'Rebase']]} onChange={(mergeMethod) => put({ mergeMethod })} /></Row>
        <Row label="Pull requests start as drafts"><Switch on={g.draft} onChange={(draftPulls) => put({ draft: draftPulls })} /></Row>
        <Row label="Archive threads when theirs is merged" note="Looks every few minutes. Pinned threads stay."><Switch on={g.archiveMerged} onChange={(archiveMerged) => put({ archiveMerged })} /></Row>
        <Row label="Allow force push" note="Adds a button that replaces a branch on the remote. It refuses when somebody else pushed there in the meantime, and never touches the main branch."><Switch on={g.forcePush} onChange={(forcePush) => put({ forcePush })} /></Row>
        <Row label="Where reviews appear" note="In the thread that asked for one, or in a thread of its own"><Segments value={g.review} options={[['here', 'Same thread'], ['apart', 'Own thread']]} onChange={(review) => put({ review })} /></Row>
        <Row label="Model for reviews"><ModelPick value={g.reviewModel} draft={draft} models={models} onChange={(reviewModel) => put({ reviewModel })} /></Row>
        <Row below label="Rules for reviews" note="What reviewers should look for, or leave alone. Rules in the AGENTS.md of a project hold as well."><Text lines={3} value={g.reviewRules} placeholder="Report missing tests for new functions. Ignore formatting." onChange={(reviewRules) => put({ reviewRules })} /></Row>
      </Section>
      <Section title="Texts" note="The model follows these when it writes one for you.">
        <Row below label="Wishes for commit messages"><Text lines={5} value={g.commitRules} placeholder="Start with the area, such as: browser: keep passwords" onChange={(commitRules) => put({ commitRules })} /></Row>
        <Row below label="Wishes for pull requests"><Text lines={5} value={g.pullRules} placeholder="Always say how it was tested" onChange={(pullRules) => put({ pullRules })} /></Row>
      </Section>
    </>
  )
}

const envText = (v?: Record<string, string>) => Object.entries(v ?? {}).map(([k, x]) => `${k}=${x}`).join('\n')
const envOf = (t: string) => { const all = t.split('\n').flatMap((l) => { const m = /^\s*([A-Za-z_]\w*)=(.*)$/.exec(l); return m ? [[m[1]!, m[2]!]] : [] }); return all.length ? Object.fromEntries(all) as Record<string, string> : undefined }
/** What commands in a project run with: variables, a container, and other sets of both. */
function Environments({ project, own, update }: { project: string; own: ProjectSettings; update(p: Partial<ProjectSettings>): void }) {
  const [wrong, setWrong] = useState<string>(), [offer, setOffer] = useState<Awaited<ReturnType<typeof api.projectEnvironment>>>(), list = own.environments ?? [], at = list.findIndex((e) => e.name === own.environment), now = at < 0 ? own : list[at]!
  useEffect(() => { let live = true; setOffer(undefined); api.projectEnvironment(project).then((o) => live && setOffer(o), () => {}); return () => { live = false } }, [project])
  const put = (p: Partial<ProjectEnvironment>) => (at < 0 ? update(p) : update({ environments: list.with(at, { ...list[at]!, ...p }) }))
  return (
    <Section title="Environment" note="For commands of the agent in this project." actions={<Button type="button" onClick={() => { let n = list.length + 2; while (list.some((e) => e.name === `Environment ${n}`)) n++; update({ environments: [...list, { name: `Environment ${n}`, setup: now.setup }], environment: `Environment ${n}` }) }}>Add another</Button>}>
      {offer && <Row label="The project suggests" note={[offer.setup && `Setup: ${offer.setup}`, offer.container && `Container: ${offer.container}`, offer.vars && `Variables: ${Object.keys(offer.vars).join(', ')}`, offer.actions?.length && `Actions: ${offer.actions.map((a) => `${a.name} (${a.command})`).join(', ')}`].filter(Boolean).join('. ')}>
        <Button type="button" onClick={() => { put({ setup: offer.setup ?? now.setup, container: offer.container, containerKeeps: !!offer.container || undefined, vars: { ...now.vars, ...offer.vars } }); if (offer.actions?.length) update({ actions: [...own.actions, ...offer.actions.filter((a) => !own.actions.some((b) => b.name === a.name))] }) }}>Use this</Button></Row>}
      {list.length > 0 && <Row label="In use"><Pick label="Environment" value={at < 0 ? '' : own.environment!} options={[['', 'Usual'], ...list.map((e): [string, string] => [e.name, e.name])]} onChange={(environment) => update({ environment: environment || undefined })} />{at >= 0 && <button type="button" className="icon" aria-label="Remove this environment" title="Remove this environment" onClick={() => update({ environments: list.filter((_, i) => i !== at), environment: undefined })}><Trash2 /></button>}</Row>}
      {at >= 0 && <><Row label="Name of the environment"><Text value={now.name ?? ''} onChange={(name) => { if (name.trim() && !list.some((e) => e.name === name.trim())) update({ environments: list.with(at, { ...list[at]!, name: name.trim() }), environment: name.trim() }) }} /></Row><Row below label="Its setup" note="Instead of the one above"><Text lines={2} value={now.setup ?? ''} placeholder="npm ci" onChange={(setup) => put({ setup })} /></Row></>}
      <Row below label="Variables" note="One NAME=value per line. Commands can read them, and so can the model if a command prints them."><Text settles key={`${at}`} lines={2} value={envText(now.vars)} placeholder="DATABASE_URL=postgres://localhost/test" onChange={(v) => put({ vars: envOf(v) })} /></Row>
      <ContainerSettings key={`c${at}`} value={now} project={project} onChange={put} onError={(e) => setWrong((e as Error).message)} />
      {wrong && <Row label="That did not work" bad note={wrong}><Button type="button" onClick={() => setWrong(undefined)}>Close</Button></Row>}
    </Section>
  )
}

export function Projects({ draft, set, first }: PageProps & { first?: string }) {
  const known = [...new Set([...Object.keys(draft.projects), ...draft.recentWorkspaces])]
  const [project, setProject] = useState(first && known.includes(first) ? first : known[0])
  const [wrong, setWrong] = useState<string>()
  const own = (project && draft.projects[project]) || { actions: [] }
  const update = (patch: Partial<typeof own>) => project && set({ projects: { ...draft.projects, [project]: { ...own, ...patch } } })
  if (!project) return <small className="nothing">Projects appear here once you have started a thread.</small>
  const folders = own.folders ?? []
  return (
    <>
      {wrong && <div className="warning refused" role="alert"><p>{wrong}</p></div>}
      <Section title="Project" key={project}>
        <Row label={<span translate="no">{project.split(/[\\/]/).pop()}</span>} note={<span translate="no">{project}</span>}><Pick label="Project" value={project} options={known.map((k): [string, string] => [k, k])} onChange={(v) => setProject(v)} /></Row>
        <Row label="Name" note="Shown instead of the name of the folder"><Text label="Name of the project" value={own.name ?? ''} placeholder={project.split(/[\\/]/).pop()} onChange={(name) => update({ name: name.trim() || undefined })} /></Row>
        <Row label="More folders" note="The agent can read and change these as freely as the project itself, also from a thread in a separate copy"><Button type="button" onClick={() => void api.pickFolder().then((f) => { if (f && !folders.includes(f)) update({ folders: [...folders, f] }) })}>Add folder</Button></Row>
        {folders.map((f) => <Row key={f} className="inner" label={<code translate="no">{f}</code>}><Button type="button" title="New threads work there. Those that have begun stay where they are." onClick={() => { if (confirm(`Make ${f} the main folder of this project? New threads work there.`)) api.setMainFolder(project, f).then(() => setProject(f), (e: Error) => setWrong(e.message)) }}>Make main</Button><button type="button" className="icon" aria-label={`Remove ${f}`} title={`Remove ${f}`} onClick={() => update({ folders: folders.filter((x) => x !== f) })}><Trash2 /></button></Row>)}
        {!hostName(project) && <Row label="Own browser data" note="Cookies and sign-ins in the built-in browser stay apart from those of other projects, so it can have accounts of its own. It starts signed out. Saved passwords, bookmarks and history are shared."><Switch on={!!own.ownBrowser} onChange={(on) => update({ ownBrowser: on || undefined })} /></Row>}
        <Row below label="Setup for separate copies" note="Runs once in every new copy, before the agent starts"><Text label="Setup script" lines={3} value={own.setup ?? ''} placeholder="npm ci" onChange={(setup) => update({ setup })} /></Row>
      </Section>
      <Environments key={`${project} environment`} project={project} own={own} update={update} />
      <Section title="Actions" key={`${project} actions`} note="Buttons at the top of a thread that run a command in its terminal." actions={<Button type="button" onClick={() => update({ actions: [...own.actions, { name: '', command: '' }] })}>Add action</Button>}>
        {!own.actions.length && <small className="nothing">None yet.</small>}
        {own.actions.map((a, i) => (
          <div className="row middle action-row" key={i}>
            <MenuButton icon={actionIcon(a.icon)} label={`Icon of action ${i + 1}`} title="Icon" items={() => Object.entries(ACTION_ICONS).map(([icon, [name, I]]) => ({ label: name, icon: <I />, on: (a.icon ?? 'play') === icon, run: () => update({ actions: own.actions.with(i, { ...a, icon }) }) }))} />
            <Text label="Action name" value={a.name} placeholder="Run" onChange={(name) => update({ actions: own.actions.with(i, { ...a, name }) })} />
            <Text label="Action command" value={a.command} placeholder="npm start" onChange={(command) => update({ actions: own.actions.with(i, { ...a, command }) })} />
            <button type="button" className="icon" aria-label={`Remove action ${i + 1}`} title={`Remove action ${i + 1}`} onClick={() => update({ actions: own.actions.filter((_, j) => j !== i) })}><Trash2 /></button>
          </div>
        ))}
      </Section>
    </>
  )
}
