import { ChevronLeft, ChevronRight, FileText, Mic, MoreHorizontal, Play, Plus, Presentation, Search, Star, Trash2, X } from 'lucide-react'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { makeDocx, makePptx, type Picture } from '../../shared/ooxml'
import { type PageMeta, TEMPLATES, cutSlides, joinSlides } from '../../shared/pages'
import { Place } from './Place'
import { api, isRemote } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import type { Slide } from './office'
import { shown, withPictures, withoutPictures } from './pagePictures'
import { base64, documentPage } from './share'
import { Empty } from './Empty'

const PageEditor = lazy(() => import('./PageEditor').then((m) => ({ default: m.PageEditor })))
const pictures = (id: string) => async (name: string): Promise<Picture | undefined> => {
  const url = await api.pagePicture(id, name)
  if (!url) return undefined
  const img = new Image()
  img.src = url
  await img.decode()
  return { data: Uint8Array.from(atob(url.split(',')[1]!), (c) => c.charCodeAt(0)), type: url.startsWith('data:image/png') ? 'png' : 'jpeg', width: img.naturalWidth, height: img.naturalHeight }
}
const encode = (d: Uint8Array) => { let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return btoa(s) }

function Sheet({ slide, width, label }: { slide?: Slide; width: number; label: string }) {
  const at = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!slide || !at.current) return; const page = slide.page.cloneNode(true) as HTMLElement; Object.assign(page.style, { position: 'relative', transform: `scale(${width / slide.width})`, transformOrigin: '0 0' }); at.current.replaceChildren(page) }, [slide, width])
  return <div ref={at} className="slide-sheet" role="img" aria-label={label} style={{ width, height: slide ? width * slide.height / slide.width : width * 9 / 16 }} />
}

/** Fills the screen. "n" shows the notes and a clock. */
function Show({ slides, from, onClose }: { slides: Slide[]; from: number; onClose(): void }) {
  const [at, setAt] = useState(from), [notes, setNotes] = useState(false), [begun] = useState(Date.now), [now, setNow] = useState(begun), [box, setBox] = useState([window.innerWidth, window.innerHeight])
  const root = useRef<HTMLDivElement>(null), s = slides[at], step = (by: number) => setAt((n) => Math.max(0, Math.min(slides.length - 1, n + by)))
  useEffect(() => {
    root.current?.focus()
    void root.current?.requestFullscreen().catch(() => {})
    const size = () => setBox([window.innerWidth, window.innerHeight]), left = () => { if (!document.fullscreenElement) onClose() }, clock = setInterval(() => setNow(Date.now()), 1000)
    window.addEventListener('resize', size); document.addEventListener('fullscreenchange', left)
    return () => { clearInterval(clock); window.removeEventListener('resize', size); document.removeEventListener('fullscreenchange', left); if (document.fullscreenElement) void document.exitFullscreen() }
  }, [])
  const height = box[1]! - (notes ? 190 : 0), width = Math.min(box[0]!, height * (s ? s.width / s.height : 16 / 9)), past = Math.floor((now - begun) / 1000)
  return <div ref={root} className="slide-show" tabIndex={-1} role="dialog" aria-label="Slide show" onClick={() => step(1)} onKeyDown={(e) => { e.stopPropagation(); if (['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter'].includes(e.key)) step(1); else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) step(-1); else if (e.key === 'Home') setAt(0); else if (e.key === 'End') setAt(slides.length - 1); else if (e.key === 'n') setNotes(!notes); else if (e.key === 'Escape') onClose() }}>
    <Sheet slide={s} width={width} label={`Slide ${at + 1} of ${slides.length}`} />
    {notes && <div className="said" onClick={(e) => e.stopPropagation()}><small>{at + 1} / {slides.length} · {Math.floor(past / 60)}:{String(past % 60).padStart(2, '0')}</small><p translate="no">{s?.notes || 'No notes for this slide.'}</p></div>}
  </div>
}

function Notes({ value, onChange }: { value: string; onChange(v: string): void }) {
  const [text, setText] = useState(value)
  return <textarea aria-label="What you want to say" placeholder="What you want to say on this slide" rows={3} value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value) }} />
}

/** Pages and slides of the user, written by hand, with the model, or by agents. */
export function Pages({ pages, open, onAskAgent, onNotes, onClose, onError }: { pages: PageMeta[]; open?: string; /** Starts writing down a meeting; needs a server that turns speech into text. */ onNotes?(): void; onAskAgent(text: string): void; onClose(): void; onError(e: unknown): void }) {
  const [id, setId] = useState(open ?? pages.find((p) => !p.template)?.id), [text, setText] = useState<string>(), [version, setVersion] = useState(0), [query, setQuery] = useState(''), [show, setShow] = useState<'all' | 'page' | 'slides' | 'template'>('all')
  const [at, setAt] = useState(0), [deck, setDeck] = useState<Slide[]>([]), [playing, setPlaying] = useState(false), [state, setState] = useState('')
  const meta = pages.find((p) => p.id === id), now = useRef<{ id?: string; text?: string; stamp: number; timer?: ReturnType<typeof setTimeout> }>({ stamp: 0 })
  const load = useCallback(async (pageId: string) => {
    const { meta: m, text: raw } = await api.readPage(pageId)
    now.current = { id: pageId, stamp: m.changed }
    setText(await withPictures(pageId, raw)); setVersion((v) => v + 1); setState('')
  }, [])
  const flush = useCallback(async () => {
    const n = now.current
    clearTimeout(n.timer)
    if (n.id === undefined || n.text === undefined) return
    const t = n.text
    n.text = undefined
    const m = await api.writePage(n.id, t)
    n.stamp = Math.max(n.stamp, m.changed)
    if (now.current === n && n.text === undefined) setState('Saved')
  }, [])
  const write = (t: string) => { const n = now.current; n.text = t; setState('…'); clearTimeout(n.timer); n.timer = setTimeout(() => void flush().catch(onError), 700) }
  useEffect(() => { setAt(0); setText(undefined); if (id) void flush().then(() => load(id)).catch(onError) }, [id])
  useEffect(() => () => void flush().catch(onError), [])
  // An agent wrote in it. What the user is writing right now goes first, and the other text is kept as an earlier state.
  useEffect(() => { const n = now.current; if (meta?.agent && n.id === meta.id && meta.changed > n.stamp && n.text === undefined) void load(meta.id).catch(onError) }, [meta?.changed])
  const slides = useMemo(() => (meta?.kind === 'slides' && text !== undefined ? cutSlides(text) : []), [meta?.kind, text]), here = Math.min(at, slides.length - 1)
  const plain = async () => (await flush(), (await api.readPage(id!)).text)
  const drawn = useRef(0)
  useEffect(() => {
    if (meta?.kind !== 'slides' || text === undefined) return
    const n = ++drawn.current, t = setTimeout(() => void (async () => {
      const { pptxSlides } = await import('./office'), kept = joinSlides(cutSlides(text)).replace(/^\n*$/, '# \n')
      const data = await makePptx(withoutPictures(kept), meta.title, pictures(meta.id), meta.colour, true)
      const made = await pptxSlides(data)
      if (n === drawn.current) setDeck(made)
    })().catch((e: Error) => { if (n === drawn.current && !/nothing to put/.test(e.message)) onError(e) }), 350)
    return () => clearTimeout(t)
  }, [text, meta?.colour, meta?.kind])
  const setSlides = (s: typeof slides, reload = true) => { const t = joinSlides(s); setText(shown(t)); if (reload) setVersion((v) => v + 1); write(withoutPictures(t)) }
  const make = (kind: PageMeta['kind'], title: string, body: string) => void api.createPage(kind, title, body).then((m) => { setShow('all'); setId(m.id) }, onError)
  const own = pages.filter((p) => p.template), q = query.trim().toLowerCase()
  const list = pages.filter((p) => (show === 'template' ? p.template : !p.template && (show === 'all' || p.kind === show)) && p.title.toLowerCase().includes(q)).sort((a, b) => Number(!!b.favourite) - Number(!!a.favourite) || b.changed - a.changed)
  const save = (kind: 'docx' | 'pptx' | 'pdf' | 'md' | 'html') => void (async () => {
    const raw = await plain(), title = meta!.title
    if (kind === 'docx') return api.saveAs(`${title}.docx`, encode(await makeDocx(raw, title, pictures(id!))))
    if (kind === 'pptx') return api.saveAs(`${title}.pptx`, encode(await makePptx(raw, title, pictures(id!), meta!.colour, true)))
    if (kind === 'md') return api.saveAs(`${title}.md`, base64(raw))
    const html = meta!.kind === 'slides' ? `<!doctype html><meta charset="utf-8"><title>${title.replace(/[<&]/g, ' ')}</title><style>@page{size:${deck[0]?.width ?? 1280}px ${deck[0]?.height ?? 720}px;margin:0}body{margin:0}.s{position:relative;break-after:page;overflow:hidden;print-color-adjust:exact}</style>${deck.map((s) => { const p = s.page.cloneNode(true) as HTMLElement; p.style.position = 'relative'; return `<div class="s">${p.outerHTML}</div>` }).join('')}` : documentPage(title, await withPictures(id!, raw))
    return kind === 'pdf' ? api.savePdf(html, title) : api.saveAs(`${title}.html`, base64(html))
  })().catch(onError)
  const more = () => [
    { label: 'Save as', items: [...(meta!.kind === 'slides' ? [{ label: 'PowerPoint', run: () => save('pptx') }] : [{ label: 'Word', run: () => save('docx') }]), !isRemote && { label: 'PDF', run: () => save('pdf') }, { label: 'Web page', run: () => save('html') }, { label: 'Markdown', run: () => save('md') }] },
    { label: 'Copy as Markdown', run: () => void plain().then((t) => navigator.clipboard.writeText(t)).catch(onError) },
    { label: 'Make a copy', run: () => void plain().then((t) => make(meta!.kind, `${meta!.title} (copy)`, t)).catch(onError) },
    meta!.template ? { label: 'No longer a template', run: () => void api.changePage(id!, { template: false }).catch(onError) } : { label: 'Keep as a template', run: () => void plain().then((t) => api.createPage(meta!.kind, meta!.title, t)).then((m) => api.changePage(m.id, { template: true })).catch(onError) },
    '-' as const,
    { label: 'Delete', bad: true, run: () => { if (window.confirm(`Delete “${meta!.title}” with its earlier states?`)) { clearTimeout(now.current.timer); now.current = { stamp: 0 }; const next = list.find((p) => p.id !== id)?.id; void api.removePage(id!).then(() => setId(next), onError) } } },
  ]
  const [old, setOld] = useState<number[]>()
  const editor = (value: string, onChange: (t: string) => void, key: string) => <Suspense fallback={<small className="nothing">Opening…</small>}><PageEditor key={key} pageId={id!} value={value} version={version} slide={meta!.kind === 'slides'} onChange={onChange} onError={onError} onAsk={(o) => api.askPage({ kind: 'page', title: meta!.title, ...o }).catch((e: Error) => { if (/abort/i.test(e.message)) return undefined; throw e })} /></Suspense>
  return (
    <Place label="Pages" className="pulls pages" onClose={() => { if (!playing) onClose() }}>
        <div className="list">
          <MenuButton icon={<Plus />} className="primary" label="New" items={() => [{ label: 'Page', icon: <FileText />, run: () => make('page', 'Untitled', '') }, { label: 'Slides', icon: <Presentation />, run: () => make('slides', 'Untitled', '# Title\n\nOne line below it\n\n---\n\n## First point\n\n- \n') }, { title: 'From a template' }, ...[...own.map((t) => ({ label: t.title, own: true, run: () => void api.readPage(t.id).then((p) => make(t.kind, t.title, p.text)).catch(onError) })), ...TEMPLATES.map((t) => ({ label: t.title, note: t.kind === 'slides' ? 'Slides' : undefined, run: () => make(t.kind, t.title, t.text) }))]]}>New</MenuButton>
          {onNotes && <button className="with-icon" title="Writes down what the microphone hears and turns it into notes. Tell the others." onClick={onNotes}><Mic /> Meeting notes</button>}
          <label className="tree-find"><Search /><input type="search" aria-label="Find a page" placeholder="Find" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          <div className="chips">{([['all', 'All'], ['page', 'Pages'], ['slides', 'Slides'], ['template', 'Templates']] as const).map(([k, l]) => <Button key={k} aria-pressed={k === show} onClick={() => setShow(k)}>{l}</Button>)}</div>
          {list.map((p) => <button key={p.id} className={`pull with-face ${p.id === id ? 'on' : ''}`} onClick={() => setId(p.id)}>{p.kind === 'slides' ? <Presentation /> : <FileText />}<span className="grow" translate="no">{p.title}<small>{new Date(p.changed).toLocaleDateString([], { month: 'short', day: 'numeric' })}{p.agent ? ', by an agent' : ''}</small></span>{p.favourite && <Star className="starred" />}</button>)}
          {!list.length && <small className="nothing">{pages.length ? 'Nothing fits.' : 'Nothing yet.'}</small>}
        </div>
        <div className="detail">
          <header>{meta && <><input className="page-title" aria-label="Title" key={meta.id + meta.title} defaultValue={meta.title} onBlur={(e) => { const title = e.target.value.trim(); if (title && title !== meta.title) void api.changePage(meta.id, { title }).catch(onError) }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} /><small className="saved">{state}</small>
            {meta.kind === 'slides' && <><input type="color" aria-label="Main colour" value={meta.colour ?? '#2f5fd0'} onChange={(e) => void api.changePage(meta.id, { colour: e.target.value }).catch(onError)} /><button className="primary with-icon" disabled={!deck.length} onClick={() => setPlaying(true)}><Play /> Present</button></>}
            <Button onClick={() => void flush().then(() => { onAskAgent(`In my ${meta.kind === 'slides' ? 'slides' : 'page'} “${meta.title}” (ID ${meta.id.slice(0, 8)}): `); onClose() }, onError)}>Ask an agent</Button>
            <button className="icon" aria-label="Favourite" title="Favourite" aria-pressed={!!meta.favourite} onClick={() => void api.changePage(meta.id, { favourite: !meta.favourite }).catch(onError)}><Star className={meta.favourite ? 'starred' : ''} /></button>
            <Button onClick={() => (old ? setOld(undefined) : void api.pageVersions(meta.id).then(setOld, onError))} aria-pressed={!!old}>Earlier</Button>
            <MenuButton icon={<MoreHorizontal />} className="icon" label="More for this page" title="More for this page" items={more} /></>}{!meta && <span className="grow" />}<button className="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button></header>
          {old && meta && <div className="chips earlier">{old.length ? old.slice(0, 30).map((v) => <Button key={v} title="Goes back to this. What is there now is kept as well." onClick={() => void flush().then(() => api.pageVersion(meta.id, v)).then((t) => api.writePage(meta.id, t)).then(() => { setOld(undefined); return load(meta.id) }).catch(onError)}>{new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</Button>) : <small>No earlier states yet.</small>}</div>}
          {!meta ? <Empty icon={<NotebookMark />} title="Pages and slides">Write notes, plans and slides here, let the model change a part, or ask an agent to work on them. They stay on this computer.</Empty>
          : text === undefined ? <small className="nothing">Opening…</small>
          : meta.kind === 'page' ? <div className="page-scroll">{editor(text, write, meta.id)}</div>
          : <div className="deck">
            <div className="slide-list">{slides.map((s, i) => <button key={i} className={i === here ? 'on' : ''} aria-label={`Slide ${i + 1}`} aria-current={i === here} draggable onDragStart={(e) => e.dataTransfer.setData('text/slide', String(i))} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const from = Number(e.dataTransfer.getData('text/slide')), all = [...slides]; all.splice(i, 0, ...all.splice(from, 1)); setSlides(all); setAt(i) }} onClick={() => { setAt(i); setVersion((v) => v + 1) }}><Sheet slide={deck[i]} width={150} label={s.text.split('\n')[0]!.replace(/^#+ /, '')} /><small>{i + 1}</small></button>)}
              <button className="with-icon" onClick={() => { const all = [...slides]; all.splice(here + 1, 0, { text: '## New slide\n\n- ', notes: '' }); setSlides(all); setAt(here + 1) }}><Plus /> Slide</button></div>
            <div className="slide-work"><div className="slide-big"><Sheet slide={deck[here]} width={Math.min(720, window.innerWidth * 0.94 - 560)} label={`Slide ${here + 1}`} /></div>
              <div className="row"><button className="icon" aria-label="Slide before" title="Slide before" disabled={!here} onClick={() => setAt(here - 1)}><ChevronLeft /></button><small>{here + 1} of {slides.length}</small><button className="icon" aria-label="Next slide" title="Next slide" disabled={here >= slides.length - 1} onClick={() => setAt(here + 1)}><ChevronRight /></button><span className="grow" /><button className="icon" aria-label="Delete the slide" title="Delete the slide" disabled={slides.length < 2} onClick={() => { setSlides(slides.filter((_, i) => i !== here)); setAt(Math.max(0, here - 1)) }}><Trash2 /></button></div>
              {editor(slides[here]?.text ?? '', (t) => setSlides(slides.map((s, i) => (i === here ? { ...s, text: t.replace(/^-{3,}\s*$/gm, '') } : s)), false), `${meta.id}:${here}`)}
<Notes key={`${version}:${here}`} value={slides[here]?.notes ?? ''} onChange={(notes) => setSlides(slides.map((s, i) => (i === here ? { ...s, notes } : s)), false)} /></div>
          </div>}
        </div>
      {playing && <Show slides={deck} from={here} onClose={() => setPlaying(false)} />}
    </Place>
  )
}
const NotebookMark = () => <FileText size={54} strokeWidth={1.2} />
