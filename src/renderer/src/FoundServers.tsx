import { Radar } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ExtensionInfo, FoundServer, ProviderConfig } from '../../shared/types'
import { api } from './api'
import type { ModelsByProvider } from './App'
import { defaults } from './SettingsCode'
import { Row, Section } from './SettingsParts'

const LOCAL = /^https?:\/\/(localhost|127\.|\[::1\]|0\.0\.0\.0)/
/** Model servers on this computer that Zeroth does not use yet. It looks when this is shown, and on request. */
export function FoundServers({ providers, models, extensions, plain, onSave, onReload }: { providers: ProviderConfig[]; models: ModelsByProvider; extensions: ExtensionInfo[]; /** Without a frame, for the first start. */ plain?: boolean; onSave(p: ProviderConfig[]): void; onReload(): void }) {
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
  const silent = (f: FoundServer) => providers.find((p) => p.kind === f.kind && p.options.run !== 'start' && LOCAL.test(String(p.options.baseUrl)) && !!models[p.id]?.error)
  const move = (p: ProviderConfig, f: FoundServer) => { onSave(providers.map((x) => (x.id === p.id ? { ...x, options: { ...x.options, baseUrl: f.address } } : x))); setTimeout(onReload, 300) }
  const rows = found?.map((f) => {
    const old = silent(f)
    return <Row key={f.address} className="server" label={<><Radar /><span translate="no">{f.name}</span></>} note={<><span translate="no">{f.address}</span>{f.needsKey ? <span> · asks for a key</span> : f.models !== undefined && <span>{` · ${f.models} model${f.models === 1 ? '' : 's'}`}</span>}{old && <><br /><span>{`${old.name} does not answer at ${String(old.options.baseUrl)}`}</span></>}</>}>
      {old && <button type="button" className="primary" onClick={() => move(old, f)}>Use this address</button>}{!(plain && old) && <button type="button" className={old ? '' : 'primary'} onClick={() => add(f)}>Add</button>}</Row>
  })
  if (plain) return rows?.length ? <div className="found-here" role="group" aria-label="Found on this computer"><h2>Found on this computer</h2>{rows}</div> : null
  return (
    <Section title="Found on this computer" note="Model servers that run here and are not in the list above. Zeroth only asks them what they are." actions={<button type="button" disabled={looking} onClick={look}>{looking ? 'Looking…' : 'Look again'}</button>}>
      {rows?.length ? rows : <small className="nothing">{found ? 'No others.' : 'Looking…'}</small>}
    </Section>
  )
}
