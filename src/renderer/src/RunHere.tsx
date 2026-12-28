import { Box, Check, Server, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type ModelServer, type OfferedFamily, best, slow, suggest } from '../../shared/models'
import type { Settings, ShippedExtension } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { Bar, addLlama, gb, useModelsState } from './ModelParts'

export const QVAC = 'qvac'
/** A server that Zeroth runs itself, and whether it has a model already. */
const ours = (s: ModelServer) => s.kind === QVAC || s.own
const stocked = (s: ModelServer) => s.models.some((m) => m.note !== 'not downloaded yet')

/** Leads from nothing to a first model, without a server. Everything goes on when this is left, since main does the work. */
export function RunHere({ settings, shipped, onSave, onChoose }: { settings: Settings; shipped: ShippedExtension[]; onSave(p: Partial<Settings>): Promise<void>; /** The page with all models, for this server. */ onChoose(server: string): void }) {
  const { state, load, problem, setProblem } = useModelsState(settings.providers), [offers, setOffers] = useState<{ of: string; list: OfferedFamily[] }>()
  const act = (job: () => Promise<unknown>) => { setProblem(undefined); void job().then(load, (e: Error) => { setProblem(e.message); load() }) }

  const qvac = shipped.find((s) => s.id === QVAC && s.runs), mine = state?.servers.filter(ours) ?? []
  const server = mine.find(stocked) ?? mine.find((s) => s.kind === QVAC && !s.error) ?? mine[0]
  const busy = state?.downloads.filter((d) => d.state === 'running') ?? [], failed = state?.downloads.find((d) => d.state === 'failed')
  const installing = busy.find((d) => d.key === `extension:${QVAC}`), fetching = busy.find((d) => d.key === 'llama.cpp')
  const empty = server && !stocked(server) && server.can.find && !server.error ? server.id : undefined
  useEffect(() => {
    if (!empty) return
    let on = true
    void api.findModels(empty, '').then((list) => { if (on) setOffers({ of: empty, list }) }, (e: Error) => { if (on) { setOffers({ of: empty, list: [] }); setProblem(e.message) } })
    return () => { on = false }
  }, [empty])

  if (!state) return problem ? <p className="bad" role="status">{problem}</p> : <small>Looking…</small>
  const stop = (key: string, name: string) => <button type="button" className="icon" aria-label={`Stop ${name}`} title="Stop" onClick={() => void api.stopDownload(key)}><X /></button>
  const good = offers?.of === empty ? suggest(offers?.list ?? [], state.memory).slice(0, 3) : []
  const coming = server && busy.find((d) => d.providerId === server.id)
  return <div className="run-here" role="group" aria-label="Run models in Zeroth">
    {installing ? <div className="row"><Box /><span className="grow"><strong>Installing QVAC…</strong><small>This can take some minutes. You can go on meanwhile.</small></span>{stop(installing.key, 'QVAC')}</div>
      : fetching ? <div className="row"><Server /><span className="grow"><strong>Fetching llama.cpp…</strong><Bar d={fetching} /></span>{stop(fetching.key, 'llama.cpp')}</div>
      : !server || (server.own && !state.llama.program) ? <>
        {qvac && <div className="row best"><Box /><span className="grow"><strong><span translate="no">QVAC</span><small className="tag">Suggested</small></strong><small>{`Runs models inside Zeroth. Fetches ${qvac.size ?? 'its packages'} once.`}</small></span>
          <Button type="button" kind="primary" onClick={() => act(() => api.changeExtension(QVAC, 'install'))}>Install</Button></div>}
        <div className="row"><Server /><span className="grow"><strong translate="no">llama.cpp</strong><small>A server that Zeroth fetches, starts and stops</small></span>
          <Button type="button" className={qvac ? '' : 'primary'} onClick={() => act(() => addLlama(settings, state.llama, onSave))}>Set up</Button></div></>
      : stocked(server) ? <div className="row"><Check className="good" /><span className="grow"><strong translate="no">{server.name}</strong><small translate="no">{server.models.filter((m) => m.note !== 'not downloaded yet').map((m) => m.name ?? m.id).join(', ')}</small></span>{server.can.find && <Button type="button" onClick={() => onChoose(server.id)}>More models</Button>}</div>
      : coming ? <div className="row"><Box /><span className="grow"><strong translate="no">{coming.name}</strong><small>{coming.total ? `${gb(coming.done)} of ${gb(coming.total)}. You can go on meanwhile.` : 'Starting…'}</small><Bar d={coming} /></span>{stop(coming.key, coming.name)}</div>
      : <><h2>{server.error ? `${server.name} is not ready` : `${server.name} is ready. Get a model for it:`}</h2>
        {server.error && <small className="bad">{server.error}</small>}
        {empty && offers?.of !== empty && <small>Looking for models that fit this computer…</small>}
        {good.map((f, i) => { const m = best(f.sizes!, state.memory)!, room = state.memory.disk.free > m.bytes + 5e8; return <div key={f.id} className="row"><span className="grow"><strong><span translate="no">{f.name}</span>{i === 0 && <small className="tag">Best for this computer</small>}</strong><small>{[f.about, m.vision && 'sees pictures', gb(m.bytes), slow(m.bytes, state.memory) && 'slow here'].filter(Boolean).join(' · ')}</small></span>
          <Button type="button" className={i === 0 ? 'primary' : ''} disabled={!room} title={room ? undefined : 'There is not enough room on the disk'} aria-label={`Get ${f.name}`} onClick={() => act(() => api.getModel(server.id, m.id, f.name))}>Get</Button></div> })}
        <Button type="button" kind="link" onClick={() => onChoose(server.id)}>{good.length ? 'See all models' : 'Choose a model'}</Button></>}
    {!busy.length && (problem ?? failed?.error) && <small className="bad" role="status">{problem ?? failed?.error}</small>}
  </div>
}

/** One line about what is on its way, for places that are about something else. */
export function Coming({ settings, onChoose }: { settings: Settings; /** Back to the choice of a model. */ onChoose(): void }) {
  const { state } = useModelsState(settings.providers)
  const d = state?.downloads.find((x) => x.state === 'running' && (x.key.startsWith('extension:') || x.key === 'llama.cpp')) ?? state?.downloads.find((x) => x.state === 'running')
  if (!state || (!d && state.servers.some(stocked))) return null
  return <div className="coming" role="status">{d ? <><small><span translate="no">{d.name}</span>{d.total ? <span>{` · ${gb(d.done)} of ${gb(d.total)}`}</span> : <span> is being installed</span>}</small>{d.total > 0 && <Bar d={d} />}</> : <><small>There is no model yet.</small><Button type="button" kind="link" onClick={onChoose}>Choose one</Button></>}</div>
}
