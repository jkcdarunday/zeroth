import { Settings2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ruleOn } from '../../core/rules'
import type { ApprovalMode, CommandRule, FileRule, Judged, NetMode, Profile } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { MODES, NETS } from './Pickers'
import { Num, type PageProps, Pick, Row, Section, Sheet, Switch, Text } from './SettingsParts'

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)
const ACCESS: Record<FileRule['access'], string> = { write: 'Read and change', read: 'Only read', none: 'Keep out' }
const WHAT: Record<CommandRule['action'], string> = { allow: 'Allow', ask: 'Ask', deny: 'Block' }
const SAYS = { allow: 'Runs without asking, outside the sandbox', ask: 'Asks every time', deny: 'Is blocked', open: 'No rule fits, so the permissions of the thread decide' }

function FileRules({ list, onChange }: { list: FileRule[]; onChange(l: FileRule[]): void }) {
  return <>
    {list.map((r, i) => <div key={i} className="rule-line"><Text label="Path or name" value={r.path} placeholder="secrets/**, ~/data or *.pem" onChange={(path) => onChange(path.trim() ? list.with(i, { ...r, path: path.trim() }) : list.filter((_, j) => j !== i))} />
      <Pick label="What the agent may do" value={r.access} options={ACCESS} onChange={(access: FileRule['access']) => onChange(list.with(i, { ...r, access }))} /><button type="button" className="icon" aria-label={`Remove the rule for ${r.path}`} title={`Remove the rule for ${r.path}`} onClick={() => onChange(list.filter((_, j) => j !== i))}><Trash2 /></button></div>)}
    <Button type="button" onClick={() => onChange([...list, { path: '', access: 'none' }])}>Add a path</Button>
  </>
}

/** Shows what still gets in the way, to write a rule for it. */
function Lately() {
  const [j, setJ] = useState<Judged>(), [all, setAll] = useState(false)
  useEffect(() => { let on = true; void api.judged().then((x) => on && setJ(x), () => {}); return () => { on = false } }, [])
  if (!j) return null
  const yes = j.asked.filter((d) => d.ok).length, shown = all ? j.asked : j.asked.slice(0, 5)
  return <Section title="What you were asked" note="In the last 30 days. Kept with the threads on this computer, and gone when they are deleted." actions={j.asked.length > 5 ? <Button type="button" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</Button> : undefined}>
    <Row label="Approved for you">{j.approved}</Row>
    <Row label="Refused by the model" note="The agent looks for another way first">{j.refused}</Row>
    <Row label="Asked you">{j.asked.length ? `${j.asked.length}, allowed ${yes}` : 0}</Row>
    {shown.map((d, i) => <Row key={i} label={d.what} note={<><code>{d.about}</code>{d.why && <><br />{d.why}</>}<br />{new Date(d.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {d.title}</>}>{d.ok ? 'Allowed' : 'Denied'}</Row>)}
  </Section>
}

export function Permissions({ draft, set }: PageProps) {
  const [adding, setAdding] = useState(false), [open, setOpen] = useState<string>(), [attempt, setAttempt] = useState('')
  const e = draft.commandEnv, r = draft.reviewer, now = draft.profiles.find((p) => p.id === open)
  const change = (p: Partial<Profile>) => set({ profiles: draft.profiles.map((x) => (x.id === open ? { ...x, ...p } : x)) })
  const said = attempt.trim() && ruleOn(attempt, draft.rules, '')
  return (
    <>
      <Section title="Lockdown"><Row label="Lockdown" note="Agents only read their project: no changes, network, browser, MCP servers, desktop or phones, in any thread, until you switch this off"><Switch on={draft.lockdown} onChange={(lockdown) => set({ lockdown })} /></Row></Section>
      <Section title="Offered in threads" note="What the menu below the message box lists.">
        {(Object.entries(MODES) as [ApprovalMode, string][]).filter(([m]) => m !== 'full').map(([m, name]) => <Row key={m} label={name}><Switch on={!draft.modesOff.includes(m)} disabled={m === draft.defaultApprovalMode} onChange={(on) => set({ modesOff: on ? draft.modesOff.filter((x) => x !== m) : [...draft.modesOff, m] })} /></Row>)}
        <Row label="Trust new folders" note="Otherwise you are asked once per folder whether its instructions, skills and agents may guide the agent"><Switch on={draft.trustNew} onChange={(trustNew) => set({ trustNew })} /></Row>
      </Section>
      <Section title="Profiles" note="Permissions of your own under a name, for that menu." actions={<Button type="button" onClick={() => { const id = `p${Date.now().toString(36)}`; set({ profiles: [...draft.profiles, { id, name: 'New profile', mode: 'auto', net: draft.commandNet, hosts: [], files: [] }] }); setOpen(id) }}>Add</Button>}>
        {!draft.profiles.length && <small className="nothing">None yet.</small>}
        {draft.profiles.map((p) => <Row key={p.id} label={<span translate="no">{p.name}</span>} note={`${MODES[p.mode]}; ${NETS[p.net].toLowerCase()}${p.files.length ? `; ${p.files.length} path rules` : ''}`}><button type="button" className="icon" aria-label={`Settings of ${p.name}`} title={`Settings of ${p.name}`} onClick={() => setOpen(p.id)}><Settings2 /></button></Row>)}
        {now && <Sheet title={now.name} onClose={() => setOpen(undefined)} actions={<Button type="button" kind="danger" onClick={() => { set({ profiles: draft.profiles.filter((x) => x.id !== open) }); setOpen(undefined) }}>Remove</Button>}>
          <Row label="Name"><Text value={now.name} onChange={(name) => change({ name: name.trim() || now.name })} /></Row>
          <Row label="Permissions"><Pick value={now.mode} options={MODES} onChange={(mode: ApprovalMode) => change({ mode })} /></Row>
          <Row label="Network for commands"><Pick value={now.net} options={NETS} onChange={(net: NetMode) => change({ net })} /></Row>
          <Row below label="Hosts" note="Besides those of all threads"><Text lines={3} value={now.hosts.join('\n')} placeholder="registry.npmjs.org" onChange={(v) => change({ hosts: lines(v) })} /></Row>
          <Row below label="Files" note="Besides the rules of all threads; the last one that fits counts"><FileRules list={now.files} onChange={(files) => change({ files })} /></Row>
        </Sheet>}
      </Section>
      <Section title="Command rules" note="An allowed command runs without asking and outside the sandbox. “Always allow” on a command adds one here. The strictest rule that fits counts." actions={<Button type="button" onClick={() => setAdding(!adding)}>Add</Button>}>
        {adding && <form className="row wrap" onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget), prefix = String(f.get('prefix')).trim().split(/\s+/).filter(Boolean)
          if (prefix.length) set({ rules: [...draft.rules, { action: f.get('action') as CommandRule['action'], prefix, project: String(f.get('project')) || undefined, reason: String(f.get('reason')).trim() || undefined }] })
          setAdding(false)
        }}><select name="action" aria-label="What to do" defaultValue="deny"><option value="deny">Block</option><option value="ask">Ask</option><option value="allow">Allow</option></select><input name="prefix" autoFocus className="grow" aria-label="Command to block" placeholder="Commands starting with, such as: git push|pull" /><select name="project" aria-label="Where"><option value="">everywhere</option>{draft.recentWorkspaces.map((w) => <option key={w} value={w}>{w}</option>)}</select>
          <input name="reason" className="grow" aria-label="Reason" placeholder="Reason, told to the agent (optional)" /><Button kind="primary">Add</Button></form>}
        {!draft.rules.length && <small className="nothing">None yet.</small>}
        {draft.rules.map((r, i) => <Row key={i} label={<code>{r.prefix.join(' ')}</code>} note={[r.project ?? 'everywhere', r.reason].filter(Boolean).join(': ')}><Pick label="Rule" value={r.action} options={WHAT} onChange={(action: CommandRule['action']) => set({ rules: draft.rules.with(i, { ...r, action }) })} /><button type="button" className="icon" aria-label={`Remove the rule for ${r.prefix.join(' ')}`} title={`Remove the rule for ${r.prefix.join(' ')}`} onClick={() => set({ rules: draft.rules.filter((_, j) => j !== i) })}><Trash2 /></button></Row>)}
        {draft.rules.length > 0 && <Row below label="Try a command" note={said ? `${SAYS[said.is]}${said.reason ? ` (${said.reason})` : ''}` : 'See what your rules for all projects say. Nothing is run.'}><input aria-label="Command to try" value={attempt} placeholder="git push origin main" onChange={(e) => setAttempt(e.target.value)} /></Row>}
      </Section>
      {/Windows/.test(navigator.userAgent) && <Section title="Commands on Windows">
        <Row label="Limit where commands write" note="They change files in the project only, without asking each time, and run in PowerShell. They can still read your other files and use the network, which the sandbox on Linux and macOS holds back too. Project folders get an entry in their list of rights."><Switch label="Limit where commands write" on={draft.windowsSandbox} onChange={(windowsSandbox) => set({ windowsSandbox })} /></Row>
      </Section>}
      <Section title="Files">
        <Row below label="Paths and names" note="A path counts with everything below it, from the project when it does not begin with / or ~. A name counts anywhere in the project. The last rule that fits counts, for the agent's tools and for commands in the sandbox."><FileRules list={draft.fileRules} onChange={(fileRules) => set({ fileRules })} /></Row>
        <Row below label="Private files" note="The agent asks before it reads or changes files with these names, and commands in the sandbox see them as empty. A leading ! makes an exception."><Text lines={5} value={draft.privateFiles.join('\n')} placeholder=".env, one per line" onChange={(v) => set({ privateFiles: lines(v) })} /></Row>
      </Section>
      <Section title="Network for commands in the sandbox" note="Needs the program socat. A command that reaches a host could send project files there.">
        <Row label="What they reach" note={draft.commandNet === 'all' ? 'Also programs on this computer that listen on localhost' : 'Over http and https'}><Pick value={draft.commandNet} options={NETS} onChange={(commandNet: NetMode) => set({ commandNet })} /></Row>
        <Row below label="Hosts" note="With package registries listed, installing works without questions. *.example.com takes in everything below it, and a leading ! closes a host."><Text lines={4} value={draft.commandHosts.join('\n')} placeholder="registry.npmjs.org" onChange={(v) => set({ commandHosts: lines(v) })} /></Row>
        <Row label="Further ports" note="Besides 80 and 443, for programs that know SOCKS"><Text settles value={draft.commandPorts.join(', ')} placeholder="22, 5432" onChange={(v) => set({ commandPorts: v.split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 65_536) })} /></Row>
      </Section>
      <Section title="Variables for commands in the sandbox">
        <Row label="Passed on" note="From the environment Zeroth was started in"><Pick value={e.pass} options={{ safe: 'All but passwords and keys', all: 'All', none: 'Only the basic ones' }} onChange={(pass: typeof e.pass) => set({ commandEnv: { ...e, pass } })} /></Row>
        <Row label="Always" note="Names; * stands for any letters"><Text value={e.keep.join(', ')} placeholder="NPM_TOKEN" onChange={(v) => set({ commandEnv: { ...e, keep: v.split(/[\s,]+/).filter(Boolean) } })} /></Row>
        <Row label="Never"><Text value={e.drop.join(', ')} placeholder="AWS_*" onChange={(v) => set({ commandEnv: { ...e, drop: v.split(/[\s,]+/).filter(Boolean) } })} /></Row>
        <Row below label="Set these" note="One NAME=value per line"><Text settles lines={2} value={Object.entries(e.set).map(([k, v]) => `${k}=${v}`).join('\n')} placeholder="CI=1" onChange={(v) => set({ commandEnv: { ...e, set: Object.fromEntries(lines(v).flatMap((l) => { const m = /^([A-Za-z_]\w*)=(.*)$/.exec(l); return m ? [[m[1]!, m[2]!]] : [] })) } })} /></Row>
      </Section>
      <Section title="Approve for me" note="In threads with these permissions the model judges what would be asked.">
        <Row label="May allow" note="It says itself how risky a step is"><Pick value={r.risk} options={{ low: 'Only what is harmless', medium: 'Also what is easy to repair' }} onChange={(risk: typeof r.risk) => set({ reviewer: { ...r, risk } })} /></Row>
        <Row label="Ask me directly after" note="So many refusals in a row in one run"><Num min={1} max={50} unit="refusals" value={r.limit} onChange={(limit) => set({ reviewer: { ...r, limit } })} /></Row>
        <Row below label="Your own rules" note="In plain words"><Text lines={3} value={r.policy} placeholder="For example: Installing packages is fine. Never touch the staging server." onChange={(policy) => set({ reviewer: { ...r, policy } })} /></Row>
      </Section>
      <Lately />
      <Section title="MCP tools that run without asking">
        {!draft.mcpAllowed.length && <small className="nothing">None yet.</small>}
        {draft.mcpAllowed.map((t) => <Row key={t} label={<code>{t}</code>}><button type="button" className="icon" aria-label={`Ask again for ${t}`} title={`Ask again for ${t}`} onClick={() => set({ mcpAllowed: draft.mcpAllowed.filter((x) => x !== t) })}><Trash2 /></button></Row>)}
      </Section>
    </>
  )
}
