import { relayKey } from '../../shared/relayKey'
import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { renderSVG } from 'uqr'
import type { HostInfo, RemoteInfo } from '../../shared/api'
import type { DeviceRight, Settings } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { Channels } from './Channels'
import { Num, type PageProps, Pick, Row, Section, Switch, Text } from './SettingsParts'

const RIGHTS: [DeviceRight, string, string][] = [
  ['files', 'Files and folders', 'Edit files, open other folders, move and delete threads'], ['terminals', 'Terminals', 'Use a terminal on this computer, which can do everything you can'], ['browser', 'The browser', 'Click and type in pages, with your sign-ins'],
  ['schedules', 'Scheduled tasks', 'Add, change and run them'], ['git', 'Commits and pull requests', 'Commit, push, review and merge']]

export function Connections({ draft, set, saved, hosts }: PageProps & { saved: Settings; hosts: HostInfo[] }) {
  const [aliases, setAliases] = useState<string[]>([])
  const [name, setName] = useState(''), [adding, setAdding] = useState(false)
  const [info, setInfo] = useState<RemoteInfo>()
  const [link, setLink] = useState<{ url: string; until: number; app?: string }>()
  const [problem, setProblem] = useState<string>()
  const rc = draft.remoteControl
  const fail = (e: Error) => setProblem(e.message)
  useEffect(() => { api.sshAliases().then(setAliases, () => {}) }, [])
  useEffect(() => { api.remoteInfo().then(setInfo, fail) }, [saved.remoteControl, saved.devices])
  // The link works once, so it goes away when a device used it.
  useEffect(() => setLink(undefined), [saved.devices.length, saved.remoteControl])
  const add = () => { const n = name.trim(); if (n && !draft.sshHosts.includes(n)) set({ sshHosts: [...draft.sshHosts, n] }); setName(''); setAdding(false) }
  return (
    <>
      <Section title="Projects on other computers" note={<>The agent works there, over SSH, while the models stay on your servers. It needs Node.js 22 or newer there. Work goes on when the connection is lost, and waits when it needs a model. Linux inside Windows (WSL) is added the same way, as <code>wsl:Ubuntu</code>.</>} actions={<Button type="button" onClick={() => setAdding(!adding)}>Add</Button>}>
        {adding && <form className="row" onSubmit={(e) => { e.preventDefault(); add() }}>
          <input autoFocus className="grow" aria-label="SSH name" list="ssh-aliases" placeholder="Name from your SSH configuration, user@host or wsl:name" value={name} onChange={(e) => setName(e.target.value)} />
          <datalist id="ssh-aliases">{aliases.filter((a) => !draft.sshHosts.includes(a)).map((a) => <option key={a} value={a} />)}</datalist>
          <Button kind="primary">Add computer</Button></form>}
        {!draft.sshHosts.length && <small className="nothing">None yet.</small>}
        {draft.sshHosts.map((h) => {
          const now = hosts.find((x) => x.name === h)
          return <Row key={h} label={<span translate="no">{h}</span>} bad={!!now?.error} note={now?.error}>
            <span className={`state ${now?.status === 'on' ? 'on' : now?.error ? 'off' : ''}`}>{now?.status === 'on' ? `Connected${now.sandbox ? '' : ', without a sandbox for commands'}` : now?.status === 'connecting' ? 'Connecting…' : 'Not connected'}</span>
            {now && now.status !== 'connecting' && <Button type="button" onClick={() => (now.status === 'on' ? api.disconnectHost(h) : api.connectHost(h)).catch(() => {})}>{now.status === 'on' ? 'Disconnect' : 'Connect'}</Button>}
            {!h.startsWith('wsl:') && <Button type="button" title={`Copies “ssh ${h}”`} onClick={() => void navigator.clipboard.writeText(`ssh ${h}`)}>Copy command</Button>}
            <button type="button" className="icon" aria-label={`Remove ${h}`} title={`Remove ${h}`} onClick={() => set({ sshHosts: draft.sshHosts.filter((x) => x !== h) })}><Trash2 /></button></Row>
        })}
        {hosts.filter((h) => h.status === 'on' && !h.name.startsWith('wsl:')).map((h) => <Ports key={h.name} host={h} />)}
      </Section>
      <Section title="Zeroth on another device">
        <Row label="Remote control" note="Follow threads, talk to the agent and answer its questions from a phone or another computer"><Switch on={rc.on} onChange={(on) => set({ remoteControl: { ...rc, on } })} /></Row>
        {rc.on && <>
          <Row label="Reachable at" note={rc.address === '127.0.0.1' ? 'Reach it through an SSH tunnel or a private network tool such as Tailscale.' : (rc.https ? '' : 'The connection is not encrypted. ') + 'Choose the address of a private network such as Tailscale or WireGuard, or a network where you trust everyone.'}>
            <Pick value={rc.address} options={[['127.0.0.1', 'This computer only'], ...[...new Set([...(info?.addresses ?? []), ...(rc.address === '127.0.0.1' ? [] : [rc.address])])].map((a): [string, string] => [a, a])]} onChange={(address) => set({ remoteControl: { ...rc, address } })} /></Row>
          <Row label="Port"><Num min={1024} max={65535} value={rc.port} onChange={(port) => set({ remoteControl: { ...rc, port } })} /></Row>
          <Row label="Encrypted (https)" note="Phones allow the microphone and notifications only then"><Switch on={rc.https} onChange={(https) => set({ remoteControl: { ...rc, https } })} /></Row>
          {rc.https && <Row label="Certificate" note={rc.cert && rc.key ? 'The files of yours are used.' : 'Made by Zeroth, so a browser warns once. Leave empty, or give files from elsewhere, such as those of "tailscale cert".'}><Text label="Certificate file" placeholder="Certificate file" value={rc.cert} onChange={(cert) => set({ remoteControl: { ...rc, cert: cert.trim() } })} /><Text label="Key file" placeholder="Key file" value={rc.key} onChange={(key) => set({ remoteControl: { ...rc, key: key.trim() } })} /></Row>}
          {rc.https && info?.running && info.ownAuthority && <Row label="Without a warning" note={<>Open <code>https://{rc.address}:{rc.port}/zeroth.crt</code> on the device and let it trust that certificate. It can vouch only for private addresses.</>} />}
          <Row label="Reachable from anywhere" note="For the Android app. It finds this computer by a key instead of an address, through most routers, and the connection is encrypted from end to end. Only paired phones get in."><Switch on={rc.anywhere} onChange={(anywhere) => set({ remoteControl: { ...rc, anywhere } })} /></Row>
          {rc.anywhere && <Row label="Relay" note={rc.relay && !relayKey(rc.relay) ? 'That is not the key of a relay.' : <>Only for networks where the app cannot get through. Run <code>0th relay</code> on a computer with a public address, and put the key it prints here.</>}><Text label="Key of the relay" placeholder="None" value={rc.relay ?? ''} onChange={(relay) => set({ remoteControl: { ...rc, relay: relay.trim().toLowerCase() } })} /></Row>}
          {info?.error && <p className="bad">{info.error}</p>}
          {info?.running && (link
            ? <div className="pair"><div className="qr" role="img" aria-label="Pairing code" dangerouslySetInnerHTML={{ __html: renderSVG(link.app ?? link.url) }} /><div><p>Scan this with the device, or open the link there. It works once, for five minutes.</p><code>{link.app ?? link.url}</code>{link.app && <><p>In a browser, open this instead:</p><code>{link.url}</code></>}</div></div>
            : <Row label="Another device" note="Shows a code to scan"><Button type="button" onClick={() => api.pairDevice().then(setLink, fail)}>Pair a device</Button></Row>)}
        </>}
      </Section>
      {rc.on && <Section title="What devices may do" note="Beside following threads and talking to agents. Settings and full access stay on this computer.">{RIGHTS.map(([k, label, note]) => <Row key={k} label={label} note={note}><Switch on={rc.may.includes(k)} onChange={(on) => set({ remoteControl: { ...rc, may: on ? [...rc.may, k] : rc.may.filter((x) => x !== k) } })} /></Row>)}</Section>}
      {!!saved.devices.length && <Section title="Paired devices">{saved.devices.map((d) => <Row key={d.id} label={<span translate="no">{d.name}</span>} note={`Paired ${new Date(d.added).toLocaleDateString()}`}><Button type="button" onClick={() => api.removeDevice(d.id).catch(fail)}>Remove</Button></Row>)}</Section>}
      <Channels draft={draft} set={set} />
      {problem && <p className="bad">{problem}</p>}
    </>
  )
}

/** Servers there that are reachable here. */
function Ports({ host }: { host: HostInfo }) {
  const [port, setPort] = useState(''), [problem, setProblem] = useState<string>()
  return <Row label={`Ports of ${host.name}`} bad={!!problem} note={problem ?? 'A server there opens here as localhost. Links to localhost in its threads do this by themselves.'}>
    {(host.ports ?? []).map((p) => <Button type="button" key={p.port} title="Close it" onClick={() => void api.closePort(host.name, p.port)}>{p.port === p.local ? p.port : `${p.port} → ${p.local}`} ×</Button>)}
    <input aria-label={`Port of ${host.name}`} inputMode="numeric" placeholder="8000" value={port} onChange={(e) => setPort(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && port) { e.preventDefault(); setProblem(undefined); api.forwardPort(host.name, Number(port)).then(() => setPort(''), (x: Error) => setProblem(x.message)) } }} /></Row>
}
