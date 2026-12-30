import { Pause, Play, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type Dot, type DotChange, type DotLook, NEW_LOOK } from '../../shared/dots'
import type { ThreadMeta } from '../../shared/types'
import { Place } from './Place'
import { api } from './api'
import { Button } from './Button'
import type { Mood } from './Pet'
import { Num, Row, Section, Segments, Switch, Text } from './SettingsParts'
import { Empty } from './Empty'

/** Drawn from a few parts, so that each looks like itself. */
export function Face({ look: l, mood = 'rest', size = 22 }: { look: DotLook; mood?: Mood; size?: number }) {
  const dark = '#14181f'
  return <svg className={`face ${mood}`} viewBox="0 0 48 48" width={size} height={size} role="img" aria-label={{ rest: 'Resting', work: 'Working', ask: 'Needs you', done: 'Has news', fail: 'Something went wrong' }[mood]}>
    {l.extra === 'antenna' && <g stroke={l.colour} strokeWidth="2.5" fill={l.colour}><path d="M24 9V3" /><circle cx="24" cy="3" r="2.4" /></g>}
    {l.shape === 'round' ? <circle cx="24" cy="26" r="18" fill={l.colour} /> : l.shape === 'square' ? <rect x="6" y="8" width="36" height="36" rx="10" fill={l.colour} /> : l.shape === 'drop' ? <path d="M24 5c9 9 17 16 17 25a17 15 0 0 1-34 0C7 21 15 14 24 5z" fill={l.colour} /> : <path d="M13 42a9 9 0 0 1-3-17 11 11 0 0 1 20-9 10 10 0 0 1 10 12 7.5 7.5 0 0 1-3 14z" fill={l.colour} />}
    <g className="eyes" fill={dark} stroke={dark} strokeWidth="2.6" strokeLinecap="round">{l.eyes === 'dots' ? <><circle cx="17.5" cy="25" r="2" stroke="none" /><circle cx="30.5" cy="25" r="2" stroke="none" /></> : l.eyes === 'wide' ? <g stroke="none"><circle cx="17.5" cy="25" r="5" fill="#fff" /><circle cx="30.5" cy="25" r="5" fill="#fff" /><circle cx="18.5" cy="25.5" r="2.3" /><circle cx="31.5" cy="25.5" r="2.3" /></g> : l.eyes === 'lines' ? <path d="M17.5 22v6M30.5 22v6" fill="none" /> : <path d="M14 25q3.5 3 7 0M27 25q3.5 3 7 0" fill="none" />}</g>
    {l.glasses !== 'none' && <g fill="none" stroke={dark} strokeWidth="1.8">{l.glasses === 'round' ? <><circle cx="17.5" cy="25" r="6.5" /><circle cx="30.5" cy="25" r="6.5" /></> : <><rect x="11" y="19" width="12" height="11" rx="2" /><rect x="25" y="19" width="12" height="11" rx="2" /></>}</g>}
    {l.extra === 'hat' && <path d="M13 12h22l-3-9H16zM8 12h32" fill={dark} stroke={dark} strokeWidth="3" strokeLinecap="round" />}
    {l.extra === 'bow' && <path d="M24 9l-8-5v10zM24 9l8-5v10z" fill="#e5487f" />}
    {l.extra === 'scarf' && <path d="M10 37q14 7 28 0l-1 5q-13 5-26 0zM31 39l3 8 4-2-3-7z" fill="#d64545" />}
  </svg>
}
const ago = (n: number) => new Date(n).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const KIND = { woke: 'Woke', did: 'Did', needs: 'Needs you', note: 'Note' }
const COLOURS = ['#5b8def', '#3fb68b', '#e0a13a', '#e0685c', '#b072e0', '#4fb8c9', '#d97fae', '#8f98a8']

/** The user's lasting assistants, and everything about one. */
export function Dots({ dots, threads, onOpen, onClose, onError }: { dots: Dot[]; threads: ThreadMeta[]; onOpen(threadId: string): void; onClose(): void; onError(e: unknown): void }) {
  const [id, setId] = useState(dots[0]?.id), [name, setName] = useState(''), d = dots.find((x) => x.id === id)
  useEffect(() => { if (!d && dots.length) setId(dots.at(-1)!.id) }, [dots.length])
  const set = (c: DotChange) => void api.changeDot(d!.id, c).catch(onError)
  const look = (l: Partial<DotLook>) => set({ look: { ...d!.look, ...l } })
  return (
    <Place label="Assistants" className="pulls dots" onClose={onClose}>
        <div className="list">
          {dots.map((x) => <button key={x.id} className={`pull with-face ${x.id === id ? 'on' : ''}`} onClick={() => setId(x.id)}><Face look={x.look} size={30} /><span translate="no">{x.name}<small>{x.paused ? 'Paused' : x.wakes[0] ? `Wakes ${ago(x.wakes[0].at)}` : 'Awake when you write'}</small></span></button>)}
          <form onSubmit={(e) => { e.preventDefault(); void api.createDot(name || 'Assistant', { ...NEW_LOOK, colour: COLOURS[dots.length % COLOURS.length]! }).then((n) => { setName(''); setId(n.id) }, onError) }}>
            <input aria-label="Name of a new assistant" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} /><Button className={dots.length ? '' : 'primary'}>New assistant</Button></form>
        </div>
        <div className="detail">
          <header><span className="grow" />{d && <><Button kind="primary" onClick={() => { onOpen(d.threadId); onClose() }}>Talk to {d.name}</Button><button className="icon" aria-label={d.paused ? 'Go on' : 'Pause'} title={d.paused ? 'Let it wake again' : 'It no longer wakes by itself'} onClick={() => set({ paused: !d.paused })}>{d.paused ? <Play /> : <Pause />}</button>
            <button className="icon" aria-label="Delete" title="Delete" onClick={() => { if (window.confirm(`Delete ${d.name}, with its conversation and notes?`)) void api.removeDot(d.id).catch(onError) }}><Trash2 /></button></>}<button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button></header>
          {!d ? <Empty icon={<Face look={NEW_LOOK} size={90} />} title="An assistant that stays">It has one long conversation with you, keeps notes, wakes by itself to follow up, and starts and directs threads in your projects. Give it a name to begin.</Empty>
          : <div className="dot-body" key={d.id}>
            <Section title="Look"><div className="dot-look"><Face look={d.look} size={96} /><div>
              <div className="swatches">{COLOURS.map((c) => <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={c === d.look.colour} style={{ background: c }} onClick={() => look({ colour: c })} />)}<input type="color" aria-label="Another colour" value={d.look.colour} onChange={(e) => look({ colour: e.target.value })} /></div>
              <Row label="Shape"><Segments value={d.look.shape} options={[['round', 'Round'], ['square', 'Square'], ['drop', 'Drop'], ['cloud', 'Cloud']]} onChange={(shape) => look({ shape })} /></Row>
              <Row label="Eyes"><Segments value={d.look.eyes} options={[['dots', 'Dots'], ['wide', 'Wide'], ['lines', 'Lines'], ['sleepy', 'Sleepy']]} onChange={(eyes) => look({ eyes })} /></Row>
              <Row label="Glasses"><Segments value={d.look.glasses} options={[['none', 'None'], ['round', 'Round'], ['square', 'Square']]} onChange={(glasses) => look({ glasses })} /></Row>
              <Row label="Wears"><Segments value={d.look.extra} options={[['none', 'Nothing'], ['hat', 'Hat'], ['bow', 'Bow'], ['antenna', 'Antenna'], ['scarf', 'Scarf']]} onChange={(extra) => look({ extra })} /></Row></div></div></Section>
            <Section title="Who it is"><Row label="Name"><Text value={d.name} onChange={(v) => v.trim() && set({ name: v.trim() })} /></Row>
              <Row below label="What it is for" note="What it should look after, and how it should talk to you"><Text lines={4} value={d.instructions} onChange={(instructions) => set({ instructions })} /></Row></Section>
            <Section title="What it decides" note="In your own words. What agents may do at all is still set by the permissions in its conversation.">{([['alone', 'By itself', 'Look up things, keep my notes in order'], ['told', 'Only when told', 'Start threads that change code'], ['ask', 'Asks first', 'Anything that costs more than an hour'], ['never', 'Leaves to me', 'Answering people']] as const).map(([k, label, hint]) => <Row key={k} label={label}><Text placeholder={hint} value={d.rules[k]} onChange={(v) => set({ rules: { ...d.rules, [k]: v } })} /></Row>)}</Section>
            <Section title="When it wakes">
              <Row label="Looks around every" note="Whether something needs attention. 0 for never. It says something only when there is news."><Num min={0} max={10080} unit="minutes" value={d.every} onChange={(every) => set({ every })} /></Row>
              <Row label="Quiet hours" note="Times that it chose itself still count"><Switch on={d.quiet.on} onChange={(on) => set({ quiet: { ...d.quiet, on } })} />{d.quiet.on && <><Num label="From" min={0} max={23} value={d.quiet.from} onChange={(from) => set({ quiet: { ...d.quiet, from } })} /><Num label="To" min={0} max={23} unit="o’clock" value={d.quiet.to} onChange={(to) => set({ quiet: { ...d.quiet, to } })} /></>}</Row>
              {d.wakes.map((w) => <Row key={w.id} label={ago(w.at)} note={w.why}><Button type="button" onClick={() => void api.cancelWake(d.id, w.id).catch(onError)}>Cancel</Button></Row>)}</Section>
            <Section title="Its notes" note="Written by itself; you can correct them."><Row below label="Notes"><Text lines={8} value={d.notes} onChange={(notes) => set({ notes })} /></Row></Section>
            <Section title="What it did">{d.activity.length ? d.activity.toReversed().slice(0, 60).map((a, i) => <Row key={i} label={<><b className={a.kind === 'needs' ? 'bad' : ''}>{KIND[a.kind]}</b> {a.text}</>} note={ago(a.at)}>{a.threadId && threads.some((t) => t.id === a.threadId) && <Button type="button" onClick={() => { onOpen(a.threadId!); onClose() }}>Open</Button>}</Row>) : <small className="nothing">Nothing yet.</small>}</Section>
          </div>}
        </div>
    </Place>
  )
}
