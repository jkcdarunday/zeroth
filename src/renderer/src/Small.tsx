import { ArrowUp, Bell, Camera, Maximize2, Mic, Pin, Plus, X, Copy } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppState } from '../../shared/api'
import type { ApprovalRequest, ImageData, RunStatus, SkillInfo, TextFile } from '../../shared/types'
import type { ModelsByProvider } from './App'
import { api, bridge } from './api'
import { Button } from './Button'
import { LookContext, lookOf, wearLook } from './look'
import { type Mood, Pet } from './Pet'
import { type Offer, skillOffers } from './mentions'
import { SecondThread } from './SecondThread'
import { markdownHtml } from './Timeline'
import { type Take, record } from './voice'

/** What every small window follows: threads, what they are doing, and the user's look. */
export function useZeroth() {
  const [state, setState] = useState<AppState>()
  const [statuses, setStatuses] = useState<Record<string, { status: RunStatus; detail?: string }>>({})
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const [models, setModels] = useState<ModelsByProvider>({})
  useEffect(() => {
    api.getState().then((s) => {
      setState(s)
      setApprovals(s.approvals)
      for (const p of s.settings.providers) api.listModels(p.id).then((list) => setModels((m) => ({ ...m, [p.id]: { models: list } })), (e: Error) => setModels((m) => ({ ...m, [p.id]: { models: [], error: e.message } })))
    }, () => {})
    return bridge.onEvent((e) => {
      if (e.type === 'threads') setState((s) => s && { ...s, threads: e.threads })
      else if (e.type === 'settings') setState((s) => s && { ...s, settings: e.settings })
      else if (e.type === 'status') setStatuses((s) => ({ ...s, [e.threadId]: { status: e.status, detail: e.detail } }))
      else if (e.type === 'approval') setApprovals((a) => [...a, e.request])
      else if (e.type === 'approval-resolved') setApprovals((a) => a.filter((x) => x.id !== e.id))
    })
  }, [])
  const settings = state?.settings
  useEffect(() => {
    if (!settings) return
    const light = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => { document.documentElement.dataset.theme = settings.theme === 'system' ? (light.matches ? 'light' : 'dark') : settings.theme }
    apply()
    light.addEventListener('change', apply)
    const off = wearLook(settings.appearance)
    return () => { light.removeEventListener('change', apply); off() }
  }, [settings])
  return { state, statuses, approvals, models }
}

/** One thread in a window of its own. */
export function ThreadWindow({ id }: { id: string }) {
  const { state, statuses, approvals, models } = useZeroth()
  const [top, setTop] = useState(false)
  const title = state?.threads.find((t) => t.id === id)?.title
  useEffect(() => { if (title) document.title = title }, [title])
  if (!state) return null
  return (
    <LookContext value={lookOf(state.settings)}>
      <div className="alone">
        <SecondThread id={id} editors={state.editors} voice={!!state.settings.speechServer.url} run={statuses[id] ?? { status: 'idle' }} threads={state.threads} statuses={statuses} approvals={approvals} models={models}
          onOpenThread={(other) => void api.showMain(other)} onSwap={() => void api.showMain(id)} onClose={() => void api.tinyWindow({ hide: true })}
          tools={<><button className={`icon ${top ? 'on' : ''}`} aria-pressed={top} aria-label="Stay above other windows" title="Stay above other windows" onClick={() => { setTop(!top); void api.tinyWindow({ top: !top }) }}><Pin /></button><button className="icon" aria-label="Open in the main window" title="Open in the main window" onClick={() => void api.showMain(id).then(() => api.tinyWindow({ hide: true }))}><Maximize2 /></button></>} />
      </div>
    </LookContext>
  )
}

/** Floats above everything: a question from anywhere, and what the threads are doing. */
export function QuickChat() {
  const { state, statuses, approvals } = useZeroth()
  const [text, setText] = useState('')
  const [picture, setPicture] = useState<ImageData>()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string>()
  const [done, setDone] = useState(false)
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null)
  const parent = new Map(state?.threads.map((t) => [t.id, t.parentId ?? t.id])), waiting = new Set(approvals.map((a) => parent.get(a.threadId) ?? a.threadId))
  const running = (id: string) => (statuses[id]?.status ?? 'idle') !== 'idle'
  const active = (state?.threads ?? []).filter((t) => !t.parentId && !t.archived && (waiting.has(t.id) || running(t.id) || t.unread))
  const work = active.some((t) => running(t.id))
  const [failed, setFailed] = useState<Set<string>>(new Set()), [follow, setFollow] = useState<string>(), [said, setSaid] = useState(''), [desk, setDesk] = useState<ImageData>(), [take, setTake] = useState<Take>()
  const mood: Mood = waiting.size ? 'ask' : active.some((t) => failed.has(t.id)) ? 'fail' : active.some((t) => t.unread && !running(t.id)) || done ? 'done' : work ? 'work' : 'rest'
  const [skills, setSkills] = useState<SkillInfo[]>([]), [files, setFiles] = useState<TextFile[]>([])
  const mention = /(?:^|\s)([@$])([\p{L}\p{N}_-]*)$/u.exec(text)
  useEffect(() => { if (mention) void api.allSkills().then(setSkills, () => {}) }, [!!mention])
  const offers: Offer[] = !mention ? [] : mention[1] === '$' ? skillOffers(mention[2]!, skills).slice(0, 6) : (state?.threads ?? []).filter((t) => !t.parentId && !t.empty && !t.temporary && t.title.toLowerCase().includes(mention[2]!.toLowerCase())).slice(0, 6)
    .map((t) => ({ key: t.id, group: 'Threads', icon: null, label: t.title, along: async () => ({ name: `Thread: ${t.title}`, text: (await api.transcript(t.id, false)).slice(-80_000) }) }))
  const pickOffer = async (o: Offer) => {
    const start = text.slice(0, text.length - mention![2]!.length - 1)
    setText(o.text ? `${start}${o.text} ` : start)
    input.current?.focus()
    if (o.along) try { const f = await o.along(); setFiles((x) => [...x, f]) } catch (e) { setError((e as Error).message) }
  }
  const following = useRef(follow)
  following.current = follow
  useEffect(() => bridge.onEvent((e) => {
    if (e.type === 'error' && e.threadId) setFailed((f) => new Set(f).add(e.threadId!))
    if (e.type === 'status' && e.status !== 'idle') setFailed((f) => { if (!f.has(e.threadId)) return f; const n = new Set(f); n.delete(e.threadId); return n })
    // What an agent does on the desktop, small, next to the companion.
    if (e.type === 'desktop') setDesk(e.view.held || e.view.image ? e.view.image : undefined)
    if (e.type === 'status' && e.status === 'idle') setDesk(undefined)
    if ((e.type === 'message' || e.type === 'status') && e.threadId === following.current) void api.getThread(e.threadId).then((r) => { const last = r.thread.messages.findLast((m) => m.role === 'assistant' && m.text.trim()); setSaid(last?.text ?? '') }, () => setFollow(undefined))
  }), [])
  const dictate = async () => {
    if (!take) { try { setTake(await record(state!.settings.voice.microphone)); if (state!.settings.voice.lower) void api.hush(true).catch(() => {}) } catch (e) { setError((e as Error).message) } return }
    setTake(undefined)
    void api.hush(false).catch(() => {})
    try { const wav = await take.finish(); if (wav) { const words = await api.transcribe(wav); setText((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${words}`) } } catch (e) { setError((e as Error).message) }
    input.current?.focus()
  }
  const before = useRef(false)
  useEffect(() => {
    if (before.current && !work) { setDone(true); const t = setTimeout(() => setDone(false), 6000); before.current = work; return () => clearTimeout(t) }
    before.current = work
  }, [work])
  useEffect(() => bridge.onEvent((e) => { if (e.type === 'quick-shown') input.current?.focus(); if (e.type === 'quick-picture') setPicture(e.image) }), [])
  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => void api.tinyWindow({ height: box.current!.offsetHeight + 16 }))
    if (box.current) watch.observe(box.current)
    return () => watch.disconnect()
  }, [!!state])
  const [selected, setSelected] = useState('')
  useEffect(() => {
    const look = () => void api.takeSelected().then((s) => { if (!s) return; setFollow(undefined); setSaid(''); setSelected(s.text); setError(s.problem) }, () => {})
    look()
    return bridge.onEvent((e) => { if (e.type === 'quick-shown') look() })
  }, [])
  const ask = async (what: string) => {
    const body = `${what}\n\n${selected.split('\n').map((l) => `> ${l}`).join('\n')}`
    setError(undefined); setSelected(''); setText('')
    try { const t = await api.createThread(''); setSaid(''); setFollow(t.id); await api.send(t.id, body, [], {}) } catch (e) { setError((e as Error).message) }
  }
  const language = new Intl.DisplayNames(['en'], { type: 'language' }).of((state?.settings.language || navigator.language).split('-')[0]!) ?? 'English'
  const send = useCallback(async () => {
    if (selected) return void (text.trim() && ask(text.trim()))
    if (!text.trim() && !picture) return
    setError(undefined)
    try {
      const t = follow ? { id: follow } : await api.createThread('')
      if (!follow) { setSaid(''); setFollow(t.id) }
      await api.send(t.id, text, picture ? [picture] : [], { files })
      setText('')
      setFiles([])
      setPicture(undefined)
    } catch (e) { setError((e as Error).message) }
  }, [text, picture, follow, files, selected])
  if (!state) return null
  const pet = state.settings.pet
  return (
    <div className="quick" ref={box} onKeyDown={(e) => { if (e.key === 'Escape') void api.tinyWindow({ hide: true }) }}>
      {(pet || desk) && <div className="perch" onContextMenu={(e) => { e.preventDefault(); void api.tinyWindow({ hide: true }) }}>{desk && <img className="desk" src={`data:${desk.mime};base64,${desk.base64}`} alt="What the agent does on the desktop" />}<Pet kind={pet} own={state.settings.pets} size={state.settings.petSize} mood={mood} /></div>}
      <div className="box">
        {open && <div className="active">{active.map((t) => <button key={t.id} onClick={() => void api.showMain(t.id)}><i className={`dot ${waiting.has(t.id) ? 'waiting' : running(t.id) ? 'running' : 'unread'}`} /><span>{t.title}</span><small>{waiting.has(t.id) ? 'Needs you' : running(t.id) ? 'Working' : 'Finished'}</small></button>)}{!active.length && <small>Nothing is running or waiting for you.</small>}</div>}
        {error && <small className="bad">{error}</small>}
        {follow && <div className="followed"><div className="row"><Button kind="plain" className="grow" title="Open it in the main window" onClick={() => void api.showMain(follow)}>{state.threads.find((t) => t.id === follow)?.title ?? 'Chat'}</Button>{said && <button className="icon" aria-label="Copy the answer" title="Copy the answer" onClick={() => void navigator.clipboard.writeText(said)}><Copy /></button>}<button className="icon" aria-label="New chat" title="New chat" onClick={() => { setFollow(undefined); setSaid('') }}><Plus /></button></div>{said ? <div className="last-said" translate="no" dangerouslySetInnerHTML={{ __html: markdownHtml(said) }} /> : <small>{running(follow) ? 'Working…' : ''}</small>}</div>}
        {selected && <><div className="row"><div className="picked-text grow" translate="no">{selected.slice(0, 2000)}</div><button className="icon" aria-label="Leave it out" title="Leave it out" onClick={() => setSelected('')}><X /></button></div><div className="chips">{([['Translate', `Translate this text into ${language}. If it is in ${language} already, translate it into English. Answer with the translation only.`], ['Explain', 'Explain this in simple words.'], ['Shorten', 'Sum this up in a few sentences, in its own language.'], ['Improve', 'Correct and improve this text, and keep its language, meaning and tone. Answer with the new text only.']] as const).map(([l, w]) => <Button key={l} onClick={() => void ask(w)}>{l}</Button>)}</div></>}
        {picture && <button className="picture" title="Remove" onClick={() => setPicture(undefined)}><img src={`data:${picture.mime};base64,${picture.base64}`} alt="Window that goes along" /></button>}
        {files.map((f, i) => <button key={i} className="plain" title="Remove" onClick={() => setFiles(files.filter((_, n) => n !== i))}><small>{f.name} ×</small></button>)}
        {offers.length > 0 && <div className="active" role="listbox" aria-label="Suggestions">{offers.map((o) => <button key={o.key} role="option" onClick={() => void pickOffer(o)}><span>{o.label}</span>{o.note && <small>{o.note.slice(0, 50)}</small>}</button>)}</div>}
        <textarea ref={input} autoFocus rows={1} aria-label="Quick chat" placeholder="Ask anything" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Tab' && offers[0]) { e.preventDefault(); void pickOffer(offers[0]) } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} />
        <div className="row"><button className="icon" aria-label="Add the window in front" title="Add a picture of the window in front" onClick={() => void api.appshot(true).then((i) => i && setPicture(i), (e: Error) => setError(e.message))}><Camera /></button>
          {state.settings.speechServer.url && <button className={`icon ${take ? 'on' : ''}`} aria-pressed={!!take} aria-label="Speak" title={take ? 'Finish' : 'Speak instead of typing'} onClick={() => void dictate()}><Mic /></button>}
          <button className={`icon ${open ? 'on' : ''}`} aria-label="Threads" title="What the threads are doing" onClick={() => setOpen(!open)}><Bell />{active.length > 0 && <b>{active.length}</b>}</button><span className="grow drag" />
          <button className="icon" aria-label="Hide" title="Hide" onClick={() => void api.tinyWindow({ hide: true })}><X /></button><button className="round primary" aria-label="Send" disabled={!text.trim() && !picture} onClick={() => void send()}><ArrowUp /></button></div>
      </div>
    </div>
  )
}
