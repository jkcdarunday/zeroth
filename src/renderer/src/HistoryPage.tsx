import { useEffect, useState } from 'react'
import type { HistoryEntry, ImageData, Settings } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { Num, Row, Section, Switch, Text } from './SettingsParts'

const day = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const long = (ms: number) => (ms < 60_000 ? 'under a minute' : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`)

/** Which windows were in front and when, with the means to leave things out and to forget. */
export function HistoryPage({ draft, set }: { draft: Settings; set(p: Partial<Settings>): void }) {
  const h = draft.history, put = (p: Partial<typeof h>) => set({ history: { ...h, ...p } })
  const [state, setState] = useState<{ entries: HistoryEntry[]; paused: boolean; problem?: string; days: Record<string, string> }>()
  const [summing, setSumming] = useState<string>(), [note, setNote] = useState<string>(), [picture, setPicture] = useState<{ id: number; image: ImageData }>()
  const sumUp = (d: string) => { setSumming(d); setNote(undefined); api.sumUpDay(d).then(load, (e: Error) => setNote(e.message)).finally(() => setSumming(undefined)) }
  const [query, setQuery] = useState('')
  const load = () => void api.computerHistory().then(setState, () => {})
  useEffect(() => { load(); const t = setInterval(load, 10_000); return () => clearInterval(t) }, [])
  const forget = (which: Parameters<typeof api.forgetHistory>[0]) => void api.forgetHistory(which).then(load)
  const hits = (state?.entries ?? []).filter((e) => `${e.app} ${e.title}`.toLowerCase().includes(query.toLowerCase())).reverse().slice(0, 500)
  const days = [...new Set(hits.map((e) => day(e.from)))]
  return (
    <>
      <Section title="Taking notes">
        <Row label="Note which windows I use" note={state?.problem ?? 'The names of the program and window in front, and when: no sound, nothing you type. It stays on this computer. The agent can look into it for questions about your day, after asking. Private browser windows and password programs are always left out.'}><Switch on={h.on} disabled={!!state?.problem} onChange={(on) => put({ on })} /></Row>
        <Row label="Keep a small picture of each window" note="So that the agent can find what you saw, not only where. The pictures stay on this computer, in a folder only you can read."><Switch on={h.pictures} disabled={!h.on} onChange={(pictures) => put({ pictures })} /></Row>
        <Row label="Sum up each day" note="Your model writes a few sentences about a day once it is over"><Switch on={h.sumUp} disabled={!h.on} onChange={(sumUp) => put({ sumUp })} /></Row>
        <Row label="Forget after"><Num min={1} max={365} unit="days" value={h.days} onChange={(days) => put({ days })} /></Row>
        <Row below label="Never note windows with these words"><Text lines={2} value={h.exclude.join('\n')} placeholder="Signal, one word or name per line" onChange={(v) => put({ exclude: v.split('\n').map((x) => x.trim()).filter(Boolean) })} /></Row>
      </Section>
      <Section title="Noted so far" actions={<><input type="search" aria-label="Search the history" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        {h.on && <Button type="button" onClick={() => void api.pauseHistory(!state?.paused).then(load)}>{state?.paused ? 'Go on' : 'Pause'}</Button>}
        {!!state?.entries.length && <select aria-label="Delete" value="" onChange={(e) => { const v = e.target.value; if (v === 'all') { if (confirm('Delete the whole history?')) forget('all') } else if (v.startsWith('app:')) forget({ app: v.slice(4) }); else forget({ last: Number(v) }) }}>
          <option value="" disabled>Delete…</option><option value={600_000}>The last 10 minutes</option><option value={3_600_000}>The last hour</option><option value={86_400_000}>The last 24 hours</option><option value="all">Everything</option>
          <optgroup label="All of one program">{[...new Set(state.entries.map((e) => e.app))].sort().map((a) => <option key={a} value={`app:${a}`}>{a}</option>)}</optgroup></select>}</>} />
      {note && <small className="bad" role="status">{note}</small>}
      {!hits.length && <small className="nothing">Nothing yet.</small>}
      {days.map((d) => <section key={d} className="timeline-day"><div className="row middle"><strong className="grow">{new Date(`${d}T12:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</strong><Button type="button" disabled={!!summing} onClick={() => sumUp(d)}>{summing === d ? 'Writing…' : state?.days[d] ? 'Sum up again' : 'Sum up'}</Button><Button type="button" onClick={() => forget({ day: d })}>Delete day</Button></div>
        {state?.days[d] && <p className="day-summary">{state.days[d]}</p>}
        {hits.filter((e) => day(e.from) === d).map((e) => <div className="row middle" key={e.id}><small>{clock(e.from)}</small><span className="grow" title={e.title}><b>{e.app}</b> {e.title}</span>{picture?.id === e.id && <img className="history-picture" alt="" src={`data:${picture.image.mime};base64,${picture.image.base64}`} />}<small>{long(e.to - e.from)}</small>{e.picture && <Button type="button" onClick={() => (picture?.id === e.id ? setPicture(undefined) : void api.historyPicture(e.id).then((image) => image && setPicture({ id: e.id, image }), () => {}))}>{picture?.id === e.id ? 'Hide' : 'Picture'}</Button>}<button type="button" className="icon" aria-label={`Delete ${e.title}`} title={`Delete ${e.title}`} onClick={() => forget({ id: e.id })}>×</button></div>)}</section>)}
    </>
  )
}
