import { ChevronDown, Plus, RefreshCw, Settings2, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState } from '../../shared/api'
import type { Catalogue, McpServer, McpStatus, PluginInfo, SkillInfo } from '../../shared/types'
import { bridge, api } from './api'
import { Button } from './Button'
import { RecipeSheet } from './Recipes'
import { MenuButton } from './Menu'
import { Num, type PageProps, Pick, Row, Section, Sheet, Switch, Text } from './SettingsParts'
import type { Page } from './settingsIndex'
import { NewPlugin, PluginIcon, PluginPage, Remove, SkillSheet } from './PluginPage'

type Tab = 'plugins' | 'skills' | 'mcp'
export function PluginPages({ draft, set, tab, onTab, threadId, state }: PageProps & { tab: Tab; onTab(p: Page): void; threadId?: string; state: AppState }) {
  const [plugins, setPlugins] = useState<PluginInfo[]>(), [skills, setSkills] = useState<SkillInfo[]>(), [query, setQuery] = useState('')
  const [adding, setAdding] = useState<'plugin' | 'new' | 'list' | 'server' | 'skill' | 'skills' | 'recipe' | 'recipe-file'>(), [problem, setProblem] = useState<string>()
  const load = useCallback(() => Promise.all([api.listPlugins().then(setPlugins), api.allSkills(threadId).then(setSkills)]).then(() => {}, (e: Error) => setProblem(e.message)), [threadId])
  useEffect(() => { void load() }, [load])
  const act = (job: Promise<unknown>) => { setProblem(undefined); return job.then(load, (e: Error) => setProblem(e.message)) }
  const names: [Tab, string, number | undefined][] = [['plugins', 'Plugins', plugins?.length], ['skills', 'Skills', skills?.length], ['mcp', 'MCP servers', draft.mcpServers.length]]
  const words = query.toLowerCase().trim(), fits = (...t: (string | undefined)[]) => t.join(' ').toLowerCase().includes(words)
  return (
    <>
      <div className="row middle tabs-row">
        <div className="chips" role="tablist">{names.map(([k, name, n]) => <button type="button" key={k} role="tab" aria-selected={tab === k} onClick={() => { setQuery(''); onTab(k) }}>{name}{n !== undefined && <small>{n}</small>}</button>)}</div>
        <input type="search" aria-label="Search this list" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        <MenuButton arrow label="Add" className="primary" items={() => [
          { label: 'Plugin', note: 'From a folder, zip, repository or npm', run: () => { onTab('plugins'); setAdding('plugin') } }, { label: 'List of plugins or skills', note: 'A repository or folder', run: () => { onTab('plugins'); setAdding('list') } }, { label: 'New plugin', note: 'From skills of your own', run: () => { onTab('plugins'); setAdding('new') } }, '-',
          { label: 'New recipe', note: 'A task that asks for what differs', run: () => { onTab('skills'); setAdding('recipe') } }, { label: 'Recipe from a file', note: 'One that somebody passed on', run: () => { onTab('skills'); setAdding('recipe-file') } },
          { label: 'New skill', note: 'Write one', run: () => { onTab('skills'); setAdding('skill') } }, { label: 'Skills from elsewhere', note: 'A folder, zip or repository', run: () => { onTab('skills'); setAdding('skills') } }, '-',
          { label: 'MCP server', run: () => { onTab('mcp'); setAdding('server') } },
        ]}>Add</MenuButton>
      </div>
      {problem && <small className="bad">{problem}</small>}
      {tab === 'plugins' && <Plugins {...{ draft, set, act, adding }} own={skills?.filter((s) => s.source === 'personal' && !s.plugin && !s.workflow).map((s) => s.name) ?? []} list={plugins?.filter((p) => fits(p.name, p.description))} query={words} onAdded={() => setAdding(undefined)} />}
      {tab === 'skills' && <Skills {...{ draft, set, threadId, act, adding }} onAdded={() => setAdding(undefined)} dataDir={state.dataDir} list={skills?.filter((s) => fits(s.name, s.description))} />}
      {tab === 'mcp' && <Mcp {...{ draft, set, fits }} adding={adding === 'server'} onAdded={() => setAdding(undefined)} saved={state.settings.mcpServers} />}
    </>
  )
}

function Plugins({ draft, set, list, act, adding, onAdded, query, own }: PageProps & { /** Skills that can go into a new plugin. */ own: string[]; list?: PluginInfo[]; query: string; adding?: string; onAdded(): void; act(job: Promise<unknown>): Promise<unknown> }) {
  const [open, setOpen] = useState<string>(), [offers, setOffers] = useState<Awaited<ReturnType<typeof api.suggested>>['lists']>([])
  useEffect(() => { api.suggested().then((x) => setOffers(x.lists), () => {}) }, [])
  const [sources, setSources] = useState(draft.catalogues)
  const [fetching, setFetching] = useState<string[]>([])
  const toggle = (p: PluginInfo) => void act(api.setPlugin(p.id, p.enabled ? undefined : p.hash))
  return (
    <>
      {!draft.pluginsOn && <div className="warning"><p>Plugins are switched off as a whole. <Button type="button" kind="link" onClick={() => set({ pluginsOn: true })}>Switch them on</Button></p></div>}
      <Section title="Installed">
        {list?.length === 0 && <small className="nothing">{query ? 'Nothing found.' : 'None installed.'}</small>}
        {list?.map((p) => <Row key={p.id} label={<button type="button" className="plain with-icon" onClick={() => setOpen(p.id)}><PluginIcon p={p} /><span translate="no">{p.name}</span></button>} bad={!!p.error || p.changed} note={p.error ?? (p.changed ? 'Its programs have changed since you switched it on, so it is off.' : p.description ?? [p.version, p.skills.length && `${p.skills.length} skills`].filter(Boolean).join(', '))}>
          <button type="button" className="icon" aria-label={`Details of ${p.name}`} title={`Details of ${p.name}`} onClick={() => setOpen(p.id)}><Settings2 /></button>
          {/* What it would run is shown first. */}
          <Switch on={p.enabled} disabled={!!p.error} onChange={() => (!p.enabled && p.contents && (p.contents.servers.length || p.contents.hooks.length || p.contents.processes?.length) ? setOpen(p.id) : toggle(p))} /></Row>)}
      </Section>
      {sources.map((s) => <CataloguePage key={s} {...{ draft, set, act }} source={s} query={query} installed={[...(list?.map((p) => p.id) ?? []), ...own]} onRemove={() => { setSources((x) => x.filter((y) => y !== s)); void act(api.removeCatalogue(s)) }} onInstall={(name) => act(api.installFrom(s, name))} />)}
      {offers.some((o) => !sources.includes(o.source)) && <Section title="Lists to add" note="Zeroth has no part in them. They are fetched from GitHub when you add them.">{offers.filter((o) => !sources.includes(o.source)).map((o) => <Row key={o.source} label={o.title} note={o.note}><Button type="button" disabled={fetching.includes(o.source)} onClick={() => { setFetching((x) => [...x, o.source]); void act(api.addCatalogue(o.source).then((s) => setSources((x) => (x.includes(s) ? x : [...x, s])))).finally(() => setFetching((x) => x.filter((y) => y !== o.source))) }}>{fetching.includes(o.source) ? 'Fetching…' : 'Add'}</Button></Row>)}</Section>}
      {adding === 'new' && <NewPlugin skills={own} onDone={() => void act(Promise.resolve())} onClose={onAdded} />}
      {adding === 'plugin' && <SourceSheet label="Plugin source" button="Install" title="Add a plugin" note="Bundles skills, subagent roles, MCP servers and hooks. Plugins for Codex and Claude Code work too. It stays off until you switch it on."
        onClose={onAdded} onAdd={async (source) => { await api.installPlugin(source); await act(Promise.resolve()) }} />}
      {adding === 'list' && <SourceSheet label="List of plugins" button="Add list" title="Add a list of plugins" note="A marketplace.json as Codex and Claude Code use, or a repository of skills. Plugins you install from it stay off until you switch them on."
        onClose={onAdded} onAdd={async (source) => { const s = await api.addCatalogue(source); setSources((x) => (x.includes(s) ? x : [...x, s])) }} />}
      {open && <PluginPage key={open} {...{ draft, set }} from={{ id: open }} installed onChange={act} onClose={() => setOpen(undefined)} />}
    </>
  )
}

/** Asks where something comes from, and stays open while that does not work. */
function SourceSheet({ label, button, title, note, onAdd, onClose }: { label: string; button: string; title: string; note: string; onAdd(source: string): Promise<void>; onClose(): void }) {
  const [source, setSource] = useState(''), [problem, setProblem] = useState<string>(), [busy, setBusy] = useState(false)
  return (
    <Sheet title={title} note={note} onClose={onClose}>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (!source.trim()) return; setBusy(true); setProblem(undefined); onAdd(source.trim()).then(onClose, (x: Error) => { setProblem(x.message); setBusy(false) }) }}>
        <input autoFocus className="grow" aria-label={label} placeholder="Folder, owner/name, https://…, git@…, npm:name" value={source} onChange={(e) => setSource(e.target.value)} /><Button kind="primary" disabled={busy}>{busy ? 'Loading…' : button}</Button></form>
      {problem && <small className="bad">{problem}</small>}
    </Sheet>
  )
}

/** Plugins to pick from. Installing one does not switch it on. */
function CataloguePage({ source, installed, query, onInstall, onRemove, draft, set, act }: PageProps & { act(job: Promise<unknown>): Promise<unknown>; source: string; installed: string[]; query: string; onInstall(name: string): Promise<unknown>; onRemove(): void }) {
  const [list, setList] = useState<Catalogue>()
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState<string>(), [open, setOpen] = useState<string>()
  const load = (fresh: boolean) => { setBusy('list'); setProblem(undefined); api.catalogue(source, fresh).then(setList, (e: Error) => setProblem(e.message)).finally(() => setBusy(undefined)) }
  useEffect(() => load(false), [source])
  const shown = list?.plugins.filter((p) => `${p.title} ${p.name} ${p.description ?? ''} ${p.category ?? ''}`.toLowerCase().includes(query)) ?? []
  const kinds = [...new Set(shown.map((p) => p.category ?? ''))].sort()
  let left = 60
  return (
    <section className="catalogue group" aria-label={`List ${list?.name ?? source}`}>
      <header><h2 title={source}>{list?.name ?? source}</h2><Button type="button" disabled={!!busy} onClick={() => load(true)}>{busy === 'list' ? 'Loading…' : 'Update'}</Button><Button type="button" onClick={onRemove}>Remove list</Button></header>
      {problem && <small className="bad">{problem}</small>}
      {kinds.map((kind) => { const some = shown.filter((p) => (p.category ?? '') === kind).slice(0, Math.max(0, left)); left -= some.length; return some.length > 0 && <div key={kind}>{kind && <h3>{kind}</h3>}<div className="cards">
        {some.map((p) => (
          <article key={p.name} aria-label={p.title}><div><button type="button" className="plain" disabled={!!p.problem} onClick={() => setOpen(p.name)}><strong>{p.title}</strong></button><p>{p.problem ? `${p.problem}.` : p.description ?? 'No description.'}</p></div>
            {!p.problem && <button type="button" className={installed.includes(p.name) ? '' : 'icon'} aria-label={installed.includes(p.name) ? 'Install again' : 'Install'} disabled={!!busy} onClick={() => { setBusy(p.name); void onInstall(p.name).finally(() => setBusy(undefined)) }}>{busy === p.name ? '…' : installed.includes(p.name) ? 'Installed' : <Plus />}</button>}</article>
        ))}</div></div> })}
      {open && <PluginPage key={open} {...{ draft, set }} from={{ source, name: open }} installed={installed.includes(open)} onChange={act} onInstall={() => onInstall(open)} onClose={() => setOpen(undefined)} />}
      {list && !shown.length && <small className="nothing">Nothing found.</small>}
      {shown.length > 60 && <small>{shown.length - 60} more. Search to find them.</small>}
    </section>
  )
}

const FROM = { plugin: 'From plugins', builtin: 'Comes with Zeroth', personal: 'Yours', project: 'From this project' }
function Skills({ draft, set, threadId, dataDir, list, act, adding, onAdded }: PageProps & { threadId?: string; dataDir: string; list?: SkillInfo[]; adding?: string; onAdded(): void; act(job: Promise<unknown>): Promise<unknown> }) {
  const [open, setOpen] = useState<{ skill: SkillInfo; text: string }>()
  const [recipe, setRecipe] = useState<{ skill?: SkillInfo; text: string }>()
  const mine = (s: SkillInfo) => !!s.workflow && s.source === 'personal' && !s.plugin
  const edit = (skill: SkillInfo) => void api.recipe(skill.name).then((text) => setRecipe({ skill, text }), () => read(skill))
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => { if (adding === 'recipe') { setRecipe({ text: '' }); onAdded() } if (adding === 'recipe-file') { file.current?.click(); onAdded() } }, [adding])
  const read = (skill: SkillInfo) => void api.readSkill(skill.name, threadId).then((text) => setOpen({ skill, text }), (e: Error) => setOpen({ skill, text: e.message }))
  const known = draft.mcpServers.map((m) => m.name)
  const add = (n: { name: string; url?: string; command?: string }) => { const [command, ...args] = splitArgs(n.command ?? ''); set({ mcpServers: [...draft.mcpServers, n.url ? { name: n.name, enabled: true, type: 'http', url: n.url } : { name: n.name, enabled: true, type: 'stdio', command, args }] }) }
  return (
    <>
      {(['project', 'personal', 'plugin', 'builtin'] as const).map((from) => { const some = list?.filter((s) => (s.plugin ? 'plugin' : s.source) === from) ?? []; return some.length > 0 && <Section key={from} title={FROM[from]}>
        {some.map((s) => <Row key={s.name} label={<Button type="button" kind="plain" translate="no" onClick={() => read(s)}>{s.title ?? s.name}</Button>} note={<>{s.workflow && 'A workflow, started by you only. '}{s.plugin && <>From the plugin <span translate="no">{s.plugin}</span>. </>}{s.needs?.some((n) => !known.includes(n.name)) && 'Needs an MCP server that is not set up. '}<span translate="no">{s.description}</span></>}>
          {mine(s) ? <Button type="button" onClick={() => edit(s)}>Edit</Button> : <Button type="button" onClick={() => read(s)}>{s.source === 'builtin' || s.plugin || s.workflow ? 'Read' : 'Edit'}</Button>}{s.source === 'personal' && !s.plugin && !s.workflow && <Remove label={`Remove ${s.name}`} onClick={() => { if (confirm(`Delete the skill ${s.name} and its files?`)) void act(api.removeSkill(s.name)) }} />}<Switch label={`Use ${s.name}`} on={!draft.skillsOff.includes(s.name)} onChange={(on) => set({ skillsOff: on ? draft.skillsOff.filter((x) => x !== s.name) : [...draft.skillsOff, s.name] })} /></Row>)}</Section> })}
      {list?.length === 0 && <small className="nothing">Nothing found.</small>}
      <Section title="Where they come from"><p className="prose">A skill is a folder with a SKILL.md. Zeroth finds them in <code>.agents/skills</code> of a project, and for all projects in <code>~/.agents/skills</code> and <code>{dataDir}/skills</code>. Subagent roles are Markdown files in <code>agents</code> folders in the same places, and workflows, prompts that you use often, in <code>workflows</code> folders. Type /create-skill in a thread to have a skill written.</p></Section>
      {open && <SkillSheet key={open.skill.name} name={open.skill.name} text={open.text} threadId={threadId} prompt={open.skill.prompt} needs={open.skill.needs} known={known} onAdd={add} onSaved={() => void act(Promise.resolve())} onClose={() => setOpen(undefined)}
        fixed={open.skill.source === 'builtin' ? 'Comes with Zeroth. A skill of your own with the same name replaces it.' : open.skill.plugin ? 'Belongs to a plugin.' : open.skill.workflow ? 'Change its file to edit it.' : undefined} />}
      <input ref={file} type="file" hidden accept=".md" aria-label="Recipe file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then((text) => setRecipe({ skill: { name: f.name.replace(/\.md$/, '').replace(/[^\w.-]+/g, '-'), description: /^description:\s*"?(.*?)"?\s*$/m.exec(text)?.[1] ?? '', source: 'personal' }, text })) }} />
      {recipe && <RecipeSheet recipe={recipe.skill} source={recipe.text} onSaved={() => void act(Promise.resolve())} onClose={() => setRecipe(undefined)} />}
      {adding === 'skill' && <SkillSheet text="" known={known} onAdd={add} onSaved={() => void act(Promise.resolve())} onClose={onAdded} />}
      {adding === 'skills' && <SourceSheet label="Where the skills are" button="Add" title="Add skills" note="Every folder with a SKILL.md found there is copied to your own skills." onClose={onAdded} onAdd={async (source) => { await api.installSkill(source); await act(Promise.resolve()) }} />}
    </>
  )
}

const pairs = (o: Record<string, string> | undefined, sep: string) => Object.entries(o ?? {}).map(([k, v]) => `${k}${sep}${v}`).join('\n')
const unpairs = (text: string, sep: string) => { const all = Object.fromEntries(text.split('\n').map((l) => l.trim()).filter((l) => l.includes(sep)).map((l) => [l.slice(0, l.indexOf(sep)).trim(), l.slice(l.indexOf(sep) + sep.length).trim()])); return Object.keys(all).length ? all : undefined }
/** Splits on spaces, with quotes for arguments that contain some. */
const splitArgs = (text: string) => [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!)
const joinArgs = (args: string[] = []) => args.map((a) => (/\s|^$/.test(a) ? `"${a}"` : a)).join(' ')
const listOf = (text: string) => { const l = text.split(/[\s,]+/).filter(Boolean); return l.length ? l : undefined }

function Mcp({ draft, set, fits, saved, adding, onAdded }: PageProps & { fits(...t: (string | undefined)[]): boolean; saved: McpServer[]; adding: boolean; onAdded(): void }) {
  const [status, setStatus] = useState<McpStatus[]>(), [again, setAgain] = useState(0)
  const [problem, setProblem] = useState<string>()
  /** `at` is its place in the list, or the length for a new one. */
  const [open, setOpen] = useState<number>()
  useEffect(() => { let live = true; setStatus(undefined); api.mcpStatus().then((s) => live && setStatus(s), () => {}); return () => { live = false } }, [saved, again])
  useEffect(() => { if (adding) { setOpen(draft.mcpServers.length); onAdded() } }, [adding])
  const act = (job: Promise<unknown>) => { setProblem(undefined); void job.then(() => setAgain((n) => n + 1), (e: Error) => setProblem(e.message)) }
  const say = (name: string, enabled: boolean) => {
    const st = status?.find((x) => x.name === name)
    if (!enabled) return { note: 'Off' }
    if (!st) return { note: status ? 'Not started' : 'Connecting…' }
    if (st.error) return { note: st.error, bad: true, signIn: st.signIn }
    return { signIn: st.signIn, signedIn: st.signedIn, note: [st.startup !== undefined && `Ready after ${(st.startup / 1000).toFixed(1)} s`, `${st.tools.length} tools${st.tokens ? ` (about ${st.tokens} tokens)` : ''}`].filter(Boolean).join(', ') }
  }
  const [offers, setOffers] = useState<Awaited<ReturnType<typeof api.suggested>>['servers']>([])
  useEffect(() => { api.suggested().then((x) => setOffers(x.servers), () => {}) }, [])
  const others = status?.filter((s) => !draft.mcpServers.some((m) => m.name === s.name) && fits(s.name)) ?? []
  const row = (name: string, detail: string | undefined, enabled: boolean, controls: React.ReactNode) => {
    const s = say(name, enabled)
    return <Row key={name} label={<span translate="no">{name}</span>} bad={s.bad} note={detail ? `${detail}. ${s.note}` : s.note}>
      {enabled && s.signIn && <Button type="button" onClick={() => act(api.mcpSignIn(name))}>Sign in</Button>}{enabled && s.signedIn && <Button type="button" onClick={() => act(api.mcpSignOut(name))}>Sign out</Button>}
      {enabled && <button type="button" className="icon" aria-label={`Start ${name} again`} title="Start again" onClick={() => act(api.mcpRestart(name))}><RefreshCw /></button>}{controls}</Row>
  }
  return (
    <>
      <Section title="Servers" note="MCP servers give the agent extra tools. One that runs a command has the same access to this computer as you do.">
        {!draft.mcpServers.length && <small className="nothing">None yet.</small>}
        {draft.mcpServers.map((m, i) => fits(m.name) && row(m.name, undefined, m.enabled, <><button type="button" className="icon" aria-label={`Settings of ${m.name}`} title={`Settings of ${m.name}`} onClick={() => setOpen(i)}><Settings2 /></button>
          <Switch label={`Use ${m.name}`} on={m.enabled} onChange={(enabled) => set({ mcpServers: draft.mcpServers.with(i, { ...m, enabled }) })} /></>))}
      </Section>
      {others.length > 0 && <Section title="From plugins and projects">{others.map((s) => row(s.name, undefined, true, null))}</Section>}
      <Section title="Suggested" note="Well-known servers. What you ask one of the web servers goes to its maker.">{offers.filter((o) => !draft.mcpServers.some((m) => m.name === o.server.name) && fits(o.title, o.note, o.kind)).map((o) => <Row key={o.title} label={o.title} note={o.note}><Button type="button" onClick={() => set({ mcpServers: [...draft.mcpServers, { ...o.server, enabled: true }] })}>Add</Button></Row>)}</Section>
      {problem && <small className="bad">{problem}</small>}
      {open !== undefined && <ServerSheet server={draft.mcpServers[open]} names={draft.mcpServers.filter((_, i) => i !== open).map((m) => m.name)} status={status?.find((s) => s.name === draft.mcpServers[open]?.name)} onClose={() => setOpen(undefined)}
        onRemove={() => { set({ mcpServers: draft.mcpServers.filter((_, i) => i !== open) }); setOpen(undefined) }} onSave={(m) => { set({ mcpServers: draft.mcpServers[open] ? draft.mcpServers.with(open, m) : [...draft.mcpServers, m] }); setOpen(undefined) }} />}
    </>
  )
}

/** All fields of one server. Saved together, since half of them would not start. */
function ServerSheet({ server, names, status, onClose, onSave, onRemove }: { server?: McpServer; names: string[]; status?: McpStatus; onClose(): void; onSave(m: McpServer): void; onRemove(): void }) {
  const [m, setM] = useState<McpServer>(server ?? { name: '', enabled: true, type: 'stdio' }), [problem, setProblem] = useState<string>()
  const put = (p: Partial<McpServer>) => setM((x) => ({ ...x, ...p })), oauth = (p: Partial<NonNullable<McpServer['oauth']>>) => put({ oauth: { ...m.oauth, ...p } })
  const save = () => {
    const name = m.name.trim()
    if (!/^[\w-]+$/.test(name)) return setProblem('The name may contain letters, digits, - and _ only.')
    if (names.includes(name)) return setProblem('Another server has this name.')
    if (m.type === 'http' ? !URL.canParse(m.url ?? '') : !m.command?.trim()) return setProblem(m.type === 'http' ? 'The address is not valid.' : 'The command is missing.')
    onSave({ ...m, name })
  }
  return (
    <Sheet wide title={server ? server.name : 'Add an MCP server'} onClose={onClose} actions={<>{server && <Button type="button" kind="danger" onClick={onRemove}>Remove</Button>}{problem && <small className="bad grow">{problem}</small>}<Button type="button" kind="primary" onClick={save}>Save</Button></>}>
      <Row label="Name"><input aria-label="Server name" value={m.name} placeholder="files" onChange={(e) => put({ name: e.target.value })} /></Row>
      <Row label="Kind"><Pick value={m.type} options={{ stdio: 'A command on this computer', http: 'A web address' }} onChange={(type: McpServer['type']) => put({ type })} /></Row>
      {m.type === 'stdio' ? <>
        <Row below label="Command"><Text value={joinArgs([...(m.command ? [m.command] : []), ...(m.args ?? [])])} placeholder="npx -y some-mcp-server" onChange={(v) => { const [command = '', ...args] = splitArgs(v); put({ command, args }) }} /></Row>
        <Row below label="Folder it starts in"><Text value={m.cwd ?? ''} placeholder="Your home folder" onChange={(v) => put({ cwd: v.trim() || undefined })} /></Row>
        <Row below label="Environment" note={'NAME=value, one per line. ${NAME} stands for a variable of this computer.'}><Text lines={3} value={pairs(m.env, '=')} placeholder="NAME=value" onChange={(v) => put({ env: unpairs(v, '=') })} /></Row>
        <Row below label="Variables passed on" note="It gets only the harmless usual ones and those named here."><Text value={(m.passEnv ?? []).join(' ')} placeholder="GITHUB_TOKEN" onChange={(v) => put({ passEnv: listOf(v) })} /></Row>
      </> : <>
        <Row below label="Address"><Text value={m.url ?? ''} placeholder="https://example.com/mcp" onChange={(url) => put({ url: url.trim() })} /></Row>
        <Row below label="Headers"><Text lines={2} value={pairs(m.headers, ': ')} placeholder="X-Team: docs" onChange={(v) => put({ headers: unpairs(v, ':') })} /></Row>
        <Row below label="Headers from variables" note="Name of the header, then the variable that holds its value."><Text lines={2} value={pairs(m.envHeaders, ': ')} placeholder="Authorization: MY_TOKEN" onChange={(v) => put({ envHeaders: unpairs(v, ':') })} /></Row>
        <Row below label="Sign-in" note="Only for servers that do not register programs by themselves."><div className="four">
          <Text label="Client ID" placeholder="Client ID" value={m.oauth?.clientId ?? ''} onChange={(v) => oauth({ clientId: v.trim() || undefined })} /><Text secret label="Client secret" placeholder="Client secret" value={m.oauth?.clientSecret ?? ''} onChange={(v) => oauth({ clientSecret: v.trim() || undefined })} />
          <Text label="Scopes" placeholder="Scopes" value={m.oauth?.scopes ?? ''} onChange={(v) => oauth({ scopes: v.trim() || undefined })} /><Text number label="Port for the answer" placeholder="Port for the answer" value={m.oauth?.port ? String(m.oauth.port) : ''} onChange={(v) => oauth({ port: Number(v) || undefined })} /></div></Row>
      </>}
      <Row label="Asking before its tools run"><Pick value={m.approval ?? 'ask'} options={{ ask: 'Always ask', read: 'Not for tools that only read', always: 'Never ask' }} onChange={(v: NonNullable<McpServer['approval']>) => put({ approval: v === 'ask' ? undefined : v })} /></Row>
      <Row label="Time to start"><Num min={1} unit="seconds" value={m.startupTimeout ?? 30} onChange={(startupTimeout) => put({ startupTimeout })} /></Row>
      <Row label="Time for one call"><Num min={1} unit="seconds" value={m.toolTimeout ?? 300} onChange={(toolTimeout) => put({ toolTimeout })} /></Row>
      <Row label="Length of a result" note="What is longer is cut before the model sees it"><Num min={1000} unit="characters" value={m.outputLimit ?? 30_000} onChange={(outputLimit) => put({ outputLimit })} /></Row>
      {!!status?.tools.length && <Row below label="Tools" note="Those switched off are hidden from the agent."><div className="picks">{status.tools.map((t) => { const own = m.toolApproval?.[t] ?? ''; return (
        <div className="row middle" key={t}><label className="check grow"><input type="checkbox" checked={!m.disabledTools?.includes(t) && (!m.enabledTools || m.enabledTools.includes(t))} onChange={(e) => put({ disabledTools: e.target.checked ? m.disabledTools?.filter((x) => x !== t) : [...(m.disabledTools ?? []), t], ...(m.enabledTools && e.target.checked && { enabledTools: [...new Set([...m.enabledTools, t])] }) })} /><code>{t}</code></label>
          <Pick label={`Asking for ${t}`} value={own} options={{ '': 'As above', ask: 'Always ask', always: 'Never ask' }} onChange={(v) => { const { [t]: _, ...rest } = m.toolApproval ?? {}; put({ toolApproval: v ? { ...rest, [t]: v as 'ask' | 'always' } : rest }) }} /></div>) })}</div></Row>}
    </Sheet>
  )
}

function Programs({ title, note, list, onChange }: { title: string; note?: string; list: string[]; onChange(l: string[]): void }) {
  return <Section title={title} note={note}>
    {!list.length && <small className="nothing">None yet.</small>}
    {list.map((a) => <Row key={a} label={<span translate="no">{a}</span>}><button type="button" className="icon" aria-label={`Take ${a} off the list`} title={`Take ${a} off the list`} onClick={() => onChange(list.filter((x) => x !== a))}><Trash2 /></button></Row>)}
    <form className="row" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget, name = String(new FormData(form).get('name')).trim(); if (name && !list.includes(name)) onChange([...list, name]); form.reset() }}><input name="name" required className="grow" aria-label={title} placeholder="gedit" /><Button>Add</Button></form>
  </Section>
}

export function Computer({ draft, set }: PageProps) {
  const [state, setState] = useState<{ problem?: string; stopKey: boolean }>()
  useEffect(() => { api.computerProblem().then(setState, () => {}) }, [])
  const problem = state?.problem
  return (
    <>
      <Section title="Your desktop">
        <Row label="Use programs on my desktop" note="The agent sees the screen, points and types. It asks before it uses a program for the first time in a thread. Terminals, password programs and Zeroth itself are off limits. Needs a model that can see."><Switch on={draft.computerUse} disabled={!!problem} onChange={(computerUse) => set({ computerUse })} /></Row>
        {/Mac/.test(navigator.platform) && <Row label="Bring programs to the front" note="Off, the agent works in windows behind yours, and leaves the mouse and keyboard to you. Some programs only react in front."><Switch on={draft.computerInFront} disabled={!!problem || !draft.computerUse} onChange={(computerInFront) => set({ computerInFront })} /></Row>}
        <small className="nothing">{problem ?? (state?.stopKey === false ? 'The key that stops the agent from anywhere could not be set here. Use the Stop button in Zeroth.' : 'Ctrl+Alt+Escape stops everything the agent is doing, from anywhere.')}</small>
      </Section>
      <Programs title="Programs it may use without asking" note="By the name that the agent shows when it asks." list={draft.desktopAllowed} onChange={(desktopAllowed) => set({ desktopAllowed })} />
      <Programs title="Programs no agent may use" list={draft.desktopBlocked} onChange={(desktopBlocked) => set({ desktopBlocked })} />
    </>
  )
}
