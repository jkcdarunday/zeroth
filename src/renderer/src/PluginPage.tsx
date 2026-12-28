import { ArrowRight, Puzzle, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { PluginInfo } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { folderName } from './places'
import { type PageProps, Row, Section, Sheet, Switch } from './SettingsParts'
import { PackContents } from './Trust'

export const PluginIcon = ({ p }: { p: { icon?: string } }) => <span className="plugin-icon">{p.icon ? <img alt="" src={p.icon} /> : <Puzzle />}</span>
/** Leaves the settings and puts a text into the message box. */
export const tryText = (text: string) => window.dispatchEvent(new CustomEvent('try-text', { detail: text }))

/** All about a plugin, installed or from a list. */
export function PluginPage({ from, installed, draft, set, onChange, onInstall, onClose }: PageProps & {
  from: { id: string } | { source: string; name: string }; installed: boolean; onChange(job: Promise<unknown>): Promise<unknown>; onInstall?(): Promise<unknown>; onClose(): void
}) {
  const [p, setP] = useState<PluginInfo>(), [problem, setProblem] = useState<string>(), [busy, setBusy] = useState(false), [skill, setSkill] = useState<{ name: string; text: string }>()
  const load = () => ('id' in from ? api.pluginDetails(from.id) : api.lookAtPlugin(from.source, from.name)).then(setP, (e: Error) => setProblem(e.message))
  useEffect(() => { void load() }, [])
  const act = (job: () => Promise<unknown>) => { setBusy(true); setProblem(undefined); void job().then(() => onChange(Promise.resolve())).then(load, (e: Error) => setProblem(e.message)).finally(() => setBusy(false)) }
  const own = 'id' in from, skills = p?.details ?? p?.skills.map((name) => ({ name, description: '' })) ?? []
  const share = async () => {
    const data = await api.packPlugin(p!.id), a = document.createElement('a')
    a.href = `data:application/zip;base64,${data}`
    a.download = `${p!.id}.zip`
    a.click()
  }
  return (
    <Sheet wide title={p?.name ?? (own ? from.id : from.name)} onClose={onClose} actions={p && <>
      {own && <Button type="button" kind="danger" onClick={() => { if (confirm(`Remove ${p.name} and the data it keeps?`)) { onClose(); void onChange(api.removePlugin(p.id)) } }}>Remove</Button>}
      {own && <Button type="button" title="As a zip file, which others can add to Zeroth, Codex or Claude Code" onClick={() => void share().catch((e: Error) => setProblem(e.message))}>Share…</Button>}
      {own && p.source && <Button type="button" disabled={busy} title={`From ${p.source}`} onClick={() => act(() => api.updatePlugin(p.id))}>Update</Button>}
      <span className="grow" />
      {own ? <Button type="button" className={p.enabled ? '' : 'primary'} disabled={busy || !!p.error} onClick={() => act(() => api.setPlugin(p.id, p.enabled ? undefined : p.hash))}>{p.enabled ? 'Switch off' : 'Switch on'}</Button>
        : <Button type="button" kind="primary" disabled={busy} onClick={() => { setBusy(true); void onInstall!().finally(() => { setBusy(false); onClose() }) }}>{busy ? 'Installing…' : installed ? 'Install again' : 'Install'}</Button>}
    </>}>
      {problem && <small className="bad">{problem}</small>}
      {!p && !problem && <small>Loading…</small>}
      {p && <div className="plugin-page">
        <div className="row middle"><PluginIcon p={p} /><p className="grow">{p.author && <>By <span translate="no">{p.author}</span>. </>}<span translate="no">{p.description}</span></p>{p.home && <Button type="button" onClick={() => window.open(p.home)}>Website</Button>}</div>
        {!!p.prompts?.length && <div className="hero">{p.prompts.map((t) => <button type="button" key={t} disabled={!p.enabled} title={p.enabled ? 'Try it' : 'Switch it on first'} onClick={() => tryText(t)}><span translate="no">{t}</span><ArrowRight /></button>)}</div>}
        {!!p.pictures?.length && <div className="shots">{p.pictures.map((s, i) => <img key={i} alt="" src={s} />)}</div>}
        {p.about && <p className="prose about-text" translate="no">{p.about}</p>}
        {p.changed && <small className="bad">Its programs have changed since you switched it on, so it is off. Look at them before you switch it on again.</small>}
        {p.contents && <PackContents pack={p.contents} />}
        {p.processes?.map((x) => <details key={x.name}><summary>{x.name}: {x.running ? 'running' : `ended${x.code === undefined ? '' : ` with ${x.code}`}`}</summary><pre className="skill-text">{x.log || 'It printed nothing.'}</pre></details>)}
        {skills.length > 0 && <Section title={`Skills (${skills.length})`}>{skills.map((s) => <Row key={s.name} label={<Button type="button" kind="plain" translate="no" disabled={!own || !p.enabled} onClick={() => void api.readSkill(s.name).then((text) => setSkill({ name: s.name, text }), (e: Error) => setProblem(e.message))}>{s.name}</Button>} note={<span translate="no">{s.description}</span>}>{null}</Row>)}</Section>}
        {p.agents.length > 0 && <Row below label="Subagent roles"><small translate="no">{p.agents.join(', ')}</small></Row>}
        {own && draft.recentWorkspaces.length > 0 && <Section title="Projects">{draft.recentWorkspaces.slice(0, 12).map((w) => { const at = draft.projects[w], off = at?.pluginsOff ?? []; return (
          <Row key={w} label={<span translate="no">{at?.name ?? folderName(w)}</span>}><Switch label={`Use it in ${folderName(w)}`} disabled={!p.enabled} on={p.enabled && !off.includes(p.id)} onChange={(on) => set({ projects: { ...draft.projects, [w]: { actions: [], ...at, pluginsOff: on ? off.filter((x) => x !== p.id) : [...off, p.id] } } })} /></Row>) })}</Section>}
        <small>{[p.version && `Version ${p.version}`, p.category, p.source && `from ${p.source}`].filter(Boolean).join(', ')}</small>
        {skill && <Sheet wide title={skill.name} onClose={() => setSkill(undefined)}><pre className="skill-text tall" translate="no">{skill.text}</pre></Sheet>}
      </div>}
    </Sheet>
  )
}

const BLANK = `---\nname: my-skill\ndescription: What it does, and when to use it\n---\n\n1. First step\n2. Second step\n`
/** Reads and changes the text of a skill. */
export function SkillSheet({ name, threadId, text, fixed, needs, prompt, known, onAdd, onSaved, onClose }: {
  name?: string; threadId?: string; text: string; /** Why it cannot be changed. */ fixed?: string; prompt?: string; needs?: { name: string; url?: string; command?: string; note?: string }[]; known: string[]; onAdd(n: { name: string; url?: string; command?: string }): void; onSaved(): void; onClose(): void
}) {
  const [now, setNow] = useState(name ? text : BLANK), [source, setSource] = useState(text), [problem, setProblem] = useState<string>()
  // The file itself, with the part at the top.
  useEffect(() => { if (name && !fixed) api.skillSource(name, threadId).then((t) => { setNow(t); setSource(t) }, (e: Error) => setProblem(e.message)) }, [])
  const changed = !name || now !== source
  return (
    <Sheet wide title={name ?? 'New skill'} onClose={() => { if (!name || !changed || confirm('Leave without saving?')) onClose() }} actions={<>
      {problem && <small className="bad grow">{problem}</small>}{!problem && fixed && <small className="grow">{fixed}</small>}
      {name && prompt && <Button type="button" onClick={() => tryText(prompt)}>Try it</Button>}
      {!fixed && <Button type="button" kind="primary" disabled={!changed} onClick={() => api.saveSkill(name, now, threadId).then(() => { onSaved(); onClose() }, (e: Error) => setProblem(e.message))}>Save</Button>}</>}>
      {needs?.map((n) => <Row key={n.name} label={<>Needs the MCP server <span translate="no">{n.name}</span></>} note={n.note}>{known.includes(n.name) ? <small>Set up</small> : (n.url || n.command) ? <Button type="button" onClick={() => onAdd(n)}>Add it</Button> : <small>Not set up</small>}</Row>)}
      <textarea className="skill-text tall" aria-label="Text of the skill" spellCheck={false} readOnly={!!fixed} value={now} onChange={(e) => setNow(e.target.value)} />
    </Sheet>
  )
}

/** Makes a plugin out of skills of the user. */
export function NewPlugin({ skills, onDone, onClose }: { skills: string[]; onDone(): void; onClose(): void }) {
  const [name, setName] = useState(''), [about, setAbout] = useState(''), [some, setSome] = useState<string[]>([]), [problem, setProblem] = useState<string>()
  return (
    <Sheet title="New plugin" note="Bundles skills, so that others can add them at once. MCP servers and hooks go into its folder, as mcp_config.json and hooks.json." onClose={onClose} actions={<>{problem && <small className="bad grow">{problem}</small>}<Button type="button" kind="primary" disabled={!name.trim()} onClick={() => api.createPlugin(name, about, some).then(() => { onDone(); onClose() }, (e: Error) => setProblem(e.message))}>Create</Button></>}>
      <Row label="Name"><input autoFocus aria-label="Name of the plugin" value={name} onChange={(e) => setName(e.target.value)} /></Row>
      <Row below label="What it is for"><input aria-label="What it is for" value={about} onChange={(e) => setAbout(e.target.value)} /></Row>
      {skills.length > 0 && <Row below label="Skills to put in"><div className="picks">{skills.map((s) => <label className="check" key={s}><input type="checkbox" checked={some.includes(s)} onChange={(e) => setSome((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} />{s}</label>)}</div></Row>}
    </Sheet>
  )
}
export const Remove = ({ label, onClick }: { label: string; onClick(): void }) => <button type="button" className="icon" aria-label={label} title={label} onClick={onClick}><X /></button>
