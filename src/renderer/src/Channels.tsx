import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Dot } from '../../shared/dots'
import type { Channel } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { hostName, projectName } from './places'
import { type PageProps, Pick, Row, Section, Switch, Text } from './SettingsParts'

const KINDS: Record<Channel['kind'], { name: string; note: string; fields: [string, string, string, boolean?][] }> = {
  telegram: { name: 'Telegram', note: 'Make a bot by writing to @BotFather there, and put its token here.', fields: [['token', 'Token of the bot', '123456:ABC…', true]] },
  slack: { name: 'Slack', note: 'Make an app at api.slack.com with Socket Mode, the rights chat:write and im:history, the event message.im, and interactivity.', fields: [['token', 'Bot token', 'xoxb-…', true], ['appToken', 'App token', 'xapp-…', true]] },
  mail: { name: 'Mail', note: 'Only sends. Answers by mail are not read, because anyone can forge a sender.', fields: [['to', 'To', 'you@example.org'], ['host', 'Server for sending', 'smtp.example.org'], ['port', 'Port', '465'], ['user', 'User name', ''], ['password', 'Password', '', true], ['from', 'From, if different', '']] },
  push: { name: 'Push messages (ntfy)', note: 'Install the ntfy app and choose a topic that nobody can guess, or use a server of your own. Whoever knows the topic can read along.', fields: [['url', 'Address with the topic', 'https://ntfy.sh/your-topic'], ['token', 'Token, if the server wants one', '', true]] },
}
const ABOUT: [Channel['about'][number], string][] = [['approvals', 'Approvals'], ['questions', 'Questions'], ['finished', 'Finished threads']]

/** Ways to be reached away from the computer. */
export function Channels({ draft, set }: PageProps) {
  const [dots, setDots] = useState<Dot[]>([])
  useEffect(() => { api.dots().then(setDots, () => {}) }, [])
  const [problems, setProblems] = useState<Record<string, string>>({}), [code, setCode] = useState<{ id: string; code: string }>(), [said, setSaid] = useState<{ id: string; text: string }>()
  useEffect(() => { const look = () => void api.channelState().then(setProblems, () => {}); look(); const t = setInterval(look, 3000); return () => clearInterval(t) }, [])
  useEffect(() => setCode(undefined), [draft.channels.map((c) => c.options.person).join()])
  const change = (id: string, patch: Partial<Channel>) => set({ channels: draft.channels.map((c) => (c.id === id ? { ...c, ...patch } : c)) })
  const add = (kind: Channel['kind']) => set({ channels: [...draft.channels, { id: crypto.randomUUID(), kind, on: true, options: {}, about: ['approvals', 'questions', 'finished'], listen: kind === 'telegram' || kind === 'slack', project: '' }] })
  const tell = (id: string, job: Promise<unknown>, ok?: string) => void job.then(() => ok && setSaid({ id, text: ok }), (e: Error) => setSaid({ id, text: e.message }))
  return <Section title="Channels" note="Be told in a chat, by mail or on your phone when a thread needs you or is finished, and answer from there. What a thread says then passes through that service." actions={<select className="add" aria-label="Add a channel" value="" onChange={(e) => { if (e.target.value) add(e.target.value as Channel['kind']) }}><option value="">Add…</option>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select>}>
    {!draft.channels.length && <small className="nothing">None yet.</small>}
    {draft.channels.map((c) => {
      const kind = KINDS[c.kind]
      // From another version of the app.
      if (!kind) return null
      const chat = c.kind === 'telegram' || c.kind === 'slack'
      return <details key={c.id} className="channel" open={!c.options.to && !c.options.person && !c.options.url}>
        <summary>{kind.name}<small>{!c.on ? 'Off' : problems[c.id] ?? (chat && !c.options.person ? 'Not connected to a chat yet' : 'On')}</small></summary>
        <Row label="On" note={kind.note}><Switch on={c.on} onChange={(on) => change(c.id, { on })} /></Row>
        {kind.fields.map(([key, label, placeholder, secret]) => <Row key={key} label={label}><Text secret={secret} placeholder={placeholder} value={c.options[key] ?? ''} onChange={(v) => change(c.id, { options: { ...c.options, [key]: v.trim() } })} /></Row>)}
        {chat && <Row label="Your chat" note={code?.id === c.id ? <>Write this to the bot within ten minutes: <code>{code.code}</code></> : c.options.person ? 'Connected. Only you are listened to there.' : 'Shows a code that you write to the bot, so that it knows you.'}><Button type="button" onClick={() => void api.connectChannel(c.id).then((x) => setCode({ id: c.id, code: x }), (e: Error) => setSaid({ id: c.id, text: e.message }))}>{c.options.person ? 'Connect another' : 'Connect'}</Button></Row>}
        {chat && <Row label="Listen" note="Answer questions and start threads from there"><Switch on={c.listen} onChange={(listen) => change(c.id, { listen })} /></Row>}
        {chat && c.listen && <Row label="New threads begin in"><Pick value={c.project} options={[['', 'No project'], ...dots.map((d): [string, string] => [`dot:${d.id}`, d.name]), ...draft.recentWorkspaces.map((p): [string, string] => [p, hostName(p) ? `${projectName(draft, p)} (${hostName(p)})` : projectName(draft, p)])]} onChange={(project) => change(c.id, { project })} /></Row>}
        {ABOUT.map(([k, label]) => <Row key={k} label={label} note={k === 'finished' ? 'Threads begun there are always told' : undefined}><Switch on={c.about.includes(k)} onChange={(on) => change(c.id, { about: on ? [...c.about, k] : c.about.filter((x) => x !== k) })} /></Row>)}
        {said?.id === c.id && <p className="hint">{said.text}</p>}
        <Row label=""><Button type="button" onClick={() => tell(c.id, api.testChannel(c.id), 'Sent.')}>Send a test</Button><button type="button" className="icon" aria-label={`Remove ${kind.name}`} title={`Remove ${kind.name}`} onClick={() => set({ channels: draft.channels.filter((x) => x.id !== c.id) })}><Trash2 /></button></Row>
      </details>
    })}
  </Section>
}
