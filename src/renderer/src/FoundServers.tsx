import { Radar } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ExtensionInfo, FoundServer, ProviderConfig } from '../../shared/types'
import { api, isRemote } from './api'
import type { ModelsByProvider } from './App'
import { Button } from './Button'
import { defaults } from './SettingsCode'
import { Pick, Row, Section } from './SettingsParts'

const LOCAL = /^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0)/
/** Asks for an address and finds out what answers there. */
export function AddByAddress({ providers, extensions, onSave }: { providers: ProviderConfig[]; extensions: ExtensionInfo[]; onSave(p: ProviderConfig[]): void }) {
  const [address, setAddress] = useState(''), [key, setKey] = useState<string>(), [problem, setProblem] = useState<string>(), [busy, setBusy] = useState(false)
  const [hosts, setHosts] = useState<string[]>([]), [via, setVia] = useState('')
  useEffect(() => { if (!isRemote) void api.sshAliases().then((l) => setHosts(l.filter((h) => !h.startsWith('wsl:'))), () => {}) }, [])
  const add = async () => {
    setBusy(true); setProblem(undefined)
    try {
      if (via) {
        const found = await api.serversOn(via, address)
        if (found.some((f) => f.needsKey) && !key?.trim()) { setKey(''); return setProblem('This server asks for a key.') }
        return onSave(found.reduce((l, f) => withServer(l, extensions, f, key?.trim()), providers))
      }
      const f = await api.serverAt(address)
      if (f.needsKey && !key?.trim()) { setKey(''); setProblem('This server asks for a key.') } else onSave(withServer(providers, extensions, f, key?.trim()))
    } catch (e) { setProblem((e as Error).message) } finally { setBusy(false) }
  }
  return <form className="by-address" onSubmit={(e) => { e.preventDefault(); if ((via || address.trim()) && !busy) void add() }}>
    {hosts.length > 0 && <Pick label="Computer" value={via} options={{ '': 'By its address', ...Object.fromEntries(hosts.map((h) => [h, `On ${h}, over SSH`])) }} onChange={(v) => { setVia(v); setProblem(undefined) }} />}
    <input autoFocus aria-label="Address of the server" placeholder={via ? 'Port, or empty to look' : 'http://192.168.1.20:8080'} value={address} onChange={(e) => { setAddress(e.target.value); setKey(undefined); setProblem(undefined) }} />
    {key !== undefined && <input autoFocus type="password" aria-label="Its key" placeholder="Its key" value={key} onChange={(e) => setKey(e.target.value)} />}
    <Button disabled={(!via && !address.trim()) || busy}>{busy ? 'Looking…' : 'Add'}</Button>
    {problem && <small className="bad" role="status">{problem}</small>}</form>
}
/** One of the same address is changed instead of added twice. */
const withServer = (providers: ProviderConfig[], extensions: ExtensionInfo[], f: FoundServer, apiKey?: string): ProviderConfig[] => {
  const same = providers.find((p) => p.options.baseUrl === f.address && p.via === f.via), key = apiKey ? { apiKey } : {}
  if (same) return providers.map((p) => (p === same ? { ...p, kind: f.kind, options: { ...p.options, ...key } } : p))
  return [...providers, { id: `p${Date.now().toString(36)}${providers.length}`, name: providers.some((p) => p.name === f.name) ? `${f.name} (${f.via ?? new URL(f.address).host})` : f.name, kind: f.kind, ...(f.via && { via: f.via }), options: { ...defaults(extensions.find((e) => e.id === f.kind)), baseUrl: f.address, ...key } }]
}

/** Model servers on this computer that Zeroth does not use yet. It looks when this is shown, and on request. */
export function FoundServers({ providers, models, extensions, plain, onSave, onReload }: { providers: ProviderConfig[]; models: ModelsByProvider; extensions: ExtensionInfo[]; /** Only the rows, for the first start. */ plain?: boolean; onSave(p: ProviderConfig[]): void; onReload(): void }) {
  const [found, setFound] = useState<FoundServer[]>(), [looking, setLooking] = useState(false)
  const look = useCallback(() => { setLooking(true); void api.findServers().then(setFound, () => setFound([])).finally(() => setLooking(false)) }, [])
  // What is added goes off the list.
  const known = providers.map((p) => `${p.id} ${String(p.options.baseUrl)}`).join()
  useEffect(look, [look, known])
  const add = (f: FoundServer) => {
    const taken = providers.some((p) => p.name === f.name)
    onSave([...providers, { id: `p${Date.now().toString(36)}`, name: taken ? `${f.name} (${new URL(f.address).port})` : f.name, kind: f.kind, options: { ...defaults(extensions.find((e) => e.id === f.kind)), baseUrl: f.address } }])
  }
  // One of the same kind that does not answer has probably moved.
  const silent = (f: FoundServer) => providers.find((p) => p.kind === f.kind && !p.via && p.options.run !== 'start' && LOCAL.test(String(p.options.baseUrl)) && !!models[p.id]?.error)
  const move = (p: ProviderConfig, f: FoundServer) => { onSave(providers.map((x) => (x.id === p.id ? { ...x, options: { ...x.options, baseUrl: f.address } } : x))); setTimeout(onReload, 300) }
  const rows = found?.map((f) => {
    const old = silent(f)
    return <Row key={f.address} className="server" label={<><Radar /><span translate="no">{f.name}</span></>} note={<><span translate="no">{f.address}</span>{f.needsKey ? <span> · asks for a key</span> : f.models !== undefined && <span>{` · ${f.models} model${f.models === 1 ? '' : 's'}`}</span>}{old && <><br /><span>{`${old.name} does not answer at ${String(old.options.baseUrl)}`}</span></>}</>}>
      {old && <Button type="button" onClick={() => move(old, f)}>Use this address</Button>}<Button type="button" onClick={() => add(f)}>Add</Button></Row>
  })
  if (plain) return <>{found?.map((f) => { const old = silent(f); return <div key={f.address} className="row"><Radar /><span className="grow"><strong translate="no">{f.name}</strong><small><span translate="no">{f.address.replace(/^https?:\/\//, '')}</span>{f.needsKey ? <span> · asks for a key</span> : f.models !== undefined && <span>{` · ${f.models} model${f.models === 1 ? '' : 's'}`}</span>}</small></span>
    <Button type="button" aria-label={`Use ${f.name}`} onClick={() => (old ? move(old, f) : add(f))}>Use</Button></div> })}</>
  return (
    <Section title="Found on this computer" note="Model servers that run here and are not in the list above. Zeroth only asks them what they are." actions={<Button type="button" disabled={looking} onClick={look}>{looking ? 'Looking…' : 'Look again'}</Button>}>
      {rows?.length ? rows : <small className="nothing">{found ? 'No others.' : 'Looking…'}</small>}
    </Section>
  )
}
